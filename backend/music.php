<?php
/**
 * 网易云音乐解析代理
 *
 * 搜索、播放地址和封面优先直连网易云官方接口；
 * 免费歌曲走官方外链，会员或版权受限的歌曲自动换源（酷我音源）；
 * 仍失败时回退到开源的 GD Studio Music API（music-api.gdstudio.xyz）。
 * 前端只访问本站接口，避免跨域和暴露第三方地址。
 * 支持：搜索、获取播放地址、获取封面。
 */

header('Cache-Control: no-store, no-cache, must-revalidate');
require_once __DIR__ . '/common.php';

$MUSIC_CONFIG = [
    'api_base' => getenv('LOVECODE_MUSIC_API') ?: 'https://music-api.gdstudio.xyz/api.php',
    'source' => 'netease',
    'timeout' => 6,
    'outer_timeout' => 5,
    'unblock_timeout' => 5,
    'search_cache_ttl' => 1800,
    'pic_cache_ttl' => 86400,
    'storage_path' => lc_storage_path(),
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
        @mkdir($dir, 0700, true);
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
    @chmod($file, 0600);

    if (mt_rand(1, 30) === 1) {
        musicCleanupRateFiles($dir);
    }
    return $allowed;
}

function musicHttpGet($url, $timeout, $headers = null) {
    if (!is_array($headers) || count($headers) === 0) {
        $headers = ['User-Agent: LoveCode/1.0', 'Accept: application/json, text/plain, */*'];
    }
    if (function_exists('curl_init')) {
        $ch = curl_init($url);
        curl_setopt_array($ch, [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_FOLLOWLOCATION => true,
            CURLOPT_MAXREDIRS => 3,
            CURLOPT_CONNECTTIMEOUT => 4,
            CURLOPT_TIMEOUT => $timeout,
            CURLOPT_HTTPHEADER => $headers,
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
            'header' => implode("\r\n", $headers) . "\r\n",
        ],
    ]);
    $body = @file_get_contents($url, false, $context);
    return $body === false ? null : $body;
}

function musicHttpPost($url, $body, $headers, $timeout) {
    if (function_exists('curl_init')) {
        $ch = curl_init($url);
        curl_setopt_array($ch, [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_POST => true,
            CURLOPT_POSTFIELDS => $body,
            CURLOPT_CONNECTTIMEOUT => 4,
            CURLOPT_TIMEOUT => $timeout,
            CURLOPT_HTTPHEADER => $headers,
        ]);
        $result = curl_exec($ch);
        $code = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
        curl_close($ch);
        if ($result === false || $code >= 400) return null;
        return $result;
    }

    $context = stream_context_create([
        'http' => [
            'method' => 'POST',
            'header' => implode("\r\n", $headers) . "\r\n",
            'content' => $body,
            'timeout' => $timeout,
            'ignore_errors' => true,
        ],
    ]);
    $result = @file_get_contents($url, false, $context);
    if ($result === false) return null;
    if (isset($http_response_header[0]) && preg_match('/\s(\d{3})\s/', $http_response_header[0], $match) && (int)$match[1] >= 400) {
        return null;
    }
    return $result;
}

function musicNeteaseHeaders() {
    return [
        'User-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
        'Accept: application/json, text/plain, */*',
        'Referer: https://music.163.com/',
    ];
}

function musicUpgradeHttps($url) {
    if (stripos($url, 'http://') === 0) {
        return 'https://' . substr($url, 7);
    }
    return $url;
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

// 只允许跳转到网易云和酷我的 CDN，防止解析结果被利用做任意跳转
function musicIsAllowedNetUrl($url, $audioOnly = false) {
    if (!is_string($url)) return false;
    $parts = parse_url($url);
    if (!$parts || empty($parts['scheme']) || empty($parts['host'])) return false;
    $scheme = strtolower($parts['scheme']);
    if ($scheme !== 'https' && $scheme !== 'http') return false;
    $host = strtolower($parts['host']);
    if ($audioOnly) {
        return preg_match('/(^|\.)music\.126\.net$/', $host) === 1
            || preg_match('/(^|\.)kuwo\.cn$/', $host) === 1;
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

function musicGetRedirectLocation($url, $timeout) {
    $headers = musicNeteaseHeaders();
    if (function_exists('curl_init')) {
        $ch = curl_init($url);
        $location = '';
        curl_setopt_array($ch, [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_FOLLOWLOCATION => false,
            CURLOPT_CONNECTTIMEOUT => 4,
            CURLOPT_TIMEOUT => $timeout,
            CURLOPT_HTTPHEADER => $headers,
            CURLOPT_HEADERFUNCTION => function ($ch, $line) use (&$location) {
                if (stripos($line, 'location:') === 0) {
                    $location = trim(substr($line, 9));
                }
                return strlen($line);
            },
        ]);
        curl_exec($ch);
        $code = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
        curl_close($ch);
        return ($code >= 300 && $code < 400 && $location !== '') ? $location : '';
    }

    $context = stream_context_create([
        'http' => [
            'method' => 'GET',
            'timeout' => $timeout,
            'follow_location' => 0,
            'ignore_errors' => true,
            'header' => implode("\r\n", $headers) . "\r\n",
        ],
    ]);
    @file_get_contents($url, false, $context);
    if (isset($http_response_header) && is_array($http_response_header)) {
        foreach ($http_response_header as $line) {
            if (stripos($line, 'location:') === 0) {
                return trim(substr($line, 9));
            }
        }
    }
    return '';
}

// 网易云官方外链会 302 到 music.126.net 的音频地址；版权受限或下架的歌会跳回 404 页面
function musicResolveOuterUrl($id) {
    global $MUSIC_CONFIG;
    $location = musicGetRedirectLocation(
        'https://music.163.com/song/media/outer/url?id=' . rawurlencode((string)$id) . '.mp3',
        $MUSIC_CONFIG['outer_timeout']
    );
    if ($location === '') return ['url' => '', 'blocked' => false];
    if (strpos($location, '//') === 0) $location = 'https:' . $location;

    $host = strtolower((string)parse_url($location, PHP_URL_HOST));
    if ($host === 'music.163.com' || substr($host, -14) === '.music.163.com') {
        return ['url' => '', 'blocked' => true];
    }

    $location = musicUpgradeHttps($location);
    if (!musicIsAllowedNetUrl($location, true)) return ['url' => '', 'blocked' => false];
    return ['url' => $location, 'blocked' => false];
}

function musicGetSongDetail($songId) {
    global $MUSIC_CONFIG;
    $url = 'https://music.163.com/api/song/detail/?' . http_build_query([
        'id' => $songId,
        'ids' => '[' . $songId . ']',
    ]);
    $body = musicHttpGet($url, $MUSIC_CONFIG['timeout'], musicNeteaseHeaders());
    if ($body === null) return null;
    $data = json_decode($body, true);
    if (!is_array($data) || !isset($data['songs'][0]) || !is_array($data['songs'][0])) return null;
    $song = $data['songs'][0];
    $name = isset($song['name']) && is_string($song['name']) ? trim($song['name']) : '';
    if ($name === '') return null;

    $artists = [];
    if (isset($song['artists']) && is_array($song['artists'])) {
        foreach ($song['artists'] as $artist) {
            if (is_array($artist) && isset($artist['name']) && is_string($artist['name']) && $artist['name'] !== '') {
                $artists[] = $artist['name'];
            }
        }
    }
    $album = isset($song['album']['name']) && is_string($song['album']['name']) ? $song['album']['name'] : '';
    $duration = isset($song['duration']) ? (int)$song['duration'] : 0;
    return [
        'name' => $name,
        'artists' => $artists,
        'album' => $album,
        'duration' => $duration,
    ];
}

// 在酷我搜索同名歌曲，挑时长最接近的一条用于换源
function musicKuwoSearch($detail) {
    global $MUSIC_CONFIG;
    $keyword = trim($detail['name'] . ' ' . implode(' ', $detail['artists']));
    if ($keyword === '') return '';
    $url = 'http://search.kuwo.cn/r.s?&correct=1&vipver=1&stype=comprehensive&encoding=utf8&rformat=json&mobi=1&show_copyright_off=1&searchapi=6&all=' . urlencode($keyword);
    $body = musicHttpGet($url, $MUSIC_CONFIG['unblock_timeout'], [
        'User-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
        'Accept: application/json, text/plain, */*',
        'Referer: http://www.kuwo.cn/',
    ]);
    if ($body === null) return '';
    $data = json_decode($body, true);
    if (!is_array($data) || !isset($data['content'][1]) || !is_array($data['content'][1])) return '';
    $block = $data['content'][1];
    if (!isset($block['musicpage']['abslist']) || !is_array($block['musicpage']['abslist'])) return '';

    $candidates = [];
    foreach (array_slice($block['musicpage']['abslist'], 0, 5) as $item) {
        if (!is_array($item)) continue;
        $rid = isset($item['MUSICRID']) && is_scalar($item['MUSICRID']) ? (string)$item['MUSICRID'] : '';
        $parts = explode('_', $rid);
        $kuwoId = end($parts);
        if (!preg_match('/^\d{1,20}$/', $kuwoId)) continue;
        $duration = isset($item['DURATION']) ? ((int)$item['DURATION']) * 1000 : 0;
        $candidates[] = ['id' => $kuwoId, 'duration' => $duration];
    }
    if (count($candidates) === 0) return '';

    foreach ($candidates as $candidate) {
        if ($candidate['duration'] > 0 && $detail['duration'] > 0 && abs($candidate['duration'] - $detail['duration']) < 5000) {
            return $candidate['id'];
        }
    }
    return $candidates[0]['id'];
}

function musicKuwoSign($rawUrl) {
    $withTime = $rawUrl . '&timestamp=' . (int)round(microtime(true) * 1000);
    $query = substr($withTime, strpos($withTime, '?') + 1);
    $chars = preg_split('//', preg_replace('/[^a-zA-Z0-9]/', '', $query), -1, PREG_SPLIT_NO_EMPTY);
    if (!is_array($chars)) $chars = [];
    sort($chars, SORT_STRING);
    $path = parse_url($withTime, PHP_URL_PATH);
    $sign = md5('kuwotest' . implode('', $chars) . $path);
    return $withTime . '&sign=' . $sign;
}

// 和开源项目 UnblockNeteaseMusic 的 Bodian 音源相同：先领免广告时长，再取带签名的音频地址
function musicResolveKuwoAudio($kuwoId) {
    global $MUSIC_CONFIG;
    $timeout = $MUSIC_CONFIG['unblock_timeout'];
    $deviceId = (string)random_int(10000000000, 99999999999);

    $adHeaders = [
        'User-Agent: Dart/2.19 (dart:io)',
        'Accept: application/json, text/plain, */*',
        'Accept-Language: zh-CN,zh;q=0.9',
        'plat: ar',
        'channel: aliopen',
        'devid: ' . $deviceId,
        'ver: 3.9.0',
        'Host: bd-api.kuwo.cn',
        'qimei36: 1e9970cbcdc20a031dee9f37100017e1840e',
        'Content-Type: application/json; charset=utf-8',
    ];
    $adBody = '{"type":5,"subType":5,"musicId":0,"adToken":""}';
    musicHttpPost(
        'http://bd-api.kuwo.cn/api/service/advert/watch?uid=-1&token=&timestamp=1724306124436&sign=15a676d66285117ad714e8c8371691da',
        $adBody,
        $adHeaders,
        $timeout
    );

    $rawUrl = 'http://bd-api.kuwo.cn/api/play/music/v2/audioUrl?&br=320kmp3&musicId=' . rawurlencode($kuwoId);
    $audioHeaders = [
        'User-Agent: Dart/2.19 (dart:io)',
        'Accept: application/json, text/plain, */*',
        'Accept-Language: zh-CN,zh;q=0.9',
        'plat: ar',
        'channel: aliopen',
        'devid: ' . $deviceId,
        'ver: 3.9.0',
        'X-Forwarded-For: 1.0.1.114',
    ];
    $body = musicHttpGet(musicKuwoSign($rawUrl), $timeout, $audioHeaders);
    if ($body === null) return '';
    $data = json_decode($body, true);
    if (!is_array($data) || !isset($data['code']) || (int)$data['code'] !== 200 || !isset($data['data']) || !is_array($data['data'])) {
        return '';
    }

    $audio = '';
    if (!empty($data['data']['audioHttpsUrl'])) {
        $audio = (string)$data['data']['audioHttpsUrl'];
    } elseif (!empty($data['data']['audioUrl'])) {
        $audio = (string)$data['data']['audioUrl'];
    }
    $audio = musicUpgradeHttps(trim($audio));
    if ($audio === '' || !musicIsAllowedNetUrl($audio, true)) return '';
    return $audio;
}

function musicResolveUnblockAudio($songId) {
    $detail = musicGetSongDetail($songId);
    if ($detail === null) return '';
    $kuwoId = musicKuwoSearch($detail);
    if ($kuwoId === '') return '';
    return musicResolveKuwoAudio($kuwoId);
}

function musicNormalizeOfficialSong($item) {
    if (!is_array($item)) return null;
    $id = isset($item['id']) && is_scalar($item['id']) ? (string)$item['id'] : '';
    $name = isset($item['name']) && is_string($item['name']) ? $item['name'] : '';
    if (!preg_match('/^\d{1,20}$/', $id) || $name === '') return null;

    $artistParts = [];
    if (isset($item['artists']) && is_array($item['artists'])) {
        foreach ($item['artists'] as $artist) {
            if (is_array($artist) && isset($artist['name']) && is_string($artist['name']) && $artist['name'] !== '') {
                $artistParts[] = $artist['name'];
            }
        }
    }

    $albumName = '';
    $picId = '';
    if (isset($item['album']) && is_array($item['album'])) {
        if (isset($item['album']['name']) && is_string($item['album']['name'])) {
            $albumName = $item['album']['name'];
        }
        if (isset($item['album']['picId']) && is_scalar($item['album']['picId'])) {
            $picId = preg_replace('/[^0-9]/', '', (string)$item['album']['picId']);
        }
    }

    return [
        'id' => $id,
        'name' => musicCutText($name, 80),
        'artist' => musicCutText(implode(' / ', $artistParts), 80, '未知歌手'),
        'album' => musicCutText($albumName, 80),
        'pic_id' => substr($picId, 0, 30),
        'source' => 'netease',
    ];
}

// 直连网易云搜索，接口快且字段和上游一致；失败时再回退到 GD Studio
function musicSearchNeteaseOfficial($keyword, $limit) {
    global $MUSIC_CONFIG;
    $url = 'https://music.163.com/api/search/get/web?' . http_build_query([
        's' => $keyword,
        'type' => 1,
        'limit' => $limit,
        'offset' => 0,
    ]);
    $body = musicHttpGet($url, $MUSIC_CONFIG['timeout'], musicNeteaseHeaders());
    if ($body === null) return null;

    $data = json_decode($body, true);
    if (!is_array($data) || !isset($data['result']) || !is_array($data['result'])) return null;
    $songs = isset($data['result']['songs']) && is_array($data['result']['songs']) ? $data['result']['songs'] : [];

    $results = [];
    foreach ($songs as $item) {
        $song = musicNormalizeOfficialSong($item);
        if ($song === null) continue;
        $results[] = $song;
        if (count($results) >= $limit) break;
    }
    return $results;
}

function musicGetSongCover($songId) {
    global $MUSIC_CONFIG;
    $cacheFile = $MUSIC_CONFIG['cache_path'] . DIRECTORY_SEPARATOR . sha1('song-cover:' . $songId) . '.json';
    if (is_file($cacheFile) && (time() - filemtime($cacheFile)) < $MUSIC_CONFIG['pic_cache_ttl']) {
        $cached = json_decode(@file_get_contents($cacheFile), true);
        if (is_array($cached) && !empty($cached['url']) && musicIsAllowedNetUrl($cached['url'])) {
            return $cached['url'];
        }
    }

    $url = 'https://music.163.com/api/song/detail/?' . http_build_query([
        'id' => $songId,
        'ids' => '[' . $songId . ']',
    ]);
    $body = musicHttpGet($url, $MUSIC_CONFIG['timeout'], musicNeteaseHeaders());
    if ($body === null) return '';
    $data = json_decode($body, true);
    $picUrl = '';
    if (is_array($data) && isset($data['songs'][0]['album']['picUrl']) && is_string($data['songs'][0]['album']['picUrl'])) {
        $picUrl = musicUpgradeHttps(trim($data['songs'][0]['album']['picUrl']));
    }
    if ($picUrl === '' || !musicIsAllowedNetUrl($picUrl)) return '';

    if (!is_dir($MUSIC_CONFIG['cache_path'])) {
        @mkdir($MUSIC_CONFIG['cache_path'], 0755, true);
    }
    @file_put_contents($cacheFile, json_encode(['url' => $picUrl]), LOCK_EX);
    return $picUrl;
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

    $official = musicSearchNeteaseOfficial($keyword, $limit);
    $results = is_array($official) ? $official : null;

    if ($results === null || count($results) === 0) {
        $list = musicUpstream(
            ['types' => 'search', 'name' => $keyword, 'count' => $limit, 'pages' => 1],
            'search:' . md5($keyword . '|' . $limit),
            $MUSIC_CONFIG['search_cache_ttl']
        );
        if (is_array($list)) {
            $fallbackResults = [];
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

                $fallbackResults[] = [
                    'id' => $urlId,
                    'name' => musicCutText($name, 80),
                    'artist' => musicCutText($artist, 80, '未知歌手'),
                    'album' => musicCutText(isset($item['album']) && is_string($item['album']) ? $item['album'] : '', 80),
                    'pic_id' => $picId,
                    'source' => 'netease',
                ];
            }
            if (count($fallbackResults) > 0 || $results !== null) {
                $results = $fallbackResults;
            }
        }
    }

    if ($results === null) {
        musicJson(502, ['success' => false, 'message' => '音乐搜索服务暂时不可用，请稍后重试']);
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

    $outer = musicResolveOuterUrl($id);
    if ($outer['url'] !== '') {
        musicJson(200, [
            'success' => true,
            'data' => [
                'url' => $outer['url'],
                'br' => 128,
                'size' => 0,
            ],
        ]);
    }

    $unblocked = musicResolveUnblockAudio($id);
    if ($unblocked !== '') {
        musicJson(200, [
            'success' => true,
            'data' => [
                'url' => $unblocked,
                'br' => 320,
                'size' => 0,
            ],
        ]);
    }

    $data = null;
    $gotResponse = false;
    $attempts = [320, 128];
    foreach ($attempts as $index => $br) {
        $result = musicUpstream(['types' => 'url', 'id' => $id, 'br' => $br]);
        if (is_array($result)) {
            $gotResponse = true;
            $candidate = isset($result['url']) ? (string)$result['url'] : '';
            if ($candidate !== '' && musicIsAllowedNetUrl($candidate, true)) {
                $data = $result;
                break;
            }
        }
        if ($index < count($attempts) - 1) {
            usleep(200000);
        }
    }

    $url = is_array($data) && isset($data['url']) ? (string)$data['url'] : '';
    if ($url === '') {
        if ($outer['blocked'] || $gotResponse) {
            musicJson(404, ['success' => false, 'message' => '这首歌暂时没有可用音源']);
        }
        musicJson(502, ['success' => false, 'message' => '音源解析失败，请稍后重试']);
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
    $songId = isset($_GET['sid']) ? preg_replace('/[^0-9]/', '', (string)$_GET['sid']) : '';
    $songId = substr($songId, 0, 20);

    if ($songId !== '') {
        $coverUrl = musicGetSongCover($songId);
        if ($coverUrl !== '') {
            header('Cache-Control: public, max-age=86400');
            header('Location: ' . $coverUrl, true, 302);
            exit;
        }
    }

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