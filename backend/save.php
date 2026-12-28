<?php
header('Content-Type: application/json');
require_once __DIR__ . '/common.php';

function getAllowedOrigin() {
    $origin = isset($_SERVER['HTTP_ORIGIN']) ? $_SERVER['HTTP_ORIGIN'] : '';
    if ($origin === '') return null;
    $host = isset($_SERVER['HTTP_HOST']) ? $_SERVER['HTTP_HOST'] : '';
    $scheme = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off') ? 'https' : 'http';
    $selfOrigin = $scheme . '://' . $host;
    $whitelist = [$selfOrigin];
    return in_array($origin, $whitelist, true) ? $origin : null;
}
$allowedOrigin = getAllowedOrigin();
if ($allowedOrigin !== null) {
    header('Access-Control-Allow-Origin: ' . $allowedOrigin);
    header('Vary: Origin');
    header('Access-Control-Allow-Methods: POST, GET, OPTIONS');
    header('Access-Control-Allow-Headers: Content-Type');
}

$config = [
    'storage_path' => lc_storage_path(),
    'logs_path' => lc_logs_path(),
    'max_size' => 5 * 1024 * 1024,
    'max_body_size' => 6 * 1024 * 1024,
    'max_image_bytes' => 1800000,
    'expire_time' => 7 * 24 * 60 * 60,
    'cleanup_probability' => 0.01,
    'rate_limit_max' => 10,
    'rate_limit_window' => 60,
    'daily_quota_max' => 80,
    'daily_quota_window' => 86400,
];
$siteSettings = lc_get_site_settings();
$config['expire_time'] = max(1, min(30, (int)$siteSettings['defaultExpireDays'])) * 24 * 60 * 60;

if (!is_dir($config['storage_path'])) {
    @mkdir($config['storage_path'], 0700, true);
}
if (!is_dir($config['logs_path'])) {
    @mkdir($config['logs_path'], 0700, true);
}

function logError($message) {
    $logFile = lc_logs_path() . 'error.log';
    $logEntry = date('Y-m-d H:i:s') . ' - ' . $message . "\n";
    @file_put_contents($logFile, $logEntry, FILE_APPEND | LOCK_EX);
    @chmod($logFile, 0600);
}

function getClientIP() {
    $remote = isset($_SERVER['REMOTE_ADDR']) ? $_SERVER['REMOTE_ADDR'] : '';
    if (filter_var($remote, FILTER_VALIDATE_IP)) {
        return $remote;
    }
    return 'unknown';
}

function checkRateLimit($ip, $maxRequests, $windowSeconds) {
    $cacheFile = lc_storage_path() . 'rate_limit_save_' . md5($ip) . '.txt';
    // 'c+' 打开并加文件锁，保证「读-改-写」原子执行，避免并发绕过限流
    $fp = @fopen($cacheFile, 'c+');
    if ($fp === false) {
        return true;
    }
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
    return $allowed;
}

// 单 IP 每日创建配额（原子读改写），防止分布式低频脚本批量灌入分享
function checkDailyQuota($ip, $maxRequests, $windowSeconds) {
    $cacheFile = lc_storage_path() . 'rate_limit_save_day_' . md5($ip) . '.txt';
    $fp = @fopen($cacheFile, 'c+');
    if ($fp === false) return true;
    if (!flock($fp, LOCK_EX)) {
        fclose($fp);
        return true;
    }
    $data = json_decode(stream_get_contents($fp), true);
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
    return $allowed;
}

function generateShareId() {
    $alphabet = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    $max = strlen($alphabet) - 1;
    $id = '';
    for ($i = 0; $i < 8; $i++) {
        $id .= $alphabet[random_int(0, $max)];
    }
    return $id;
}

function validateId($id) {
    return preg_match('/^[a-zA-Z0-9]{6,12}$/', $id);
}

function cutText($value, $maxLength, $fallback = '') {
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

function cleanupExpiredFiles($path, $expireTime) {
    $files = glob($path . '*.json');
    if (!$files) return;

    $now = time() * 1000;

    foreach ($files as $file) {
        if (!is_file($file)) continue;
        // 跳过刚创建的文件，避免与正在写入的请求产生竞争
        if (time() - filemtime($file) < 60) continue;

        $content = @file_get_contents($file);
        $data = json_decode($content, true);

        // 只删除已过期的分享记录，跳过 admin.json / site-settings.json 等后台配置
        if (is_array($data) && isset($data['id'], $data['config'], $data['expire']) && $now > $data['expire']) {
            @unlink($file);
        }
    }
}

function cleanupRuntimeFiles($path, $maxAgeSeconds) {
    $threshold = time() - $maxAgeSeconds;

    // 清理过期的限流记录文件，避免 storage 目录无限增长
    $rateFiles = glob($path . 'rate_limit_*.txt');
    if ($rateFiles) {
        foreach ($rateFiles as $file) {
            if (is_file($file) && filemtime($file) < $threshold) {
                @unlink($file);
            }
        }
    }

    // 清理异常退出遗留的临时文件
    $tmpFiles = glob($path . '*.tmp');
    if ($tmpFiles) {
        foreach ($tmpFiles as $file) {
            if (is_file($file) && filemtime($file) < $threshold) {
                @unlink($file);
            }
        }
    }
}

if (mt_rand(1, 100) <= $config['cleanup_probability'] * 100) {
    cleanupExpiredFiles($config['storage_path'], $config['expire_time']);
}
// 限流记录文件与临时文件每小时清理一次（每次请求都会判断，开销很小）
if (mt_rand(1, 10) === 1) {
    cleanupRuntimeFiles($config['storage_path'], 3600);
}

if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
    http_response_code(200);
    exit;
}

if (!empty($siteSettings['maintenance'])) {
    http_response_code(503);
    echo json_encode([
        'success' => false,
        'message' => $siteSettings['maintenanceMessage']
    ]);
    exit;
}

$clientIP = getClientIP();
if (!checkRateLimit($clientIP, $config['rate_limit_max'], $config['rate_limit_window'])) {
    http_response_code(429);
    echo json_encode([
        'success' => false,
        'message' => '请求过于频繁，请稍后再试'
    ]);
    exit;
}
if (!checkDailyQuota($clientIP, $config['daily_quota_max'], $config['daily_quota_window'])) {
    http_response_code(429);
    echo json_encode([
        'success' => false,
        'message' => '今日创建数量已达上限，请明天再试'
    ]);
    exit;
}

if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    $contentLength = isset($_SERVER['CONTENT_LENGTH']) ? (int)$_SERVER['CONTENT_LENGTH'] : 0;
    if ($contentLength > $config['max_body_size']) {
        http_response_code(413);
        echo json_encode([
            'success' => false,
            'message' => '数据过大，超出存储限制'
        ]);
        exit;
    }
    $rawBody = file_get_contents('php://input', false, null, 0, $config['max_body_size'] + 1);
    if (!is_string($rawBody) || strlen($rawBody) > $config['max_body_size']) {
        http_response_code(413);
        echo json_encode([
            'success' => false,
            'message' => '数据过大，超出存储限制'
        ]);
        exit;
    }
    $data = json_decode($rawBody, true);

    if (!is_array($data) || !isset($data['config']) || !is_array($data['config'])) {
        http_response_code(400);
        echo json_encode([
            'success' => false,
            'message' => '无效的请求数据'
        ]);
        exit;
    }

    // 分享 ID 完全由服务端生成，客户端传入的 id 会被忽略
    $id = generateShareId();

    // 只接受白名单字段，过期时间与创建时间由服务端生成
    $in = $data['config'];
    $cleanConfig = [
        'isFriend' => !empty($in['isFriend']),
        'friendName' => (isset($in['friendName']) && is_string($in['friendName'])) ? cutText(trim($in['friendName']), 40, '亲爱的') : '亲爱的',
        'images' => [],
        'selectedColor' => (isset($in['selectedColor']) && is_string($in['selectedColor'])) ? cutText($in['selectedColor'], 20, 'random') : 'random',
        'bubbleStyle' => 'classic',
        'selectedFont' => (isset($in['selectedFont']) && is_string($in['selectedFont'])) ? cutText($in['selectedFont'], 20, 'round') : 'round',
        'selectedAnimation' => (isset($in['selectedAnimation']) && is_string($in['selectedAnimation'])) ? cutText($in['selectedAnimation'], 20, 'float') : 'float',
        'duration' => (isset($in['duration']) && is_numeric($in['duration'])) ? max(1, min(60, (int)$in['duration'])) : 4,
        'density' => (isset($in['density']) && is_string($in['density'])) ? cutText($in['density'], 20, 'medium') : 'medium',
        'floatTexts' => [],
        'theme' => (isset($in['theme']) && in_array($in['theme'], ['christmas', 'newyear'], true)) ? $in['theme'] : '',
        'music' => null
    ];

    $bubbleStyle = (isset($in['bubbleStyle']) && is_string($in['bubbleStyle'])) ? $in['bubbleStyle'] : 'classic';
    if (!in_array($bubbleStyle, ['classic', 'letter', 'jelly', 'starlit', 'memo'], true)) {
        $bubbleStyle = 'classic';
    }
    $cleanConfig['bubbleStyle'] = $bubbleStyle;

    if (isset($in['music']) && is_array($in['music'])) {
        $music = $in['music'];
        $musicId = isset($music['id']) && is_scalar($music['id']) ? (string)$music['id'] : '';
        if (preg_match('/^\d{1,20}$/', $musicId)) {
            $start = isset($music['start']) && is_numeric($music['start']) ? max(0, (int)$music['start']) : 0;
            $end = isset($music['end']) && is_numeric($music['end']) ? (int)$music['end'] : 0;
            if ($end > $start) {
                $end = min($end, $start + 300);
                $cleanConfig['music'] = [
                    'id' => $musicId,
                    'name' => cutText(isset($music['name']) ? $music['name'] : '', 60, '已选歌曲'),
                    'artist' => cutText(isset($music['artist']) ? $music['artist'] : '', 60, ''),
                    'album' => cutText(isset($music['album']) ? $music['album'] : '', 60, ''),
                    'pic_id' => substr(preg_replace('/[^0-9]/', '', isset($music['pic_id']) && is_scalar($music['pic_id']) ? (string)$music['pic_id'] : ''), 0, 30),
                    'start' => $start,
                    'end' => $end,
                    'duration' => isset($music['duration']) && is_numeric($music['duration']) ? max(0, (int)$music['duration']) : 0
                ];
            }
        }
    }

    if (isset($in['images']) && is_array($in['images'])) {
        foreach ($in['images'] as $img) {
            if (count($cleanConfig['images']) >= 5) break;
            if (!is_string($img) || $img === '' || strlen($img) > $config['max_image_bytes']) continue;
            if (preg_match('#^data:image/(png|jpe?g|gif|webp);base64,[A-Za-z0-9+/=\r\n]+$#i', $img)) {
                $cleanConfig['images'][] = $img;
            } elseif (preg_match('#^[A-Za-z0-9+/=\r\n]+$#', $img)) {
                $cleanConfig['images'][] = preg_replace('/\s+/', '', $img);
            }
        }
    }

    if (isset($in['floatTexts']) && is_array($in['floatTexts'])) {
        foreach ($in['floatTexts'] as $text) {
            if (count($cleanConfig['floatTexts']) >= 100) break;
            if (is_string($text)) {
                $clean = cutText(trim($text), 120, '');
                if ($clean !== '') $cleanConfig['floatTexts'][] = $clean;
            }
        }
    }

    $nowMs = (int)round(microtime(true) * 1000);
    $record = [
        'id' => $id,
        'config' => $cleanConfig,
        'expire' => $nowMs + $config['expire_time'] * 1000,
        'createTime' => $nowMs,
        'client' => (isset($data['client']) && is_string($data['client'])) ? cutText($data['client'], 200, '') : '',
        'viewCount' => 0
    ];

    $jsonData = json_encode($record, JSON_UNESCAPED_UNICODE);
    if (strlen($jsonData) > $config['max_size']) {
        http_response_code(413);
        echo json_encode([
            'success' => false,
            'message' => '数据过大，超出存储限制'
        ]);
        exit;
    }

    // 服务端生成 ID 并使用 'x'（O_EXCL）原子创建；极小概率撞号时重新生成
    $fp = false;
    $filePath = '';
    $jsonData = '';
    for ($attempt = 0; $attempt < 8; $attempt++) {
        $id = generateShareId();
        $record['id'] = $id;
        $jsonData = json_encode($record, JSON_UNESCAPED_UNICODE);
        $filePath = $config['storage_path'] . $id . '.json';
        $fp = @fopen($filePath, 'x');
        if ($fp !== false) break;
    }
    if ($fp === false) {
        http_response_code(500);
        logError('Failed to create file after retries in ' . $config['storage_path']);
        echo json_encode([
            'success' => false,
            'message' => '保存失败'
        ]);
        exit;
    }

    if (!flock($fp, LOCK_EX)) {
        fclose($fp);
        @unlink($filePath);
        http_response_code(500);
        logError('Failed to lock file: ' . $filePath);
        echo json_encode([
            'success' => false,
            'message' => '保存失败'
        ]);
        exit;
    }

    $written = fwrite($fp, $jsonData);
    fflush($fp);
    flock($fp, LOCK_UN);
    fclose($fp);

    if ($written !== strlen($jsonData)) {
        @unlink($filePath);
        http_response_code(500);
        logError('Failed to write file: ' . $filePath);
        echo json_encode([
            'success' => false,
            'message' => '保存失败'
        ]);
        exit;
    }

    @chmod($filePath, 0600);

    echo json_encode([
        'success' => true,
        'message' => '保存成功',
        'data' => [
            'id' => $id,
            'expire' => $record['expire']
        ]
    ]);
    exit;
}

http_response_code(405);
echo json_encode([
    'success' => false,
    'message' => '不支持的请求方法'
]);
?>