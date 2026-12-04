# LoveCode - 动态祝福网页

一款精美的动态祝福网页生成工具，可以创建带有漂浮文字动画的个性化祝福页面。

## 功能特点

- **图片轮播背景** - 支持上传 1-5 张图片作为背景轮播
- **多彩颜色主题** - 提供多种预设颜色可选
- **多种动画效果** - 飘升、飘落、波浪、螺旋四种动画
- **自定义密度和速度** - 可调整飘字的密度和速度
- **丰富的祝福语库** - 预置 200+ 条温馨祝福语
- **一键分享** - 生成分享链接，好友即可查看
- **响应式设计** - 完美支持移动端和桌面端
- **背景音乐** - 本地 MP3，无需外链

## 快速开始

### 本地运行

```bash
git clone https://github.com/DuskGW/LoveCode.git
cd LoveCode
```

用 VS Code 的 Live Server 或任意静态服务器打开 `index.html` 即可看到界面。
**分享功能需要 PHP 环境**，纯静态运行只能预览，无法保存/加载分享数据。

### 本地完整测试（含分享）

```bash
php -S localhost:8000
```

然后访问 `http://localhost:8000`。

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
audio/
images/
backend/
LICENSE
README.md
```

**不要上传到服务器：**

| 文件 | 原因 |
|---|---|
| `作品介绍.docx` | 比赛/课程材料，含个人信息，无需对外公开 |
| `backend/storage/*.json` | 运行时生成的分享数据 |
| `backend/storage/rate_limit_*.txt` | 运行时生成的限流记录 |
| `backend/logs/` | 运行时生成的错误日志 |

> 使用 git 部署时，`.gitignore` 已自动排除上述运行时文件。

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

分享链接使用 `window.location.origin` 自动生成，**无需手动修改域名**。
部署到任何域名都会正确生成当前站点的链接。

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
A: 浏览器要求用户交互后才能播放音频，点击页面右下角音乐按钮即可。

## 上传 GitHub

仓库已经初始化好，直接推送即可：

```bash
cd LoveCode
git remote add origin https://github.com/DuskGW/LoveCode.git
git branch -M main
git push -u origin main
```

后续更新：

```bash
git add .
git commit -m "描述你的改动"
git push
```

`.gitignore` 会自动排除运行时数据、日志、临时文件和 IDE 配置。

## 项目结构

```
LoveCode/
├── index.html              # 主页面
├── .gitignore              # git 忽略规则
├── .gitattributes          # 换行符统一规则
├── LICENSE                 # MIT 协议
├── README.md               # 本文档
├── 作品介绍.docx           # 比赛/课程材料（不要上传服务器）
├── css/
│   ├── style.css           # 自定义样式
│   └── font-awesome.min.css
├── fonts/                  # FontAwesome 字体（5 个格式）
├── audio/
│   └── background.mp3      # 背景音乐
├── images/
│   └── robot.gif           # 机器人头像
├── js/
│   ├── main.js             # 主流程与聊天交互
│   ├── config.js           # 颜色/动画/后端配置
│   ├── state.js            # 状态管理
│   ├── animation.js        # 飘字与轮播动画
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
    ├── storage/            # 运行时数据（git 只保留 .gitkeep）
    │   └── .gitkeep
    └── logs/               # 运行时日志（自动创建）
```

## 技术栈

- **前端框架**: Tailwind CSS（已本地化至 `js/vendor/tailwind.js`）
- **图标 / HTTP**: FontAwesome、Axios（均已本地化，无 CDN 依赖）
- **动画**: CSS Keyframes + JavaScript（飘升 / 飘落 / 波浪 / 螺旋）
- **后端**: PHP + JSON 文件存储
- **图片处理**: Canvas API

所有前端依赖均已随项目提供，**完全离线可用**。

## 配置说明

### 颜色配置

在 `js/config.js` 中修改颜色主题：

```javascript
export const COLORS = [
  { name: '樱花粉', value: 'pastel-pink', color: '#FFB7C5' },
  // 添加更多颜色...
];
```

> 修改 `color` 时，需同步修改 `css/style.css` 中对应的 `.pastel-pink` 等背景色，保持一致。

### 动画配置

```javascript
export const ANIMATIONS = [
  { name: '飘升', value: 'float', class: 'float-animation' },
  { name: '飘落', value: 'fall', class: 'float-fall' },
  { name: '波浪', value: 'wave', class: 'float-wave' },
  { name: '螺旋', value: 'spiral', class: 'float-spiral' }
];
```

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
| `/backend/save.php` | POST | 保存配置，返回分享 ID |
| `/backend/load.php?id={shareId}` | GET | 加载配置 |
| `/backend/stats.php` | POST | 更新浏览量 |

## 安全说明

- 用户输入在渲染前经过 HTML 转义，避免 XSS 注入
- 后端限流只信任 `REMOTE_ADDR`，不接受伪造的 IP 头
- CORS 限制为同源白名单，不开放 `*`
- 浏览量统计使用文件锁，避免并发丢数

## 浏览器兼容性

- Chrome 80+
- Firefox 75+
- Safari 13+
- Edge 80+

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
