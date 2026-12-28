# LoveCode - 动态祝福网页

用来做动态祝福页的小工具：挑几张照片、写几句想说的话，就能生成一个会飘字的祝福页面，再分享给朋友。

## 功能特点

- **图片轮播背景** - 上传 1-5 张图片当背景，自动轮播；也可以跳过，用默认渐变背景
- **气泡样式** - 经典气泡 / 信笺磨砂 / 水光果冻 / 玻璃星河 / 手账纸签 5 种飘字气泡，颜色自动从色板里随机
- **元旦限定** - 首页「给朋友」下面有「元旦限定」入口，点进去是红金配色的新年流程：元旦模板、焰火红/跨年金/夜空蓝/星河紫/暖灯白配色、播放页左上角倒计时角标。普通流程保持原样，生成出来的分享链接也会带元旦主题
- **文字 2027 与烟花** - 元旦播放页里，飘出的祝福文字会慢慢飞到数字的位置，聚成发光的「2027」；同时背景有烟花和金色光点。聚成后点数字或「散烟花」按钮会散成旋转的烟花星河，再点一下重新聚起来
- **圣诞限定（旧分享兼容）** - 以前生成的圣诞主题分享链接还能正常打开，播放页仍会显示飘雪和文字圣诞树；首页入口已经换成元旦限定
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
LICENSE
README.md
```

### 2. 设置目录权限

后端会在 `backend/storage/` 写入分享 JSON，在 `backend/logs/` 写错误日志，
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

### 5. Docker 部署（可选）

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
A: 分享数据默认 7 天过期，且保存在 `backend/storage/`。确认该目录未被清理，且 Nginx/Apache 没有拦截 JSON 文件。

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
    ├── save.php            # 保存配置
    ├── load.php            # 加载配置
    ├── stats.php           # 浏览量统计
    ├── music.php           # 网易云音乐解析代理（搜索 / 播放地址 / 封面）
    ├── storage/            # 运行时数据（git 里只留 .gitkeep 和 .htaccess）
    │   ├── .gitkeep
    │   └── .htaccess
    └── logs/               # 运行时日志（自动创建）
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
| `/backend/save.php` | POST | 首次保存配置，返回分享 ID；ID 已存在时返回 `409`，禁止覆盖 |
| `/backend/load.php?id={shareId}` | GET | 加载配置 |
| `/backend/stats.php` | POST | 更新浏览量（每 IP 60 次/分钟） |

## 安全说明

- 用户输入渲染前都会做 HTML 转义，防止 XSS
- 后端限流只看 `REMOTE_ADDR`，不信任请求头里的 IP
- 保存接口每 IP 每分钟 10 次，统计接口每分钟 60 次；计数用 `flock` 加锁，并发请求不会漏计，超过 1 小时的计数文件会自动清理
- 分享 ID 只能首次创建（`fopen('x')` 原子写入），已存在的 ID 再提交会返回 `409`，别人拿到链接也改不了内容
- 分享链接是 `?id=xxxxxx` 这样的 6 位随机 ID，撞号时前端会自动换一个重试
- `backend/storage` 里放了 `.htaccess` 禁止直接访问；Nginx 需要照上面的配置加 `deny all`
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
