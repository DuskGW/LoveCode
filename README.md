# LoveCode - 动态祝福网页

用来做动态祝福页的小工具：挑几张照片、写几句想说的话，就能生成一个会飘字的祝福页面，再分享给朋友。

## 功能特点

- **图片轮播背景** - 上传 1-5 张图片当背景，自动轮播；也可以跳过，用默认渐变背景
- **气泡样式** - 经典气泡 / 信笺磨砂 / 水光果冻 / 玻璃星河 / 手账纸签 5 种飘字气泡，颜色自动从色板里随机
- **圣诞限定与元旦限定** - 首页「给朋友」下面并排两个限定入口。圣诞限定是墨绿暖金配色和圣诞模板，播放页飘雪，文字最后聚成一棵圣诞树，点树会散成旋转星河；元旦限定是红金配色和元旦模板，文字聚成发光的「2027」，点数字或按钮散成烟花星河再重新聚起来。限定主题只在对应入口启用，普通流程保持原样
- **首页公告与维护模式** - 后台可设置浏览器标题、首页公告、两个限定入口的显隐、默认有效期和维护模式；维护时前台显示提示，已生成的分享仍能打开
- **后台管理** - 访问 `/admin/` 可以看可视化数据概览：趋势折线图、主题分布环形图、指标卡和快捷筛选，点图表或卡片能直接跳到对应的分享列表；支持搜索、筛选、查看、编辑、暂停、恢复、延长、批量操作和删除用户分享，还能改站点设置、清理过期分享与临时文件、导出 JSON/CSV 备份、查看操作日志和修改密码
- **四种字体风格** - 清新圆体 / 优雅宋体 / 现代黑体 / 手写楷体
- **两种动画效果** - 飘升、飘落
- **自定义密度和速度** - 可以调飘字的数量和快慢
- **播放控制条** - 左下角悬浮按钮，点开从左侧弹出暂停/继续、全屏、音乐开关、分享、退出，按钮下方带文字说明
- **丰富的祝福语库** - 内置 200 多条祝福语
- **配置摘要** - 创建完会列出这次选的所有设置
- **一键分享** - 生成链接，朋友点开就能看
- **响应式设计** - 手机上也能正常用
- **网易云音乐** - 选完照片后可以搜索歌曲、试听并截取片段，也可以点「不用音乐」跳过；优先直连网易云官方接口，免费歌曲直接播放，会员歌曲自动换源（酷我音源），再失败时走开源的 GD Studio Music API

## 快速开始

### 本地运行

```bash
git clone https://github.com/DuskGW/LoveCode.git
cd LoveCode
```

直接用浏览器打开 `index.html` 只能看界面。保存和读取分享内容需要 PHP，下面两种方式任选一种。

### 本地完整测试（含分享）

```bash
php -S localhost:8000
```

然后访问 `http://localhost:8000`。

### 没有 PHP 的本地预览（Node 18+）

项目里带了一个零依赖的 Node 服务器，接口和 `backend/*.php` 一样，数据也写在 `backend/storage/`：

```bash
node dev-server.mjs          # 默认 http://127.0.0.1:8000
set PORT=8080 && node dev-server.mjs   # Windows 换端口
```

## 部署到服务器

### 环境要求

- PHP 7.4+（后端 API 需要）
- Web 服务器（Apache / Nginx 均可）
- HTTPS（推荐）

### 1. 上传文件清单

**需要上传到网站根目录的文件/目录：**

```
index.html
css/
js/
fonts/
images/
backend/
admin/
LICENSE
README.md
```

### 2. 设置目录权限

后端会在 `backend/storage/` 写入分享 JSON、后台账号与站点设置，在 `backend/logs/` 写错误日志，
所以 **`backend/` 及其子目录必须对 Web 服务用户可写**：

```bash
# Debian / Ubuntu（PHP-FPM 用户为 www-data）
cd /var/www/html
chown -R www-data:www-data backend/
chmod -R 755 backend/

# CentOS / RHEL（PHP-FPM 用户为 apache）
chown -R apache:apache backend/
chmod -R 755 backend/
```

打包时不用带 `backend/storage/` 下面的运行时文件，首次访问会自动生成。

如果服务器用 root 之外的账户上传文件，请按实际用户调整 `chown`。

### 3. Web 服务器配置

**Nginx：**

```nginx
server {
    listen 80;
    server_name yourdomain.com;
    root /var/www/html;
    index index.html index.php;

    location / {
        try_files $uri $uri/ =404;
    }

    location ~ \.php$ {
        fastcgi_pass unix:/var/run/php/php7.4-fpm.sock;
        fastcgi_param SCRIPT_FILENAME $document_root$fastcgi_script_name;
        include fastcgi_params;
    }

    # 禁止直接访问运行时数据
    location ~ ^/backend/(storage|logs)/ {
        deny all;
    }
}
```

**Apache：**

将项目上传到网站根目录即可。建议在项目根目录的 `.htaccess` 中加入：

```apache
<IfModule mod_rewrite.c>
    RewriteEngine On
    RewriteCond %{HTTPS} off
    RewriteRule ^(.*)$ https://%{HTTP_HOST}%{REQUEST_URI} [L,R=301]
</IfModule>

# 禁止直接访问运行时数据
RedirectMatch 403 ^/backend/(storage|logs)/
```

### 4. 分享链接

分享链接的域名取自 `window.location.origin`，部署到哪个域名就生成哪个域名的链接，不用手动改。

### 5. 后台管理

部署后访问 `https://你的域名/admin/`。

- 默认账号 `admin`，默认密码 `LoveCode@2027`
- 首次登录会提示修改初始密码，改完提示自动消失
- 密码用 PBKDF2-SHA256 加盐存储，登录后下发 HttpOnly 的签名 Cookie，有效期 7 天
- 后台文件都在 `admin/`，接口是 `backend/admin.php`；无需额外配置伪静态

后台能做这些事：

- **概览**：数字指标卡、近 7/14/30 天新增分享折线图（悬停查看当天数据，点圆点按创建日期筛选分享）、主题分布环形图（悬停联动中心数字，点色块或图例按主题筛选）、快捷指标卡（今日新增 / 3 天内到期 / 带音乐 / 带图片）、最近生成、浏览排行、最近操作
- **分享管理**：按 ID、称呼、祝福语、音乐搜索，按主题、状态、创建日期和快捷标签筛选，筛选条件显示为可单独移除的标签；查看详情、改称呼/主题/祝福语/到期时间、暂停或恢复访问、延长 7 天或 30 天、批量暂停/恢复/延长/删除、删除单条
- **站点设置**：浏览器标题、默认有效期（1-30 天）、首页公告、圣诞限定入口开关、元旦限定入口开关、维护模式和提示文案、修改后台密码
- **数据维护**：存储占用分布条、分享文件/限流记录/临时文件/日志/磁盘统计，清理过期分享、运行时临时文件、日志；下载 JSON / CSV 备份
- **操作日志**：最近 200 条后台操作记录，登录、改分享、改设置都会记下来

后台数据存在 `backend/storage/`：`admin.json`（管理员和登录密钥）、`site-settings.json`（站点设置）、`admin-activity.json`（操作日志）。想重置成默认账号密码，删掉 `backend/storage/admin.json` 再打开后台即可。

### 6. Docker 部署（可选）

```dockerfile
FROM php:7.4-apache
COPY . /var/www/html/
RUN chown -R www-data:www-data /var/www/html/backend/ \
    && chmod -R 755 /var/www/html/backend/
EXPOSE 80
```

```bash
docker build -t lovecode .
docker run -d -p 8080:80 lovecode
```

### 常见问题

**Q: 分享功能无法使用？**
A: 检查 PHP 是否正常运行、`backend/` 目录是否可写、浏览器控制台是否有 403/500 错误。

**Q: 打开分享链接提示"配置不存在或已过期"？**
A: 分享数据默认 7 天过期（后台「站点设置」里可以改），保存在 `backend/storage/`。确认该目录未被清理，且 Nginx/Apache 没有拦截 JSON 文件；如果被站长暂停了，页面会提示已被暂停访问。

**Q: 图片无法上传？**
A: 检查 `php.ini` 的 `post_max_size` 和 `upload_max_filesize`，建议设为 `8M` 以上。

**Q: 背景音乐无法播放？**
A: 音乐地址由服务器通过 `backend/music.php` 解析，先确认服务器能访问外网（`music.163.com`、`search.kuwo.cn`、`bd-api.kuwo.cn`，最后会再尝试 `music-api.gdstudio.xyz`）、PHP 开启了 cURL 或 `allow_url_fopen`；浏览器要求用户交互后才能播放音频，点击播放页的音乐按钮即可。选音乐时点「不用音乐，继续下一步」就会跳过音频，播放页也会隐藏音乐按钮。

## 本地开发

```bash
git clone https://github.com/DuskGW/LoveCode.git
cd LoveCode
```

`.gitignore` 已排除运行时数据、日志、临时文件和 IDE 配置，日常开发直接 `git add . && git commit && git push` 即可。

## 项目结构

```
LoveCode/
├── index.html              # 主页面
├── dev-server.mjs          # 没有 PHP 时用的本地 Node 服务器
├── .gitignore              # git 忽略规则
├── .gitattributes          # 换行符统一规则
├── LICENSE                 # MIT 协议
├── README.md               # 本文档
├── css/
│   ├── style.css           # 自定义样式
│   └── font-awesome.min.css
├── admin/
│   ├── index.html          # 后台页面
│   ├── admin.css           # 后台样式
│   └── admin.js            # 后台逻辑
├── fonts/                  # FontAwesome 字体（5 个格式）
├── images/
│   └── robot.gif           # 机器人头像
├── js/
│   ├── main.js             # 主流程与聊天交互
│   ├── config.js           # 颜色/动画/后端配置
│   ├── state.js            # 状态管理
│   ├── animation.js        # 飘字与轮播动画
│   ├── snow.js             # 圣诞限定飘雪
│   ├── text-tree.js        # 文字圣诞树（聚树 / 散成星河）
│   ├── newyear.js          # 元旦限定文字 2027 与烟花
│   ├── api.js              # 后端请求
│   ├── templates.js        # 祝福语模板
│   ├── ui.js               # UI 组件
│   ├── utils.js            # 工具函数
│   └── vendor/             # 本地化的第三方库
│       ├── tailwind.js
│       └── axios.min.js
└── backend/
    ├── common.php          # 公共函数：站点设置、密码、限流、分享状态
    ├── save.php            # 保存配置（只允许首次创建）
    ├── load.php            # 加载配置（检查过期与暂停）
    ├── stats.php           # 浏览量统计
    ├── music.php           # 网易云音乐解析代理（搜索 / 播放地址 / 封面）
    ├── settings.php        # 前台读取公开站点设置
    ├── admin.php           # 后台接口（登录、分享管理、设置、清理、导出）
    ├── storage/            # 运行时数据（git 里只留 .gitkeep 和 .htaccess）
    │   ├── .gitkeep
    │   └── .htaccess
    └── logs/               # 运行时日志（自动创建）
        └── .htaccess       # 禁止直接访问日志
```

## 技术栈

- **前端框架**: Tailwind CSS（已本地化至 `js/vendor/tailwind.js`）
- **图标 / HTTP**: FontAwesome、Axios（均已本地化，无 CDN 依赖）
- **动画**: CSS Keyframes + JavaScript（飘升 / 飘落）
- **后端**: PHP + JSON 文件存储
- **音乐解析**: 网易云官方接口 + 酷我音源换源 + GD Studio Music API（由 `backend/music.php` 代理转发）
- **图片处理**: Canvas API

前端依赖都放在项目里，断网也能打开页面。

## 配置说明

### 颜色与气泡配置

在 `js/config.js` 中修改随机色板：

```javascript
export const COLORS = [
  { name: '樱花粉', value: 'pastel-pink', color: '#FFB7C5' },
  // 添加更多颜色...
];
```

> 生成页面时颜色不再手动选择，每次飘字都会从 `getBubblePalette(theme)` 里随机取色，文字和装饰色由 `getBubbleColorVars()` 按底色亮度自动配好。
> 5 种元旦限定色定义在 `NEWYEAR_COLORS`，只在元旦限定流程中进入随机色板；4 种圣诞限定色保留在 `CHRISTMAS_COLORS`，供旧分享链接使用。

气泡样式定义在 `BUBBLE_STYLES`：

```javascript
export const BUBBLE_STYLES = [
  { name: '经典气泡', value: 'classic', desc: '纯色圆润胶囊，轻快直接' },
  { name: '信笺磨砂', value: 'letter', desc: '暖白磨砂纸笺，信纸细线' },
  { name: '水光果冻', value: 'jelly', desc: '透亮渐变高光，水润立体' },
  { name: '玻璃星河', value: 'starlit', desc: '暗色磨砂玻璃，微光星芒' },
  { name: '手账纸签', value: 'memo', desc: '便签纸配和纸胶带，手账感' }
];
```

> 样式对应的外观在 `css/style.css` 的 `.bubble-classic` / `.bubble-letter` / `.bubble-jelly` / `.bubble-starlit` / `.bubble-memo` 中。新增样式时同步加上 `js/api.js` 和 `backend/save.php` 的白名单。
> 旧分享链接里没有 `bubbleStyle` 时按 `classic` 显示。

### 动画配置

```javascript
export const ANIMATIONS = [
  { name: '飘升', value: 'float', class: 'float-animation' },
  { name: '飘落', value: 'fall', class: 'float-fall' }
];
```

### 字体配置

在 `js/config.js` 的 `FONT_STYLES` 中增删字体风格，新增字体同时在 `css/style.css` 添加对应的 `.font-xxx` 字体族定义。

### 后端配置

```javascript
export const BACKEND_CONFIG = {
  API_BASE: '/backend',      // API 路径，同域部署无需修改
  MAX_RETRY: 3,              // 最大重试次数
  TIMEOUT: 15000,            // 请求超时（毫秒）
  COMPRESS_IMAGES: true      // 是否压缩图片
};
```

## 自定义祝福语

在 `js/main.js` 的 `showTextsInput()` 函数中修改默认祝福语；完整模板库在 `js/templates.js`。

## API 接口

| 接口 | 方法 | 说明 |
|---|---|---|
| `/backend/save.php` | POST | 首次保存配置，返回分享 ID；ID 已存在时返回 `409`，禁止覆盖；维护模式下返回 `503` |
| `/backend/load.php?id={shareId}` | GET | 加载配置；已暂停返回 `403`，已过期返回 `410` |
| `/backend/stats.php` | POST | 更新浏览量（每 IP 60 次/分钟） |
| `/backend/settings.php` | GET | 读取公开站点设置（标题、公告、入口开关、维护状态） |
| `/backend/admin.php` | POST / GET | 后台接口；写操作需带 `X-Admin-Request: 1` 请求头和登录 Cookie，导出用 GET |

## 安全说明

- 用户输入渲染前都会做 HTML 转义，防止 XSS
- 后端限流只看 `REMOTE_ADDR`，不信任请求头里的 IP
- 保存接口每 IP 每分钟 10 次，统计接口每分钟 60 次，后台登录每 IP 5 分钟 6 次；计数用 `flock` 加锁，并发请求不会漏计，超过 1 小时的计数文件会在保存或清理时自动删除
- 分享 ID 只能首次创建（`fopen('x')` 原子写入），已存在的 ID 再提交会返回 `409`，别人拿到链接也改不了内容
- 分享链接是 `?id=xxxxxx` 这样的 6 位随机 ID，撞号时前端会自动换一个重试
- 后台登录密码用 PBKDF2-SHA256 加盐，登录令牌是 HMAC 签名的 HttpOnly Cookie；写操作校验 `X-Admin-Request` 请求头，跨站表单改不了后台数据
- 后台所有改动分享的操作都加了文件锁，改密码后会轮换签名密钥，旧登录自动失效
- `backend/storage` 和 `backend/logs` 里放了 `.htaccess` 禁止直接访问；Nginx 需要照上面的配置加 `deny all`
- CORS 只允许同源，没有开放 `*`
- 浏览量统计用了文件锁，并发时不会丢数

## 浏览器兼容性

- Chrome 99+
- Edge 99+
- Firefox 97+
- Safari 15.4+

样式已经不再用原生 CSS `@layer`，但页面还用到了 `inset`、flex `gap`、`100dvh` 这些较新的 CSS 特性，所以浏览器别太旧。

## 开源协议

本项目采用 [MIT 开源协议](LICENSE)。

## 致谢

- [Tailwind CSS](https://tailwindcss.com/) - 实用的 CSS 框架
- [Font Awesome](https://fontawesome.com/) - 图标库
- [Axios](https://axios-http.com/) - HTTP 请求库

## 联系方式

- GitHub: [DuskGW/LoveCode](https://github.com/DuskGW/LoveCode)
- 邮箱: duskgw@qq.com

## 贡献指南

欢迎提交 Issue 和 Pull Request！

1. Fork 本项目
2. 创建特性分支 (`git checkout -b feature/AmazingFeature`)
3. 提交更改 (`git commit -m 'Add some AmazingFeature'`)
4. 推送到分支 (`git push origin feature/AmazingFeature`)
5. 创建 Pull Request
