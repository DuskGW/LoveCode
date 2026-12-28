<?php
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store, no-cache, must-revalidate');
require_once __DIR__ . '/common.php';

if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
    http_response_code(200);
    exit;
}

function adminOut($status, $payload) {
    http_response_code($status);
    echo json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

function adminFail($status, $message, $extra = []) {
    adminOut($status, array_merge(['success' => false, 'message' => $message], $extra));
}

function adminInput() {
    static $input = null;
    if ($input !== null) return $input;
    $raw = file_get_contents('php://input');
    $data = json_decode((string)$raw, true);
    $input = is_array($data) ? $data : [];
    return $input;
}

function adminClientIP() {
    $remote = isset($_SERVER['REMOTE_ADDR']) ? $_SERVER['REMOTE_ADDR'] : '';
    return filter_var($remote, FILTER_VALIDATE_IP) ? $remote : 'unknown';
}

function adminB64UrlEncode($data) {
    return rtrim(strtr(base64_encode($data), '+/', '-_'), '=');
}

function adminB64UrlDecode($data) {
    $data = strtr($data, '-_', '+/');
    $pad = strlen($data) % 4;
    if ($pad) $data .= str_repeat('=', 4 - $pad);
    return base64_decode($data);
}

function adminClientUaHash() {
    $ua = isset($_SERVER['HTTP_USER_AGENT']) ? (string)$_SERVER['HTTP_USER_AGENT'] : '';
    return substr(hash('sha256', $ua), 0, 16);
}

function adminIssueCookie($store) {
    $exp = time() + 12 * 3600;
    $payload = adminB64UrlEncode(json_encode([
        'u' => $store['username'],
        'ua' => adminClientUaHash(),
        'exp' => $exp,
        'iat' => time(),
    ]));
    $sig = hash_hmac('sha256', $payload, $store['tokenSecret']);
    $token = $payload . '.' . $sig;
    if (PHP_VERSION_ID >= 70300) {
        setcookie('lc_admin', $token, [
            'expires' => $exp,
            'path' => '/',
            'httponly' => true,
            'secure' => lc_is_https(),
            'samesite' => 'Lax',
        ]);
    } else {
        setcookie('lc_admin', $token, $exp, '/', '', lc_is_https(), true);
    }
    return $exp;
}

function adminClearCookie() {
    if (PHP_VERSION_ID >= 70300) {
        setcookie('lc_admin', '', [
            'expires' => time() - 3600,
            'path' => '/',
            'httponly' => true,
            'secure' => lc_is_https(),
            'samesite' => 'Lax',
        ]);
    } else {
        setcookie('lc_admin', '', time() - 3600, '/', '', lc_is_https(), true);
    }
}

function adminIsAuthed($store) {
    $token = isset($_COOKIE['lc_admin']) ? (string)$_COOKIE['lc_admin'] : '';
    if ($token === '' || strpos($token, '.') === false) return false;
    $parts = explode('.', $token, 2);
    if (count($parts) !== 2) return false;
    $expected = hash_hmac('sha256', $parts[0], $store['tokenSecret']);
    if (!hash_equals($expected, $parts[1])) return false;
    $json = adminB64UrlDecode($parts[0]);
    $payload = json_decode((string)$json, true);
    if (!is_array($payload) || !isset($payload['u'], $payload['exp'], $payload['ua'])) return false;
    if (!hash_equals((string)$store['username'], (string)$payload['u'])) return false;
    if (!hash_equals(adminClientUaHash(), (string)$payload['ua'])) return false;
    if ((int)$payload['exp'] < time()) return false;
    if (isset($payload['iat']) && ((int)$payload['exp'] - (int)$payload['iat']) > 12 * 3600 + 60) return false;
    return true;
}

function adminLoginRateFile() {
    return lc_storage_path() . 'rate_limit_admin_' . md5(adminClientIP()) . '.txt';
}

function adminLoginAllowed($maxAttempts = 6, $windowSeconds = 300) {
    $file = adminLoginRateFile();
    $fp = @fopen($file, 'c+');
    if ($fp === false) return true;
    if (!flock($fp, LOCK_EX)) {
        fclose($fp);
        return true;
    }
    $content = stream_get_contents($fp);
    $data = json_decode((string)$content, true);
    $now = time();
    if (!is_array($data) || !isset($data['count'], $data['time']) || ($now - (int)$data['time']) > $windowSeconds) {
        $data = ['count' => 1, 'time' => $now];
        $allowed = true;
    } elseif ((int)$data['count'] >= $maxAttempts) {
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

function adminResetLoginRate() {
    @unlink(adminLoginRateFile());
}

function adminActivityFile() {
    return lc_storage_path() . 'admin-activity.json';
}

function adminLogActivity($action, $target = '', $detail = '') {
    $file = adminActivityFile();
    $fp = @fopen($file, 'c+');
    if ($fp === false) return;
    if (!flock($fp, LOCK_EX)) {
        fclose($fp);
        return;
    }
    $content = stream_get_contents($fp);
    $list = json_decode((string)$content, true);
    if (!is_array($list)) $list = [];
    array_unshift($list, [
        'time' => lc_now_ms(),
        'action' => (string)$action,
        'target' => (string)$target,
        'detail' => lc_cut_text((string)$detail, 160, ''),
        'ip' => adminClientIP(),
    ]);
    if (count($list) > 200) $list = array_slice($list, 0, 200);
    rewind($fp);
    ftruncate($fp, 0);
    fwrite($fp, json_encode($list, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES));
    fflush($fp);
    flock($fp, LOCK_UN);
    fclose($fp);
}

function adminReadActivity($limit = 12) {
    $raw = @file_get_contents(adminActivityFile());
    $list = json_decode((string)$raw, true);
    if (!is_array($list)) return [];
    return array_slice($list, 0, $limit);
}

function adminNormalizeTheme($theme) {
    return in_array($theme, ['christmas', 'newyear'], true) ? $theme : '';
}

function adminShareStatus($record, $nowMs) {
    if (!empty($record['paused'])) return 'paused';
    $expire = isset($record['expire']) && is_numeric($record['expire']) ? (int)$record['expire'] : 0;
    if ($expire > 0 && $nowMs > $expire) return 'expired';
    return 'active';
}

function adminShareSummary($id, $record, $size = 0) {
    $config = isset($record['config']) && is_array($record['config']) ? $record['config'] : [];
    $now = lc_now_ms();
    $texts = [];
    if (isset($config['floatTexts']) && is_array($config['floatTexts'])) {
        foreach ($config['floatTexts'] as $text) {
            if (is_string($text) && $text !== '') $texts[] = $text;
        }
    }
    $images = isset($config['images']) && is_array($config['images']) ? $config['images'] : [];
    $music = isset($config['music']) && is_array($config['music']) ? $config['music'] : null;
    $theme = adminNormalizeTheme(isset($config['theme']) ? $config['theme'] : '');
    $friendName = lc_cut_text(isset($config['friendName']) && is_string($config['friendName']) ? $config['friendName'] : '亲爱的', 30, '亲爱的');
    $musicName = $music && isset($music['name']) && is_string($music['name']) ? $music['name'] : '';
    $musicArtist = $music && isset($music['artist']) && is_string($music['artist']) ? $music['artist'] : '';
    $createTime = isset($record['createTime']) && is_numeric($record['createTime']) ? (int)$record['createTime'] : 0;
    $expire = isset($record['expire']) && is_numeric($record['expire']) ? (int)$record['expire'] : 0;
    $viewCount = isset($record['viewCount']) && is_numeric($record['viewCount']) ? (int)$record['viewCount'] : 0;
    $client = isset($record['client']) && is_string($record['client']) ? $record['client'] : '';

    $summary = [
        'id' => $id,
        'friendName' => $friendName,
        'theme' => $theme,
        'status' => adminShareStatus($record, $now),
        'paused' => !empty($record['paused']),
        'viewCount' => $viewCount,
        'createTime' => $createTime,
        'expire' => $expire,
        'textCount' => count($texts),
        'imageCount' => count($images),
        'hasMusic' => $music !== null,
        'musicName' => $musicName,
        'musicArtist' => $musicArtist,
        'bubbleStyle' => isset($config['bubbleStyle']) ? (string)$config['bubbleStyle'] : 'classic',
        'selectedFont' => isset($config['selectedFont']) ? (string)$config['selectedFont'] : 'round',
        'selectedAnimation' => isset($config['selectedAnimation']) ? (string)$config['selectedAnimation'] : 'float',
        'density' => isset($config['density']) ? (string)$config['density'] : 'medium',
        'duration' => isset($config['duration']) && is_numeric($config['duration']) ? (int)$config['duration'] : 4,
        'previewText' => lc_cut_text(isset($texts[0]) ? $texts[0] : '', 36, ''),
        'client' => $client,
        'size' => (int)$size,
        '_search' => function_exists('mb_strtolower')
            ? mb_strtolower($id . ' ' . $friendName . ' ' . implode(' ', $texts) . ' ' . $musicName . ' ' . $musicArtist . ' ' . $client, 'UTF-8')
            : strtolower($id . ' ' . $friendName . ' ' . implode(' ', $texts) . ' ' . $musicName . ' ' . $musicArtist . ' ' . $client),
        '_file' => lc_storage_path() . $id . '.json',
    ];
    return $summary;
}

function adminStripInternal($summary) {
    unset($summary['_search']);
    unset($summary['_file']);
    return $summary;
}

function adminScanShares() {
    $items = [];
    $files = glob(lc_storage_path() . '*.json');
    if (!$files) return $items;
    foreach ($files as $file) {
        $base = basename($file);
        if (!preg_match('/^[A-Za-z0-9]{6,12}\.json$/', $base)) continue;
        if (!is_file($file)) continue;
        $raw = @file_get_contents($file);
        $record = json_decode((string)$raw, true);
        if (!is_array($record)) continue;
        $id = substr($base, 0, -5);
        $items[] = adminShareSummary($id, $record, @filesize($file));
    }
    return $items;
}

function adminReadShareFile($id) {
    if (!lc_validate_share_id($id)) return null;
    $file = lc_storage_path() . $id . '.json';
    if (!is_file($file)) return null;
    $raw = @file_get_contents($file);
    $record = json_decode((string)$raw, true);
    if (!is_array($record)) return null;
    return ['id' => $id, 'file' => $file, 'record' => $record];
}

function adminMutateShare($id, $mutator) {
    if (!lc_validate_share_id($id)) return ['error' => 'invalid'];
    $file = lc_storage_path() . $id . '.json';
    if (!is_file($file)) return ['error' => 'not_found'];
    $fp = @fopen($file, 'c+');
    if ($fp === false) return ['error' => 'open_failed'];
    if (!flock($fp, LOCK_EX)) {
        fclose($fp);
        return ['error' => 'lock_failed'];
    }
    $content = stream_get_contents($fp);
    $record = json_decode((string)$content, true);
    if (!is_array($record)) {
        flock($fp, LOCK_UN);
        fclose($fp);
        return ['error' => 'corrupted'];
    }
    $result = call_user_func($mutator, $record);
    if (!is_array($result)) {
        flock($fp, LOCK_UN);
        fclose($fp);
        return ['error' => 'invalid_update'];
    }
    $json = json_encode($result, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    rewind($fp);
    ftruncate($fp, 0);
    $written = fwrite($fp, $json);
    fflush($fp);
    flock($fp, LOCK_UN);
    fclose($fp);
    if ($written !== strlen($json)) return ['error' => 'write_failed'];
    return ['ok' => true, 'record' => $result];
}

function adminDirStats($dir) {
    $files = glob($dir . '*');
    $count = 0;
    $bytes = 0;
    if ($files) {
        foreach ($files as $f) {
            if (is_file($f)) {
                $count++;
                $bytes += (int)@filesize($f);
            }
        }
    }
    return ['count' => $count, 'bytes' => $bytes];
}

$store = lc_admin_store();
$input = adminInput();
$action = isset($_GET['action']) ? (string)$_GET['action'] : '';
if ($action === '') {
    $action = isset($input['action']) ? (string)$input['action'] : '';
}

// 只允许同源后台脚本发起的写请求
if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    $adminHeader = isset($_SERVER['HTTP_X_ADMIN_REQUEST']) ? (string)$_SERVER['HTTP_X_ADMIN_REQUEST'] : '';
    if ($adminHeader !== '1') {
        adminFail(403, '请求校验失败，请刷新页面后重试');
    }
}

if ($action === 'login') {
    if ($_SERVER['REQUEST_METHOD'] !== 'POST') adminFail(405, '仅支持 POST');
    if (!adminLoginAllowed()) {
        adminFail(429, '尝试次数过多，请 5 分钟后再试');
    }
    $username = isset($input['username']) && is_string($input['username']) ? trim($input['username']) : '';
    $password = isset($input['password']) && is_string($input['password']) ? $input['password'] : '';
    $userOk = hash_equals((string)$store['username'], $username);
    $passOk = lc_verify_password($password, $store['passwordHash']);
    if (!$userOk || !$passOk) {
        adminLogActivity('login_failed', $username, '账号或密码错误');
        adminFail(401, '账号或密码错误');
    }
    adminResetLoginRate();
    adminIssueCookie($store);
    adminLogActivity('login', $store['username'], '登录后台');
    adminOut(200, [
        'success' => true,
        'data' => [
            'username' => $store['username'],
            'mustChangePassword' => !empty($store['mustChangePassword']),
        ],
    ]);
}

if ($action === 'logout') {
    adminClearCookie();
    if (adminIsAuthed($store)) adminLogActivity('logout', $store['username'], '退出后台');
    adminOut(200, ['success' => true, 'message' => '已退出登录']);
}

if ($action === 'export') {
    if (!adminIsAuthed($store)) adminFail(401, '请先登录');
    $format = isset($_GET['format']) && $_GET['format'] === 'csv' ? 'csv' : 'json';
    $items = adminScanShares();
    usort($items, function ($a, $b) { return $b['createTime'] - $a['createTime']; });
    adminLogActivity('export', 'shares', '导出 ' . $format . ' 备份，共 ' . count($items) . ' 条');
    $stamp = date('Ymd-His');
    if ($format === 'json') {
        $records = [];
        foreach ($items as $item) {
            $raw = @file_get_contents($item['_file']);
            $record = json_decode((string)$raw, true);
            if (is_array($record)) $records[] = $record;
        }
        header('Content-Type: application/json; charset=utf-8');
        header('Content-Disposition: attachment; filename="lovecode-shares-' . $stamp . '.json"');
        echo json_encode($records, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRETTY_PRINT);
        exit;
    }
    header('Content-Type: text/csv; charset=utf-8');
    header('Content-Disposition: attachment; filename="lovecode-shares-' . $stamp . '.csv"');
    $out = fopen('php://output', 'w');
    fwrite($out, "\xEF\xBB\xBF");
    fputcsv($out, ['ID', '称呼', '主题', '状态', '浏览量', '创建时间', '到期时间', '气泡样式', '字体', '动画', '密度', '速度', '祝福条数', '图片数', '音乐', '预览']);
    foreach ($items as $item) {
        $themeLabel = $item['theme'] === 'christmas' ? '圣诞限定' : ($item['theme'] === 'newyear' ? '元旦限定' : '标准');
        $statusLabel = $item['status'] === 'paused' ? '已暂停' : ($item['status'] === 'expired' ? '已过期' : '有效');
        fputcsv($out, [
            $item['id'],
            $item['friendName'],
            $themeLabel,
            $statusLabel,
            $item['viewCount'],
            $item['createTime'] ? date('Y-m-d H:i:s', (int)($item['createTime'] / 1000)) : '',
            $item['expire'] ? date('Y-m-d H:i:s', (int)($item['expire'] / 1000)) : '',
            $item['bubbleStyle'],
            $item['selectedFont'],
            $item['selectedAnimation'],
            $item['density'],
            $item['duration'],
            $item['textCount'],
            $item['imageCount'],
            trim($item['musicName'] . ' ' . $item['musicArtist']),
            $item['previewText'],
        ]);
    }
    fclose($out);
    exit;
}

if ($action === 'session') {
    if (!adminIsAuthed($store)) {
        adminOut(200, ['success' => true, 'data' => ['authenticated' => false]]);
    }
    adminOut(200, [
        'success' => true,
        'data' => [
            'authenticated' => true,
            'username' => $store['username'],
            'mustChangePassword' => !empty($store['mustChangePassword']),
        ],
    ]);
}

if (!adminIsAuthed($store)) {
    adminFail(401, '请先登录后台');
}

if ($action === 'me') {
    adminOut(200, [
        'success' => true,
        'data' => [
            'username' => $store['username'],
            'mustChangePassword' => !empty($store['mustChangePassword']),
        ],
    ]);
}

if ($action === 'dashboard') {
    $items = adminScanShares();
    $now = lc_now_ms();
    $todayStart = strtotime('today') * 1000;
    $soonEnd = $now + 3 * 86400 * 1000;
    $rangeDays = isset($input['days']) && in_array((int)$input['days'], [7, 14, 30], true) ? (int)$input['days'] : 7;
    $stats = [
        'total' => count($items),
        'active' => 0,
        'paused' => 0,
        'expired' => 0,
        'totalViews' => 0,
        'todayNew' => 0,
        'expiringSoon' => 0,
        'withMusic' => 0,
        'withImages' => 0,
        'themeCounts' => ['standard' => 0, 'christmas' => 0, 'newyear' => 0],
    ];
    $shareBytes = 0;
    foreach ($items as $item) {
        $stats[$item['status']]++;
        $stats['totalViews'] += $item['viewCount'];
        if ($item['createTime'] >= $todayStart) $stats['todayNew']++;
        if ($item['status'] === 'active' && $item['expire'] > $now && $item['expire'] <= $soonEnd) $stats['expiringSoon']++;
        if ($item['hasMusic']) $stats['withMusic']++;
        if ($item['imageCount'] > 0) $stats['withImages']++;
        $themeKey = $item['theme'] === '' ? 'standard' : $item['theme'];
        if (isset($stats['themeCounts'][$themeKey])) $stats['themeCounts'][$themeKey]++;
        $shareBytes += $item['size'];
    }

    $daily = [];
    for ($i = $rangeDays - 1; $i >= 0; $i--) {
        $dayStart = strtotime("-$i day 00:00");
        $dayEnd = $dayStart + 86400;
        $count = 0;
        foreach ($items as $item) {
            $ts = (int)($item['createTime'] / 1000);
            if ($ts >= $dayStart && $ts < $dayEnd) $count++;
        }
        $daily[] = [
            'date' => date('Y-m-d', $dayStart),
            'label' => date('m-d', $dayStart),
            'count' => $count,
        ];
    }

    $byViews = $items;
    usort($byViews, function ($a, $b) { return $b['viewCount'] - $a['viewCount']; });
    $topShares = [];
    foreach (array_slice($byViews, 0, 5) as $item) {
        if ($item['viewCount'] <= 0) break;
        $topShares[] = adminStripInternal($item);
    }

    $byNew = $items;
    usort($byNew, function ($a, $b) { return $b['createTime'] - $a['createTime']; });
    $recentShares = [];
    foreach (array_slice($byNew, 0, 6) as $item) {
        $recentShares[] = adminStripInternal($item);
    }

    $storageStat = adminDirStats(lc_storage_path());
    $rateFiles = glob(lc_storage_path() . 'rate_limit_*.txt');
    $rateBytes = 0;
    if ($rateFiles) {
        foreach ($rateFiles as $f) {
            if (is_file($f)) $rateBytes += (int)@filesize($f);
        }
    }
    $tmpFiles = glob(lc_storage_path() . '*.tmp');
    $tmpBytes = 0;
    if ($tmpFiles) {
        foreach ($tmpFiles as $f) {
            if (is_file($f)) $tmpBytes += (int)@filesize($f);
        }
    }
    $logStat = adminDirStats(lc_logs_path());
    $diskFree = @disk_free_space(lc_storage_path());
    $diskTotal = @disk_total_space(lc_storage_path());

    adminOut(200, [
        'success' => true,
        'data' => [
            'stats' => $stats,
            'daily' => $daily,
            'rangeDays' => $rangeDays,
            'topShares' => $topShares,
            'recentShares' => $recentShares,
            'activity' => adminReadActivity(10),
            'storage' => [
                'storageFiles' => $storageStat['count'],
                'storageBytes' => $storageStat['bytes'],
                'shareFiles' => count($items),
                'shareBytes' => $shareBytes,
                'rateFiles' => $rateFiles ? count($rateFiles) : 0,
                'rateBytes' => $rateBytes,
                'tmpFiles' => $tmpFiles ? count($tmpFiles) : 0,
                'tmpBytes' => $tmpBytes,
                'logFiles' => $logStat['count'],
                'logBytes' => $logStat['bytes'],
                'diskFree' => $diskFree === false ? null : (float)$diskFree,
                'diskTotal' => $diskTotal === false ? null : (float)$diskTotal,
            ],
        ],
    ]);
}

if ($action === 'list') {
    $q = lc_trim_text(isset($input['q']) ? $input['q'] : '', 80, '');
    $qLower = function_exists('mb_strtolower') ? mb_strtolower($q, 'UTF-8') : strtolower($q);
    $themeFilter = isset($input['theme']) && in_array($input['theme'], ['standard', 'christmas', 'newyear'], true) ? $input['theme'] : '';
    $statusFilter = isset($input['status']) && in_array($input['status'], ['active', 'paused', 'expired'], true) ? $input['status'] : '';
    $dateFilter = isset($input['date']) && is_string($input['date']) && preg_match('/^\d{4}-\d{2}-\d{2}$/', $input['date']) ? $input['date'] : '';
    $flagFilter = isset($input['flag']) && in_array($input['flag'], ['expiring', 'music', 'images'], true) ? $input['flag'] : '';
    $sort = isset($input['sort']) ? (string)$input['sort'] : 'newest';
    if (!in_array($sort, ['newest', 'oldest', 'views', 'expireAsc', 'expireDesc'], true)) $sort = 'newest';
    $page = isset($input['page']) && is_numeric($input['page']) ? max(1, (int)$input['page']) : 1;
    $pageSize = isset($input['pageSize']) && is_numeric($input['pageSize']) ? (int)$input['pageSize'] : 10;
    $pageSize = max(5, min(50, $pageSize));

    $all = adminScanShares();
    $now = lc_now_ms();
    $expiringEnd = $now + 3 * 86400 * 1000;
    $filtered = [];
    $summaryStats = ['total' => 0, 'active' => 0, 'paused' => 0, 'expired' => 0, 'totalViews' => 0];
    foreach ($all as $item) {
        if ($qLower !== '' && strpos($item['_search'], $qLower) === false) continue;
        $themeKey = $item['theme'] === '' ? 'standard' : $item['theme'];
        if ($themeFilter !== '' && $themeKey !== $themeFilter) continue;
        if ($statusFilter !== '' && $item['status'] !== $statusFilter) continue;
        if ($dateFilter !== '' && date('Y-m-d', (int)($item['createTime'] / 1000)) !== $dateFilter) continue;
        if ($flagFilter === 'expiring' && !($item['status'] === 'active' && $item['expire'] > $now && $item['expire'] <= $expiringEnd)) continue;
        if ($flagFilter === 'music' && empty($item['hasMusic'])) continue;
        if ($flagFilter === 'images' && (int)$item['imageCount'] <= 0) continue;
        $filtered[] = $item;
        $summaryStats['total']++;
        $summaryStats[$item['status']]++;
        $summaryStats['totalViews'] += $item['viewCount'];
    }

    usort($filtered, function ($a, $b) use ($sort) {
        if ($sort === 'oldest') return $a['createTime'] - $b['createTime'];
        if ($sort === 'views') return $b['viewCount'] - $a['viewCount'];
        if ($sort === 'expireAsc') return $a['expire'] - $b['expire'];
        if ($sort === 'expireDesc') return $b['expire'] - $a['expire'];
        return $b['createTime'] - $a['createTime'];
    });

    $total = count($filtered);
    $totalPages = max(1, (int)ceil($total / $pageSize));
    if ($page > $totalPages) $page = $totalPages;
    $slice = array_slice($filtered, ($page - 1) * $pageSize, $pageSize);
    $resultItems = [];
    foreach ($slice as $item) $resultItems[] = adminStripInternal($item);

    adminOut(200, [
        'success' => true,
        'data' => [
            'items' => $resultItems,
            'total' => $total,
            'page' => $page,
            'pageSize' => $pageSize,
            'totalPages' => $totalPages,
            'stats' => $summaryStats,
        ],
    ]);
}

if ($action === 'detail') {
    $id = isset($input['id']) && is_string($input['id']) ? $input['id'] : '';
    if (!lc_validate_share_id($id)) adminFail(400, '无效的 ID');
    $found = adminReadShareFile($id);
    if (!$found) adminFail(404, '分享记录不存在');
    $record = $found['record'];
    $config = isset($record['config']) && is_array($record['config']) ? $record['config'] : [];
    $details = [
        'id' => $id,
        'friendName' => isset($config['friendName']) ? (string)$config['friendName'] : '亲爱的',
        'theme' => adminNormalizeTheme(isset($config['theme']) ? $config['theme'] : ''),
        'status' => adminShareStatus($record, lc_now_ms()),
        'paused' => !empty($record['paused']),
        'viewCount' => isset($record['viewCount']) && is_numeric($record['viewCount']) ? (int)$record['viewCount'] : 0,
        'createTime' => isset($record['createTime']) && is_numeric($record['createTime']) ? (int)$record['createTime'] : 0,
        'expire' => isset($record['expire']) && is_numeric($record['expire']) ? (int)$record['expire'] : 0,
        'client' => isset($record['client']) && is_string($record['client']) ? $record['client'] : '',
        'bubbleStyle' => isset($config['bubbleStyle']) ? (string)$config['bubbleStyle'] : 'classic',
        'selectedFont' => isset($config['selectedFont']) ? (string)$config['selectedFont'] : 'round',
        'selectedAnimation' => isset($config['selectedAnimation']) ? (string)$config['selectedAnimation'] : 'float',
        'density' => isset($config['density']) ? (string)$config['density'] : 'medium',
        'duration' => isset($config['duration']) && is_numeric($config['duration']) ? (int)$config['duration'] : 4,
        'images' => [],
        'floatTexts' => [],
        'music' => null,
    ];
    if (isset($config['images']) && is_array($config['images'])) {
        foreach ($config['images'] as $img) {
            if (is_string($img) && $img !== '') $details['images'][] = $img;
        }
    }
    if (isset($config['floatTexts']) && is_array($config['floatTexts'])) {
        foreach ($config['floatTexts'] as $text) {
            if (is_string($text)) $details['floatTexts'][] = $text;
        }
    }
    if (isset($config['music']) && is_array($config['music'])) {
        $details['music'] = $config['music'];
    }
    adminOut(200, ['success' => true, 'data' => $details]);
}

if ($action === 'update') {
    if ($_SERVER['REQUEST_METHOD'] !== 'POST') adminFail(405, '仅支持 POST');
    $id = isset($input['id']) && is_string($input['id']) ? $input['id'] : '';
    if (!lc_validate_share_id($id)) adminFail(400, '无效的 ID');
    $patch = isset($input['patch']) && is_array($input['patch']) ? $input['patch'] : [];
    if (count($patch) === 0) adminFail(400, '没有需要保存的修改');
    $now = lc_now_ms();
    $changes = [];

    $result = adminMutateShare($id, function ($record) use ($patch, $now, &$changes) {
        if (!isset($record['config']) || !is_array($record['config'])) $record['config'] = [];
        $config = &$record['config'];
        if (array_key_exists('friendName', $patch)) {
            $config['friendName'] = lc_trim_text($patch['friendName'], 30, '亲爱的');
            $changes[] = '称呼';
        }
        if (array_key_exists('floatTexts', $patch)) {
            if (!is_array($patch['floatTexts'])) return false;
            $texts = [];
            foreach ($patch['floatTexts'] as $text) {
                if (!is_string($text)) continue;
                $text = trim($text);
                if ($text === '') continue;
                $texts[] = lc_cut_text($text, 200);
                if (count($texts) >= 100) break;
            }
            if (count($texts) === 0) return false;
            $config['floatTexts'] = $texts;
            $changes[] = '祝福语';
        }
        if (array_key_exists('theme', $patch)) {
            $config['theme'] = adminNormalizeTheme((string)$patch['theme']);
            $changes[] = '主题';
        }
        if (array_key_exists('paused', $patch)) {
            $record['paused'] = !empty($patch['paused']);
            $changes[] = $record['paused'] ? '暂停访问' : '恢复访问';
        }
        if (array_key_exists('expire', $patch)) {
            if (!is_numeric($patch['expire']) || (float)$patch['expire'] <= 0) return false;
            $expire = (int)$patch['expire'];
            $record['expire'] = min($now + 365 * 86400 * 1000, max($now, $expire));
            $changes[] = '到期时间';
        } elseif (array_key_exists('extendDays', $patch)) {
            if (!is_numeric($patch['extendDays'])) return false;
            $days = max(1, min(365, (int)$patch['extendDays']));
            $base = isset($record['expire']) && is_numeric($record['expire']) ? max($now, (int)$record['expire']) : $now;
            $record['expire'] = min($now + 730 * 86400 * 1000, $base + $days * 86400 * 1000);
            $changes[] = '延长 ' . $days . ' 天';
        }
        $record['updatedAt'] = $now;
        return $record;
    });

    if (isset($result['error'])) {
        if ($result['error'] === 'not_found') adminFail(404, '分享记录不存在');
        if ($result['error'] === 'invalid') adminFail(400, '无效的修改内容');
        adminFail(500, '保存失败，请检查存储目录权限');
    }
    adminLogActivity('update', $id, implode('、', array_unique($changes)));
    $summary = adminShareSummary($id, $result['record'], @filesize(lc_storage_path() . $id . '.json'));
    adminOut(200, ['success' => true, 'message' => '已保存修改', 'data' => adminStripInternal($summary)]);
}

if ($action === 'bulk') {
    if ($_SERVER['REQUEST_METHOD'] !== 'POST') adminFail(405, '仅支持 POST');
    $op = isset($input['op']) ? (string)$input['op'] : '';
    if (!in_array($op, ['delete', 'pause', 'resume', 'extend'], true)) adminFail(400, '未知的批量操作');
    $ids = isset($input['ids']) && is_array($input['ids']) ? array_slice($input['ids'], 0, 500) : [];
    $days = isset($input['days']) && is_numeric($input['days']) ? max(1, min(365, (int)$input['days'])) : 7;
    $now = lc_now_ms();
    $affected = 0;
    $failed = 0;
    foreach ($ids as $id) {
        if (!lc_validate_share_id($id)) {
            $failed++;
            continue;
        }
        if ($op === 'delete') {
            $file = lc_storage_path() . $id . '.json';
            if (is_file($file) && @unlink($file)) $affected++;
            else $failed++;
            continue;
        }
        $result = adminMutateShare($id, function ($record) use ($op, $now, $days) {
            if ($op === 'pause') {
                $record['paused'] = true;
            } elseif ($op === 'resume') {
                $record['paused'] = false;
            } elseif ($op === 'extend') {
                $base = isset($record['expire']) && is_numeric($record['expire']) ? max($now, (int)$record['expire']) : $now;
                $record['expire'] = min($now + 730 * 86400 * 1000, $base + $days * 86400 * 1000);
            }
            $record['updatedAt'] = $now;
            return $record;
        });
        if (!empty($result['ok'])) $affected++;
        else $failed++;
    }
    $opLabel = ['delete' => '批量删除', 'pause' => '批量暂停', 'resume' => '批量恢复', 'extend' => '批量延长' . $days . '天'];
    adminLogActivity('bulk_' . $op, $affected . ' 条', $opLabel[$op]);
    adminOut(200, [
        'success' => true,
        'message' => $opLabel[$op] . '完成，共处理 ' . $affected . ' 条',
        'data' => ['affected' => $affected, 'failed' => $failed],
    ]);
}

if ($action === 'cleanup') {
    if ($_SERVER['REQUEST_METHOD'] !== 'POST') adminFail(405, '仅支持 POST');
    $target = isset($input['target']) ? (string)$input['target'] : 'all';
    if (!in_array($target, ['expired', 'runtime', 'all', 'logs'], true)) adminFail(400, '未知的清理类型');
    $now = lc_now_ms();
    $removedShares = 0;
    $freedBytes = 0;
    $removedRateFiles = 0;
    $removedTmpFiles = 0;
    $clearedLogs = 0;

    if ($target === 'expired' || $target === 'all') {
        foreach (adminScanShares() as $item) {
            if (!($item['expire'] > 0 && $now > $item['expire'])) continue;
            $size = (int)$item['size'];
            if (is_file($item['_file']) && @unlink($item['_file'])) {
                $removedShares++;
                $freedBytes += $size;
            }
        }
    }
    if ($target === 'runtime' || $target === 'all') {
        $rateFiles = glob(lc_storage_path() . 'rate_limit_*.txt');
        if ($rateFiles) {
            foreach ($rateFiles as $f) {
                if (!is_file($f)) continue;
                $size = (int)@filesize($f);
                if (@unlink($f)) {
                    $removedRateFiles++;
                    $freedBytes += $size;
                }
            }
        }
        $tmpFiles = glob(lc_storage_path() . '*.tmp');
        if ($tmpFiles) {
            foreach ($tmpFiles as $f) {
                if (!is_file($f)) continue;
                if (time() - filemtime($f) < 300) continue;
                $size = (int)@filesize($f);
                if (@unlink($f)) {
                    $removedTmpFiles++;
                    $freedBytes += $size;
                }
            }
        }
    }
    if ($target === 'logs' || $target === 'all') {
        $logFiles = glob(lc_logs_path() . '*');
        if ($logFiles) {
            foreach ($logFiles as $f) {
                if (!is_file($f) || basename($f) === '.htaccess') continue;
                $size = (int)@filesize($f);
                if (@unlink($f)) {
                    $clearedLogs++;
                    $freedBytes += $size;
                }
            }
        }
    }

    $label = ['expired' => '清理过期分享', 'runtime' => '清理限流与临时文件', 'all' => '一键清理', 'logs' => '清空日志'][$target];
    adminLogActivity('cleanup', $target, $label . '：分享 ' . $removedShares . ' 条，限流 ' . $removedRateFiles . ' 个，临时 ' . $removedTmpFiles . ' 个');
    adminOut(200, [
        'success' => true,
        'message' => $label . '完成',
        'data' => [
            'removedShares' => $removedShares,
            'removedRateFiles' => $removedRateFiles,
            'removedTmpFiles' => $removedTmpFiles,
            'clearedLogs' => $clearedLogs,
            'freedBytes' => $freedBytes,
        ],
    ]);
}

if ($action === 'get-settings') {
    adminOut(200, ['success' => true, 'data' => lc_get_site_settings()]);
}

if ($action === 'save-settings') {
    if ($_SERVER['REQUEST_METHOD'] !== 'POST') adminFail(405, '仅支持 POST');
    $s = isset($input['settings']) && is_array($input['settings']) ? $input['settings'] : [];
    $current = lc_get_site_settings();
    $next = [
        'siteTitle' => lc_trim_text(isset($s['siteTitle']) ? $s['siteTitle'] : $current['siteTitle'], 60, $current['siteTitle']),
        'announcement' => lc_trim_text(isset($s['announcement']) ? $s['announcement'] : '', 240, ''),
        'showChristmas' => array_key_exists('showChristmas', $s) ? (bool)$s['showChristmas'] : $current['showChristmas'],
        'showNewYear' => array_key_exists('showNewYear', $s) ? (bool)$s['showNewYear'] : $current['showNewYear'],
        'defaultExpireDays' => isset($s['defaultExpireDays']) && is_numeric($s['defaultExpireDays']) ? max(1, min(30, (int)$s['defaultExpireDays'])) : $current['defaultExpireDays'],
        'maintenance' => array_key_exists('maintenance', $s) ? (bool)$s['maintenance'] : $current['maintenance'],
        'maintenanceMessage' => lc_trim_text(isset($s['maintenanceMessage']) ? $s['maintenanceMessage'] : $current['maintenanceMessage'], 200, $current['maintenanceMessage']),
    ];
    if (!lc_write_json_atomic(lc_site_settings_file(), $next, true)) {
        adminFail(500, '保存设置失败，请检查数据目录写权限');
    }
    adminLogActivity('settings', 'site', '更新站点设置');
    adminOut(200, ['success' => true, 'message' => '站点设置已保存', 'data' => $next]);
}

if ($action === 'change-password') {
    if ($_SERVER['REQUEST_METHOD'] !== 'POST') adminFail(405, '仅支持 POST');
    $currentPw = isset($input['currentPassword']) && is_string($input['currentPassword']) ? $input['currentPassword'] : '';
    $newPw = isset($input['newPassword']) && is_string($input['newPassword']) ? $input['newPassword'] : '';
    if (!lc_verify_password($currentPw, $store['passwordHash'])) adminFail(400, '当前密码错误');
    if (strlen($newPw) < 8) adminFail(400, '新密码至少需要 8 位');
    if (strlen($newPw) > 128) adminFail(400, '新密码过长');
    if ($newPw === $currentPw) adminFail(400, '新密码需要和当前密码不同');
    $store['passwordHash'] = lc_hash_password($newPw);
    $store['tokenSecret'] = bin2hex(random_bytes(32));
    $store['mustChangePassword'] = false;
    if (!lc_save_admin_store($store)) adminFail(500, '保存密码失败，请检查目录权限');
    @unlink(lc_admin_initial_password_file());
    adminIssueCookie($store);
    adminLogActivity('change_password', $store['username'], '修改后台密码');
    adminOut(200, ['success' => true, 'message' => '密码已更新，下次请使用新密码登录']);
}

if ($action === 'activity') {
    adminOut(200, ['success' => true, 'data' => adminReadActivity(40)]);
}

adminFail(400, '未知的操作');
?>