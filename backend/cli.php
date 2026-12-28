<?php
/**
 * LoveCode 后台管理 CLI（仅命令行可用）
 *
 * 用法：
 *   php backend/cli.php init           首次初始化后台并打印随机初始密码
 *   php backend/cli.php reset-password 重置后台密码并吊销所有旧登录
 *   php backend/cli.php rotate-secret  只轮换登录签名密钥，吊销所有旧登录
 *   php backend/cli.php info           查看数据目录与初始化状态
 */
if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}

require_once __DIR__ . '/common.php';

$command = isset($argv[1]) ? (string)$argv[1] : 'help';

function cliReadStore() {
    $file = lc_admin_store_file();
    if (!is_file($file)) return null;
    $raw = @file_get_contents($file);
    $data = json_decode((string)$raw, true);
    return (is_array($data) && isset($data['username'], $data['passwordHash'], $data['tokenSecret'])) ? $data : null;
}

function cliNewPassword() {
    $env = getenv('LOVECODE_ADMIN_PASSWORD');
    if (is_string($env) && strlen($env) >= 8) return $env;
    return lc_generate_admin_password(18);
}

function cliPrintPassword($password) {
    echo "后台账号: admin\n";
    echo "后台密码: {$password}\n";
    echo "请登录后立即到「站点设置」修改密码；此密码只显示这一次。\n";
}

if ($command === 'help') {
    echo "LoveCode 后台管理 CLI\n\n";
    echo "  php backend/cli.php init            初始化后台并生成随机初始密码\n";
    echo "  php backend/cli.php reset-password  重置后台密码（同时轮换登录密钥）\n";
    echo "  php backend/cli.php rotate-secret   轮换登录密钥，吊销所有登录态\n";
    echo "  php backend/cli.php info            查看数据目录与初始化状态\n";
    exit(0);
}

if ($command === 'info') {
    echo '数据目录: ' . lc_data_base_path() . "\n";
    echo '存储目录: ' . lc_storage_path() . "\n";
    echo '日志目录: ' . lc_logs_path() . "\n";
    echo '位于 Web 根目录之外: ' . (lc_is_external_data() ? '是' : '否（请在 Nginx/Apache 禁止访问 storage 与 logs）') . "\n";
    $store = cliReadStore();
    echo '后台初始化状态: ' . ($store ? '已初始化（' . $store['username'] . '）' : '未初始化') . "\n";
    $initFile = lc_admin_initial_password_file();
    echo '初始密码文件: ' . (is_file($initFile) ? '存在（' . $initFile . '）' : '不存在') . "\n";
    exit(0);
}

if ($command === 'init') {
    if (cliReadStore() !== null) {
        echo "后台已经初始化，如需重置密码请执行：php backend/cli.php reset-password\n";
        exit(0);
    }
    $password = cliNewPassword();
    $store = [
        'username' => 'admin',
        'passwordHash' => lc_hash_password($password),
        'tokenSecret' => bin2hex(random_bytes(32)),
        'mustChangePassword' => true,
        'createdAt' => lc_now_ms(),
        'updatedAt' => lc_now_ms(),
    ];
    if (!lc_save_admin_store($store)) {
        fwrite(STDERR, "保存失败，请检查数据目录权限：" . lc_storage_path() . "\n");
        exit(1);
    }
    @unlink(lc_admin_initial_password_file());
    cliPrintPassword($password);
    exit(0);
}

if ($command === 'reset-password' || $command === 'rotate-secret') {
    $store = cliReadStore();
    if ($store === null) {
        $store = [
            'username' => 'admin',
            'passwordHash' => '',
            'tokenSecret' => '',
            'mustChangePassword' => true,
            'createdAt' => lc_now_ms(),
            'updatedAt' => lc_now_ms(),
        ];
    }
    $store['tokenSecret'] = bin2hex(random_bytes(32));
    if ($command === 'reset-password') {
        $password = cliNewPassword();
        $store['passwordHash'] = lc_hash_password($password);
        $store['mustChangePassword'] = true;
    }
    if (!lc_save_admin_store($store)) {
        fwrite(STDERR, "保存失败，请检查数据目录权限：" . lc_storage_path() . "\n");
        exit(1);
    }
    @unlink(lc_admin_initial_password_file());
    if ($command === 'reset-password') {
        cliPrintPassword($password);
    } else {
        echo "登录密钥已轮换，所有旧登录态已失效。\n";
    }
    exit(0);
}

fwrite(STDERR, "未知命令：{$command}\n运行 php backend/cli.php 查看帮助。\n");
exit(1);