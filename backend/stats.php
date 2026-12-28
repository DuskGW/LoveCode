<?php
header('Content-Type: application/json');
require_once __DIR__ . '/common.php';

function getAllowedOrigin() {
    $origin = isset($_SERVER['HTTP_ORIGIN']) ? trim((string)$_SERVER['HTTP_ORIGIN']) : '';
    if ($origin === '') return null;
    $host = isset($_SERVER['HTTP_HOST']) ? strtolower(trim((string)$_SERVER['HTTP_HOST'])) : '';
    if ($host === '') return null;
    $originHost = parse_url($origin, PHP_URL_HOST);
    $originPort = parse_url($origin, PHP_URL_PORT);
    $originScheme = parse_url($origin, PHP_URL_SCHEME);
    if (!is_string($originHost) || $originHost === '') return null;
    if (!in_array(strtolower($originScheme), ['http', 'https'], true)) return null;
    $originHost = strtolower($originHost);
    // HTTP_HOST 可能带端口；CDN 终止 HTTPS 后回源是 http，这里比较主机名并单独校验端口，避免生产环境误拒同源上报
    $selfHost = preg_replace('/:[0-9]+$/', '', $host);
    if ($originHost !== $selfHost) return null;
    if ($originPort) {
        if (!preg_match('/:' . preg_quote((string)$originPort, '/') . '$/', $host)) {
            $defaultPort = ($originScheme === 'https') ? 443 : 80;
            if ($originPort !== $defaultPort) return null;
        }
    }
    return $origin;
}
$allowedOrigin = getAllowedOrigin();
if ($allowedOrigin !== null) {
    header('Access-Control-Allow-Origin: ' . $allowedOrigin);
    header('Vary: Origin');
    header('Access-Control-Allow-Methods: POST, OPTIONS');
    header('Access-Control-Allow-Headers: Content-Type, X-LoveCode-View');
}

header('Cache-Control: no-store, no-cache, must-revalidate');

$storage_path = lc_storage_path();
$rate_limit_max = 60;
$rate_limit_window = 60;
$view_dedup_window = 6 * 3600;

if (!is_dir($storage_path)) {
    @mkdir($storage_path, 0700, true);
}

function validateId($id) {
    return is_string($id) && preg_match('/^[a-zA-Z0-9]{6,12}$/', $id);
}

function getClientIP() {
    $remote = isset($_SERVER['REMOTE_ADDR']) ? $_SERVER['REMOTE_ADDR'] : '';
    if (filter_var($remote, FILTER_VALIDATE_IP)) {
        return $remote;
    }
    return 'unknown';
}

function checkRateLimit($ip, $maxRequests, $windowSeconds) {
    $cacheFile = lc_storage_path() . 'rate_limit_stats_' . md5($ip) . '.txt';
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
    @chmod($cacheFile, 0600);
    return $allowed;
}

// 同一个 IP 对同一个分享在 6 小时内只计一次浏览
function statsShouldCountView($id, $windowSeconds) {
    $cacheFile = lc_storage_path() . 'rate_limit_stats_view_' . md5(getClientIP() . '|' . $id) . '.txt';
    $fp = @fopen($cacheFile, 'c+');
    if ($fp === false) return true;
    if (!flock($fp, LOCK_EX)) {
        fclose($fp);
        return true;
    }
    $data = json_decode(stream_get_contents($fp), true);
    $now = time();
    if (is_array($data) && isset($data['time']) && ($now - (int)$data['time']) < $windowSeconds) {
        flock($fp, LOCK_UN);
        fclose($fp);
        return false;
    }
    rewind($fp);
    ftruncate($fp, 0);
    fwrite($fp, json_encode(['time' => $now]));
    fflush($fp);
    flock($fp, LOCK_UN);
    fclose($fp);
    @chmod($cacheFile, 0600);
    return true;
}

function cleanupRateLimitFiles($path, $maxAgeSeconds) {
    $threshold = time() - $maxAgeSeconds;
    $files = glob($path . 'rate_limit_stats_*.txt');
    if (!$files) return;
    foreach ($files as $file) {
        if (is_file($file) && filemtime($file) < $threshold) {
            @unlink($file);
        }
    }
}

if (mt_rand(1, 10) === 1) {
    cleanupRateLimitFiles($storage_path, 7200);
}

if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
    http_response_code(200);
    exit;
}

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    http_response_code(405);
    echo json_encode([
        'success' => false,
        'message' => '不支持的请求方法'
    ]);
    exit;
}

// 仅接受前台页面脚本发起的浏览上报
$viewHeader = isset($_SERVER['HTTP_X_LOVECODE_VIEW']) ? (string)$_SERVER['HTTP_X_LOVECODE_VIEW'] : '';
if ($viewHeader !== '1') {
    http_response_code(403);
    echo json_encode([
        'success' => false,
        'message' => '无效的浏览上报来源'
    ]);
    exit;
}
if (isset($_SERVER['HTTP_ORIGIN']) && $_SERVER['HTTP_ORIGIN'] !== '') {
    if ($allowedOrigin === null) {
        http_response_code(403);
        echo json_encode([
            'success' => false,
            'message' => '无效的浏览上报来源'
        ]);
        exit;
    }
}

$clientIP = getClientIP();
if (!checkRateLimit($clientIP, $rate_limit_max, $rate_limit_window)) {
    http_response_code(429);
    echo json_encode([
        'success' => false,
        'message' => '请求过于频繁，请稍后再试'
    ]);
    exit;
}

$data = json_decode(file_get_contents('php://input'), true);
if (!$data || !isset($data['id'], $data['action'])) {
    http_response_code(400);
    echo json_encode([
        'success' => false,
        'message' => '无效的请求数据'
    ]);
    exit;
}

$id = $data['id'];
$action = $data['action'];

if (!validateId($id)) {
    http_response_code(400);
    echo json_encode([
        'success' => false,
        'message' => '无效的ID格式'
    ]);
    exit;
}

if ($action !== 'view') {
    http_response_code(400);
    echo json_encode([
        'success' => false,
        'message' => '无效的统计操作'
    ]);
    exit;
}

$filePath = $storage_path . $id . '.json';

if (!file_exists($filePath)) {
    http_response_code(404);
    echo json_encode([
        'success' => false,
        'message' => '配置不存在'
    ]);
    exit;
}

$fp = fopen($filePath, 'c+');
if ($fp === false) {
    http_response_code(500);
    echo json_encode([
        'success' => false,
        'message' => '无法打开配置文件'
    ]);
    exit;
}

if (!flock($fp, LOCK_EX)) {
    fclose($fp);
    http_response_code(503);
    echo json_encode([
        'success' => false,
        'message' => '服务繁忙，请稍后重试'
    ]);
    exit;
}

$content = stream_get_contents($fp);
$configData = json_decode($content, true);

if (!$configData) {
    flock($fp, LOCK_UN);
    fclose($fp);
    http_response_code(500);
    echo json_encode([
        'success' => false,
        'message' => '配置文件损坏'
    ]);
    exit;
}

if (!isset($configData['viewCount'])) {
    $configData['viewCount'] = 0;
}

if (!empty($configData['paused'])) {
    flock($fp, LOCK_UN);
    fclose($fp);
    http_response_code(403);
    echo json_encode([
        'success' => false,
        'message' => '该分享已被站长暂停访问'
    ]);
    exit;
}

if (isset($configData['expire']) && is_numeric($configData['expire']) && lc_now_ms() > $configData['expire']) {
    flock($fp, LOCK_UN);
    fclose($fp);
    http_response_code(410);
    echo json_encode([
        'success' => false,
        'message' => '配置已过期'
    ]);
    exit;
}

$counted = statsShouldCountView($id, $view_dedup_window);
if ($counted) {
    $configData['viewCount']++;
    $jsonData = json_encode($configData, JSON_UNESCAPED_UNICODE);
    rewind($fp);
    ftruncate($fp, 0);
    fwrite($fp, $jsonData);
    fflush($fp);
    @chmod($filePath, 0600);
}
flock($fp, LOCK_UN);
fclose($fp);

echo json_encode([
    'success' => true,
    'data' => [
        'viewCount' => $configData['viewCount'],
        'counted' => $counted
    ]
]);
?>