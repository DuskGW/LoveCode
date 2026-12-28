<?php
if (!defined('LOVECODE_COMMON')) {
define('LOVECODE_COMMON', true);
if (!ini_get('date.timezone')) {
    date_default_timezone_set('Asia/Shanghai');
}

function lc_now_ms() {
    return (int)round(microtime(true) * 1000);
}

function lc_storage_path() {
    return __DIR__ . '/storage/';
}

function lc_logs_path() {
    return __DIR__ . '/logs/';
}

function lc_is_https() {
    if (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off') return true;
    if (isset($_SERVER['SERVER_PORT']) && (int)$_SERVER['SERVER_PORT'] === 443) return true;
    if (isset($_SERVER['HTTP_X_FORWARDED_PROTO']) && strtolower((string)$_SERVER['HTTP_X_FORWARDED_PROTO']) === 'https') return true;
    return false;
}

function lc_default_site_settings() {
    return [
        'siteTitle' => '世界第二,你第一咯!',
        'announcement' => '',
        'showChristmas' => true,
        'showNewYear' => true,
        'defaultExpireDays' => 7,
        'maintenance' => false,
        'maintenanceMessage' => '站点正在维护升级，稍后再来看看吧。',
    ];
}

function lc_site_settings_file() {
    return lc_storage_path() . 'site-settings.json';
}

function lc_get_site_settings() {
    $defaults = lc_default_site_settings();
    $file = lc_site_settings_file();
    if (!is_file($file)) return $defaults;
    $raw = @file_get_contents($file);
    $data = json_decode((string)$raw, true);
    if (!is_array($data)) return $defaults;
    $settings = array_merge($defaults, $data);
    $settings['siteTitle'] = lc_trim_text(isset($data['siteTitle']) ? $data['siteTitle'] : $defaults['siteTitle'], 60, $defaults['siteTitle']);
    $settings['announcement'] = lc_trim_text(isset($data['announcement']) ? $data['announcement'] : '', 240, '');
    $settings['showChristmas'] = array_key_exists('showChristmas', $data) ? (bool)$data['showChristmas'] : true;
    $settings['showNewYear'] = array_key_exists('showNewYear', $data) ? (bool)$data['showNewYear'] : true;
    $settings['maintenance'] = array_key_exists('maintenance', $data) ? (bool)$data['maintenance'] : false;
    $settings['maintenanceMessage'] = lc_trim_text(isset($data['maintenanceMessage']) ? $data['maintenanceMessage'] : $defaults['maintenanceMessage'], 200, $defaults['maintenanceMessage']);
    $days = isset($data['defaultExpireDays']) && is_numeric($data['defaultExpireDays']) ? (int)$data['defaultExpireDays'] : 7;
    $settings['defaultExpireDays'] = max(1, min(30, $days));
    return $settings;
}

function lc_public_site_settings() {
    $settings = lc_get_site_settings();
    return [
        'siteTitle' => $settings['siteTitle'],
        'announcement' => $settings['announcement'],
        'showChristmas' => $settings['showChristmas'],
        'showNewYear' => $settings['showNewYear'],
        'maintenance' => $settings['maintenance'],
        'maintenanceMessage' => $settings['maintenanceMessage'],
        'defaultExpireDays' => $settings['defaultExpireDays'],
    ];
}

function lc_cut_text($value, $maxLength, $fallback = '') {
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

function lc_trim_text($value, $maxLength, $fallback = '') {
    if (!is_string($value)) return $fallback;
    $value = trim($value);
    if ($value === '') return $fallback;
    return lc_cut_text($value, $maxLength, $fallback);
}

function lc_validate_share_id($id) {
    return is_string($id) && preg_match('/^[a-zA-Z0-9]{6,12}$/', $id);
}

function lc_write_json_atomic($file, $data, $pretty = false) {
    $dir = dirname($file);
    if (!is_dir($dir)) {
        @mkdir($dir, 0755, true);
    }
    $flags = JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES;
    if ($pretty) $flags |= JSON_PRETTY_PRINT;
    $json = json_encode($data, $flags);
    if ($json === false) return false;
    $tmp = $file . '.' . bin2hex(random_bytes(4)) . '.tmp';
    if (@file_put_contents($tmp, $json, LOCK_EX) === false) return false;
    @chmod($tmp, 0644);
    if (!@rename($tmp, $file)) {
        @unlink($tmp);
        return false;
    }
    return true;
}

function lc_hash_password($password) {
    $iterations = 120000;
    $salt = random_bytes(16);
    $hash = hash_pbkdf2('sha256', $password, $salt, $iterations, 32, true);
    return 'pbkdf2_sha256$' . $iterations . '$' . bin2hex($salt) . '$' . bin2hex($hash);
}

function lc_verify_password($password, $stored) {
    if (!is_string($stored) || $stored === '') return false;
    if (strpos($stored, '$2') === 0 || strpos($stored, '$argon') === 0) {
        return password_verify($password, $stored);
    }
    $parts = explode('$', $stored);
    if (count($parts) !== 4 || $parts[0] !== 'pbkdf2_sha256') return false;
    $iterations = (int)$parts[1];
    if ($iterations < 1000 || $iterations > 2000000) return false;
    $salt = @hex2bin($parts[2]);
    if ($salt === false) return false;
    $calc = hash_pbkdf2('sha256', $password, $salt, $iterations, 32, true);
    return hash_equals(strtolower($parts[3]), bin2hex($calc));
}

function lc_admin_default_password() {
    return 'LoveCode@2027';
}

function lc_admin_store_file() {
    return lc_storage_path() . 'admin.json';
}

function lc_admin_store() {
    $file = lc_admin_store_file();
    if (is_file($file)) {
        $raw = @file_get_contents($file);
        $data = json_decode((string)$raw, true);
        if (is_array($data) && isset($data['username'], $data['passwordHash'], $data['tokenSecret'])) {
            if (!isset($data['mustChangePassword'])) $data['mustChangePassword'] = false;
            return $data;
        }
    }

    $storage = lc_storage_path();
    if (!is_dir($storage)) @mkdir($storage, 0755, true);

    $fresh = [
        'username' => 'admin',
        'passwordHash' => lc_hash_password(lc_admin_default_password()),
        'tokenSecret' => bin2hex(random_bytes(32)),
        'mustChangePassword' => true,
        'createdAt' => lc_now_ms(),
        'updatedAt' => lc_now_ms(),
    ];

    $fp = @fopen($file, 'x');
    if ($fp !== false) {
        fwrite($fp, json_encode($fresh, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRETTY_PRINT));
        fflush($fp);
        fclose($fp);
        @chmod($file, 0600);
        return $fresh;
    }

    // 并发初始化时读取另一个请求已创建的配置
    $raw = @file_get_contents($file);
    $data = json_decode((string)$raw, true);
    if (is_array($data) && isset($data['username'], $data['passwordHash'], $data['tokenSecret'])) {
        return $data;
    }
    return $fresh;
}

function lc_save_admin_store($store) {
    $store['updatedAt'] = lc_now_ms();
    $ok = lc_write_json_atomic(lc_admin_store_file(), $store, true);
    @chmod(lc_admin_store_file(), 0600);
    return $ok;
}

}