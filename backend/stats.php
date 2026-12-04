<?php
header('Content-Type: application/json');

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
    header('Access-Control-Allow-Methods: POST, OPTIONS');
    header('Access-Control-Allow-Headers: Content-Type');
}

$storage_path = __DIR__ . '/storage/';

function validateId($id) {
    return preg_match('/^[a-zA-Z0-9]{6,12}$/', $id);
}

if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
    http_response_code(200);
    exit;
}

if ($_SERVER['REQUEST_METHOD'] === 'POST') {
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

    if ($action === 'view') {
        $configData['viewCount']++;
    }

    $jsonData = json_encode($configData, JSON_UNESCAPED_UNICODE);
    rewind($fp);
    ftruncate($fp, 0);
    fwrite($fp, $jsonData);
    fflush($fp);
    flock($fp, LOCK_UN);
    fclose($fp);

    echo json_encode([
        'success' => true,
        'data' => [
            'viewCount' => $configData['viewCount']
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