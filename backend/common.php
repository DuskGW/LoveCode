<?php
if (!defined('LOVECODE_COMMON')) {
define('LOVECODE_COMMON', true);
$lcTimezone = getenv('LOVECODE_TIMEZONE');
date_default_timezone_set(is_string($lcTimezone) && $lcTimezone !== '' ? $lcTimezone : 'Asia/Shanghai');

function lc_now_ms() {
    return (int)round(microtime(true) * 1000);
}

if (!headers_sent()) {
    header('X-Content-Type-Options: nosniff');
    header('Referrer-Policy: strict-origin-when-cross-origin');
    header('X-Frame-Options: SAMEORIGIN');
    header('Permissions-Policy: geolocation=(), microphone=(), camera=()');
    header("Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://*.126.net https://*.kuwo.cn; media-src 'self' blob: https://*.126.net https://*.kuwo.cn; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'self'; form-action 'self'");
}

/**
 * 把旧版 Web 根目录内的运行数据迁移到独立数据目录。
 * 迁移后旧文件会从 backend/storage 与 backend/logs 中移除，避免继续被静态服务器读取。
 */
function lc_migrate_legacy_data($legacyStorage, $legacyLogs, $newStorage, $newLogs) {
    if (is_dir($legacyStorage)) {
        $jsonFiles = glob($legacyStorage . '*.json');
        if ($jsonFiles) {
            foreach ($jsonFiles as $src) {
                if (!is_file($src)) continue;
                $dest = $newStorage . basename($src);
                if (!file_exists($dest)) {
                    if (!@rename($src, $dest)) {
                        if (@copy($src, $dest)) {
                            @chmod($dest, 0600);
                            @unlink($src);
                        }
                    } else {
                        @chmod($dest, 0600);
                    }
                } else {
                    // 新目录已有同名文件时，删除旧目录副本
                    @unlink($src);
                }
            }
        }
        $ephemeral = array_merge(
            glob($legacyStorage . 'rate_limit_*.txt') ?: [],
            glob($legacyStorage . '*.tmp') ?: [],
            glob($legacyStorage . '_*') ?: []
        );
        foreach ($ephemeral as $src) {
            if (is_file($src)) @unlink($src);
        }
    }

    if (is_dir($legacyLogs)) {
        $logFiles = array_merge(glob($legacyLogs . '*.log') ?: [], glob($legacyLogs . '*.txt') ?: []);
        foreach ($logFiles as $src) {
            if (!is_file($src)) continue;
            $dest = $newLogs . basename($src);
            if (!file_exists($dest)) {
                if (@rename($src, $dest)) {
                    @chmod($dest, 0600);
                } elseif (@copy($src, $dest)) {
                    @chmod($dest, 0600);
                    @unlink($src);
                }
            } else {
                @unlink($src);
            }
        }
    }
}

/**
 * 运行数据目录解析（按优先级）：
 * 1. 环境变量 LOVECODE_DATA_DIR（推荐生产环境显式指定，例如 /var/lib/lovecode）
 * 2. 站点根目录的上一级：../lovecode-data/（位于 Web 根目录之外）
 * 3. 兼容旧部署：backend/storage/ 与 backend/logs/（需要 Nginx/Apache 拒绝访问）
 */
function lc_paths() {
    static $paths = null;
    if (is_array($paths)) return $paths;

    $external = false;
    $base = '';

    $env = getenv('LOVECODE_DATA_DIR');
    if (is_string($env) && trim($env) !== '') {
        $base = rtrim(str_replace('\\', '/', trim($env)), '/');
        if ($base === '') $base = '/';
        if (!is_dir($base)) @mkdir($base, 0750, true);
        if (!is_dir($base) || !is_writable($base)) {
            error_log('LoveCode: LOVECODE_DATA_DIR is not writable: ' . $base);
            if (!headers_sent()) {
                http_response_code(500);
                header('Content-Type: application/json; charset=utf-8');
            }
            echo json_encode(['success' => false, 'message' => '数据目录不可写，请检查服务器配置'], JSON_UNESCAPED_UNICODE);
            exit;
        }
        $external = true;
    } else {
        $candidate = rtrim(str_replace('\\', '/', dirname(__DIR__, 2)), '/') . '/lovecode-data';
        if (!is_dir($candidate)) @mkdir($candidate, 0750, true);
        if (is_dir($candidate) && is_writable($candidate)) {
            $base = $candidate;
            $external = true;
        }
    }

    if ($external) {
        $storage = $base . '/storage/';
        $logs = $base . '/logs/';
        if (!is_dir($storage)) @mkdir($storage, 0700, true);
        if (!is_dir($logs)) @mkdir($logs, 0700, true);
        $marker = $base . '/.migrated';
        if (!is_file($marker)) {
            lc_migrate_legacy_data(__DIR__ . '/storage/', __DIR__ . '/logs/', $storage, $logs);
            @file_put_contents($marker, gmdate('c'));
            @chmod($marker, 0600);
        }
        $paths = [
            'storage' => $storage,
            'logs' => $logs,
            'base' => $base . '/',
            'external' => true,
        ];
    } else {
        $storage = __DIR__ . '/storage/';
        $logs = __DIR__ . '/logs/';
        if (!is_dir($storage)) @mkdir($storage, 0750, true);
        if (!is_dir($logs)) @mkdir($logs, 0750, true);
        $paths = [
            'storage' => $storage,
            'logs' => $logs,
            'base' => __DIR__ . '/',
            'external' => false,
        ];
    }

    return $paths;
}

function lc_storage_path() {
    $paths = lc_paths();
    return $paths['storage'];
}

function lc_logs_path() {
    $paths = lc_paths();
    return $paths['logs'];
}

function lc_data_base_path() {
    $paths = lc_paths();
    return $paths['base'];
}

function lc_is_external_data() {
    $paths = lc_paths();
    return $paths['external'];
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
        @mkdir($dir, 0700, true);
    }
    $flags = JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES;
    if ($pretty) $flags |= JSON_PRETTY_PRINT;
    $json = json_encode($data, $flags);
    if ($json === false) return false;
    $tmp = $file . '.' . bin2hex(random_bytes(4)) . '.tmp';
    if (@file_put_contents($tmp, $json, LOCK_EX) === false) return false;
    @chmod($tmp, 0600);
    if (!@rename($tmp, $file)) {
        @unlink($tmp);
        return false;
    }
    @chmod($file, 0600);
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

function lc_generate_admin_password($length = 18) {
    $alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%*-_';
    $max = strlen($alphabet) - 1;
    $out = '';
    while (strlen($out) < $length) {
        $out .= $alphabet[random_int(0, $max)];
    }
    return $out;
}

function lc_admin_initial_password_file() {
    return lc_storage_path() . '_admin-initial-password.txt';
}

function lc_admin_store_file() {
    return lc_storage_path() . 'admin.json';
}

function lc_admin_store() {
    $file = lc_admin_store_file();
    if (is_file($file)) {
        @chmod($file, 0600);
        $raw = @file_get_contents($file);
        $data = json_decode((string)$raw, true);
        if (is_array($data) && isset($data['username'], $data['passwordHash'], $data['tokenSecret'])) {
            if (!isset($data['mustChangePassword'])) $data['mustChangePassword'] = false;
            return $data;
        }
    }

    $storage = lc_storage_path();
    if (!is_dir($storage)) @mkdir($storage, 0700, true);

    $envPassword = getenv('LOVECODE_ADMIN_PASSWORD');
    $hasEnvPassword = is_string($envPassword) && strlen($envPassword) >= 8;
    $initialPassword = $hasEnvPassword ? $envPassword : lc_generate_admin_password(18);

    $fresh = [
        'username' => 'admin',
        'passwordHash' => lc_hash_password($initialPassword),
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
        if (!$hasEnvPassword) {
            $note = "LoveCode 管理后台初始账号: admin\n初始密码: {$initialPassword}\n首次登录后请立即修改密码，修改成功后本文件会自动删除。\n";
            @file_put_contents(lc_admin_initial_password_file(), $note, LOCK_EX);
            @chmod(lc_admin_initial_password_file(), 0600);
        }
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