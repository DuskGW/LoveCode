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
    'storage_path' => __DIR__ . '/storage/',
    'max_size' => 5 * 1024 * 1024,
    'expire_time' => 7 * 24 * 60 * 60,
    'cleanup_probability' => 0.01,
    'rate_limit_max' => 10,
    'rate_limit_window' => 60,
];
$siteSettings = lc_get_site_settings();
$config['expire_time'] = max(1, min(30, (int)$siteSettings['defaultExpireDays'])) * 24 * 60 * 60;

if (!is_dir($config['storage_path'])) {
    mkdir($config['storage_path'], 0755, true);
}

if (!is_dir(__DIR__ . '/logs/')) {
    mkdir(__DIR__ . '/logs/', 0755, true);
}

function logError($message) {
    $logFile = __DIR__ . '/logs/error.log';
    $logEntry = date('Y-m-d H:i:s') . ' - ' . $message . "\n";
    file_put_contents($logFile, $logEntry, FILE_APPEND);
}

function getClientIP() {
    $remote = isset($_SERVER['REMOTE_ADDR']) ? $_SERVER['REMOTE_ADDR'] : '';
    if (filter_var($remote, FILTER_VALIDATE_IP)) {
        return $remote;
    }
    return 'unknown';
}

function checkRateLimit($ip, $maxRequests, $windowSeconds) {
    $cacheFile = __DIR__ . '/storage/rate_limit_save_' . md5($ip) . '.txt';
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

        $content = file_get_contents($file);
        $data = json_decode($content, true);

        if (!is_array($data) || !isset($data['expire']) || $now > $data['expire']) {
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

if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    $data = json_decode(file_get_contents('php://input'), true);

    if (!is_array($data) || !isset($data['id'], $data['config']) || !is_string($data['id']) || !is_array($data['config'])) {
        http_response_code(400);
        echo json_encode([
            'success' => false,
            'message' => '无效的请求数据'
        ]);
        exit;
    }

    $id = $data['id'];
    
    if (!validateId($id)) {
        http_response_code(400);
        echo json_encode([
            'success' => false,
            'message' => '无效的ID格式'
        ]);
        exit;
    }

    // 只接受白名单字段，过期时间与创建时间由服务端生成
    $in = $data['config'];
    $cleanConfig = [
        'isFriend' => !empty($in['isFriend']),
        'friendName' => (isset($in['friendName']) && is_string($in['friendName'])) ? $in['friendName'] : '亲爱的',
        'images' => [],
        'selectedColor' => (isset($in['selectedColor']) && is_string($in['selectedColor'])) ? $in['selectedColor'] : 'random',
        'bubbleStyle' => 'classic',
        'selectedFont' => (isset($in['selectedFont']) && is_string($in['selectedFont'])) ? $in['selectedFont'] : 'round',
        'selectedAnimation' => (isset($in['selectedAnimation']) && is_string($in['selectedAnimation'])) ? $in['selectedAnimation'] : 'float',
        'duration' => (isset($in['duration']) && is_numeric($in['duration'])) ? (int)$in['duration'] : 4,
        'density' => (isset($in['density']) && is_string($in['density'])) ? $in['density'] : 'medium',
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
            if (is_string($img) && $img !== '') {
                $cleanConfig['images'][] = $img;
            }
        }
    }

    if (isset($in['floatTexts']) && is_array($in['floatTexts'])) {
        foreach ($in['floatTexts'] as $text) {
            if (count($cleanConfig['floatTexts']) >= 100) break;
            if (is_string($text)) {
                $cleanConfig['floatTexts'][] = $text;
            }
        }
    }

    $nowMs = (int)round(microtime(true) * 1000);
    $record = [
        'id' => $id,
        'config' => $cleanConfig,
        'expire' => $nowMs + $config['expire_time'] * 1000,
        'createTime' => $nowMs,
        'client' => (isset($data['client']) && is_string($data['client'])) ? substr($data['client'], 0, 200) : '',
        'viewCount' => 0
    ];

    $filePath = $config['storage_path'] . $id . '.json';
    $jsonData = json_encode($record, JSON_UNESCAPED_UNICODE);

    if (strlen($jsonData) > $config['max_size']) {
        http_response_code(413);
        echo json_encode([
            'success' => false,
            'message' => '数据过大，超出存储限制'
        ]);
        exit;
    }

    // 首次保存后禁止覆盖：用 'x'（O_EXCL）原子创建，ID 已存在时不会覆盖原文件
    $fp = @fopen($filePath, 'x');
    if ($fp === false) {
        if (file_exists($filePath)) {
            http_response_code(409);
            echo json_encode([
                'success' => false,
                'message' => '该分享ID已存在，禁止覆盖'
            ]);
        } else {
            http_response_code(500);
            logError('Failed to create file: ' . $filePath);
            echo json_encode([
                'success' => false,
                'message' => '保存失败'
            ]);
        }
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

    @chmod($filePath, 0644);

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