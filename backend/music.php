<?php
/**
 * 网易云音乐解析代理
 *
 * 上游使用开源的 GD Studio Music API（music-api.gdstudio.xyz），
 * 前端只访问本站接口，避免跨域和暴露第三方地址。
 * 支持：搜索、获取播放地址、获取封面。
 */

header('Cache-Control: no-store, no-cache, must-revalidate');
header('X-Content-Type-Options: nosniff');

$MUSIC_CONFIG = [
    'api_base' => getenv('LOVECODE_MUSIC_API') ?: 'https://music-api.gdstudio.xyz/api.php',
    'source' => 'netease',
    'timeout' => 12,
    'search_cache_ttl' => 1800,
    'pic_cache_ttl' => 86400,
    'storage_path' => __DIR__ . '/storage/',
    'cache_path' => rtrim(sys_get_temp_dir(), DIRECTORY_SEPARATOR) . DIRECTORY_SEPARATOR . 'lovecode_music_cache',
];

function musicJson($status, $payload) {
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

function musicClientIp() {
    $remote = isset($_SERVER['REMOTE_ADDR']) ? $_SERVER['REMOTE_ADDR'] : '';
    return filter_var($remote, FILTER_VALIDATE_IP) ? $remote : 'unknown';
}

function musicCleanupRateFiles($dir) {
    $files = glob($dir . 'rate_limit_music_*.txt');
    if (!$files) return;
    $threshold = time() - 7200;
    foreach ($files as $file) {
        if (is_file($file) && filemtime($file) < $threshold) {
            @unlink($file);
        }
    }
}

// 和 save.php 一样用文件锁把「读-改-写」放进同一临界区，避免并发绕过限流
function musicCheckRateLimit($bucket, $maxRequests, $windowSeconds) {
    global $MUSIC_CONFIG;
    $dir = $MUSIC_CONFIG['storage_path'];
    if (!is_dir($dir)) {
        @mkdir($dir, 0755, true);
    }
    $file = $dir . 'rate_limit_music_' . $bucket . '_' . md5(musicClientIp()) . '.txt';
    $fp = @fopen($file, 'c+');
    if ($fp === false) return true;
    if (!flock($fp, LOCK_EX)) {
        fclose($fp);
        return true;
    }

    $content = stream_get_contents($fp);
    $data = json_decode($content, true);
    $now = time();

    if (!is_array($data) || !isset($data['count'], $data['time']) || ($now - $data['time']) > $windowSeconds) {
        $data = ['count' => 1, 'time' => $now];
        $allowed = true;
    } elseif ($data['count'] >= $maxRequests) {
        $allowed = false;
    } else {
        $data['count']++;
        $allowed = true;
    }

    if ($allowed) {
        rewind($fp);
        ftruncate($fp, 0);
        fwrite($fp, json_encode($data));
        fflush($fp);
    }

    flock($fp, LOCK_UN);
    fclose($fp);

    if (mt_rand(1, 30) === 1) {
        musicCleanupRateFiles($dir);
    }
    return $allowed;
}

function musicHttpGet($url, $timeout) {
    if (function_exists('curl_init')) {
        $ch = curl_init($url);
        curl_setopt_array($ch, [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_FOLLOWLOCATION => true,
            CURLOPT_MAXREDIRS => 3,
            CURLOPT_CONNECTTIMEOUT => 5,
            CURLOPT_TIMEOUT => $timeout,
            CURLOPT_USERAGENT => 'LoveCode/1.0',
            CURLOPT_HTTPHEADER => ['Accept: application/json, text/plain, */*'],
        ]);
        $body = curl_exec($ch);
        $code = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
        curl_close($ch);
        if ($body === false || $code >= 400) return null;
        return $body;
    }

    $context = stream_context_create([
        'http' => [
            'method' => 'GET',
            'timeout' => $timeout,
            'ignore_errors' => true,
            'header' => "User-Agent: LoveCode/1.0\r\nAccept: application/json, text/plain, */*\r\n",
        ],
    ]);
    $body = @file_get_contents($url, false, $context);
    return $body === false ? null : $body;
}

function musicUpstream($params, $cacheKey = null, $ttl = 0) {
    global $MUSIC_CONFIG;
    $params['source'] = $MUSIC_CONFIG['source'];
    $url = $MUSIC_CONFIG['api_base'] . (strpos($MUSIC_CONFIG['api_base'], '?') === false ? '?' : '&') . http_build_query($params);

    $cacheFile = null;
    if ($cacheKey && $ttl > 0) {
        $cacheFile = $MUSIC_CONFIG['cache_path'] . DIRECTORY_SEPARATOR . sha1($cacheKey) . '.json';
        if (is_file($cacheFile) && (time() - filemtime($cacheFile)) < $ttl) {
            $cached = json_decode(@file_get_contents($cacheFile), true);
            if (is_array($cached)) return $cached;
        }
    }

    $body = musicHttpGet($url, $MUSIC_CONFIG['timeout']);
    if ($body === null) return null;
    $data = json_decode($body, true);
    if (!is_array($data)) return null;

    if ($cacheFile) {
        if (!is_dir($MUSIC_CONFIG['cache_path'])) {
            @mkdir($MUSIC_CONFIG['cache_path'], 0755, true);
        }
        @file_put_contents($cacheFile, json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES), LOCK_EX);
    }
    return $data;
}

// 只允许跳转到网易云自己的 CDN，防止解析结果被利用做任意跳转
function musicIsAllowedNetUrl($url, $audioOnly = false) {
    if (!is_string($url)) return false;
    $parts = parse_url($url);
    if (!$parts || empty($parts['scheme']) || empty($parts['host'])) return false;
    $scheme = strtolower($parts['scheme']);
    if ($scheme !== 'https' && $scheme !== 'http') return false;
    $host = strtolower($parts['host']);
    if ($audioOnly) {
        return preg_match('/(^|\.)music\.126\.net$/', $host) === 1;
    }
    return preg_match('/(^|\.)126\.net$/', $host) === 1;
}

function musicCutText($value, $maxLength, $fallback = '') {
    if (!is_string($value) || $value === '') return $fallback;
    if (function_exists('mb_substr')) {
        return mb_substr($value, 0, $maxLength, 'UTF-8');
    }
    $chars = preg_split('//u', $value, -1, PREG_SPLIT_NO_EMPTY);
    if (is_array($chars)) {
        return implode('', array_slice($chars, 0, $maxLength));
    }
    return substr($value, 0, $maxLength);
}

if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
    http_response_code(204);
    exit;
}
if ($_SERVER['REQUEST_METHOD'] !== 'GET') {
    musicJson(405, ['success' => false, 'message' => '不支持的请求方法']);
}

$action = isset($_GET['action']) ? (string)$_GET['action'] : '';

if ($action === 'search') {
    if (!musicCheckRateLimit('search', 30, 60)) {
        musicJson(429, ['success' => false, 'message' => '搜索太频繁了，休息一下再试']);
    }

    $keyword = isset($_GET['q']) ? trim((string)$_GET['q']) : '';
    if ($keyword === '') {
        musicJson(400, ['success' => false, 'message' => '请输入歌名或歌手']);
    }
    $keywordLength = function_exists('mb_strlen') ? mb_strlen($keyword, 'UTF-8') : strlen($keyword);
    if ($keywordLength > 60) {
        musicJson(400, ['success' => false, 'message' => '搜索词太长了']);
    }

    $limit = isset($_GET['limit']) ? (int)$_GET['limit'] : 8;
    if ($limit < 1) $limit = 1;
    if ($limit > 15) $limit = 15;

    $list = musicUpstream(
        ['types' => 'search', 'name' => $keyword, 'count' => $limit, 'pages' => 1],
        'search:' . md5($keyword . '|' . $limit),
        $MUSIC_CONFIG['search_cache_ttl']
    );
    if ($list === null) {
        musicJson(502, ['success' => false, 'message' => '音乐搜索服务暂时不可用，请稍后重试']);
    }

    $results = [];
    foreach ($list as $item) {
        if (!is_array($item)) continue;
        $urlId = isset($item['url_id']) && $item['url_id'] !== '' ? (string)$item['url_id'] : (isset($item['id']) ? (string)$item['id'] : '');
        if (!preg_match('/^[A-Za-z0-9_-]{1,32}$/', $urlId)) continue;

        $name = isset($item['name']) && is_string($item['name']) ? $item['name'] : '';
        if ($name === '') continue;

        $artist = '';
        if (isset($item['artist'])) {
            if (is_array($item['artist'])) {
                $artistParts = [];
                foreach ($item['artist'] as $part) {
                    if (is_string($part) && $part !== '') $artistParts[] = $part;
                }
                $artist = implode(' / ', $artistParts);
            } elseif (is_string($item['artist'])) {
                $artist = $item['artist'];
            }
        }

        $picId = isset($item['pic_id']) && is_scalar($item['pic_id']) ? preg_replace('/[^0-9]/', '', (string)$item['pic_id']) : '';

        $results[] = [
            'id' => $urlId,
            'name' => musicCutText($name, 80),
            'artist' => musicCutText($artist, 80, '未知歌手'),
            'album' => musicCutText(isset($item['album']) && is_string($item['album']) ? $item['album'] : '', 80),
            'pic_id' => $picId,
            'source' => 'netease',
        ];
    }

    musicJson(200, ['success' => true, 'data' => $results]);
}

if ($action === 'url') {
    if (!musicCheckRateLimit('url', 90, 60)) {
        musicJson(429, ['success' => false, 'message' => '请求太频繁了，稍后再试']);
    }

    $id = isset($_GET['id']) ? trim((string)$_GET['id']) : '';
    if (!preg_match('/^\d{1,20}$/', $id)) {
        musicJson(400, ['success' => false, 'message' => '无效的歌曲 ID']);
    }

    $data = null;
    $gotResponse = false;
    $attempts = [320, 128, 128];
    foreach ($attempts as $index => $br) {
        $result = musicUpstream(['types' => 'url', 'id' => $id, 'br' => $br]);
        if (is_array($result)) {
            $gotResponse = true;
            if (!empty($result['url'])) {
                $data = $result;
                break;
            }
        }
        if ($index < count($attempts) - 1) {
            usleep(250000);
        }
    }

    $url = is_array($data) && isset($data['url']) ? (string)$data['url'] : '';
    if ($url === '' || !musicIsAllowedNetUrl($url, true)) {
        if (!$gotResponse) {
            musicJson(502, ['success' => false, 'message' => '音源解析失败，请稍后重试']);
        }
        musicJson(404, ['success' => false, 'message' => '这首歌暂时没有可用音源']);
    }

    musicJson(200, [
        'success' => true,
        'data' => [
            'url' => $url,
            'br' => isset($data['br']) ? (int)$data['br'] : 0,
            'size' => isset($data['size']) ? (int)$data['size'] : 0,
        ],
    ]);
}

if ($action === 'cover') {
    if (!musicCheckRateLimit('cover', 180, 60)) {
        http_response_code(429);
        exit;
    }

    $picId = isset($_GET['id']) ? preg_replace('/[^0-9]/', '', (string)$_GET['id']) : '';
    $picId = substr($picId, 0, 30);
    if ($picId !== '') {
        $data = musicUpstream(
            ['types' => 'pic', 'id' => $picId, 'size' => 200],
            'pic:' . $picId,
            $MUSIC_CONFIG['pic_cache_ttl']
        );
        $url = is_array($data) && isset($data['url']) ? (string)$data['url'] : '';
        if ($url !== '' && musicIsAllowedNetUrl($url)) {
            header('Cache-Control: public, max-age=86400');
            header('Location: ' . $url, true, 302);
            exit;
        }
    }

    // 解析不到封面时返回一个透明 SVG，避免列表出现破图
    http_response_code(200);
    header('Content-Type: image/svg+xml');
    header('Cache-Control: public, max-age=300');
    echo '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 100 100"><rect width="100" height="100" rx="14" fill="#EFE9E1"/><path d="M62 26v34a10 10 0 1 1-6-9V34l-20 5v27a10 10 0 1 1-6-9V32z" fill="#B8AEA1"/></svg>';
    exit;
}

musicJson(400, ['success' => false, 'message' => '未知的接口操作']);