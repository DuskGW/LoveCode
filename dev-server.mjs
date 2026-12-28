/**
 * LoveCode 本地开发服务器（零依赖，Node 18+）
 *
 * 本机没有 PHP 时用它来完整预览项目：
 *   node dev-server.mjs            # 默认 http://127.0.0.1:8000
 *   set PORT=8080 && node dev-server.mjs
 *
 * 静态文件直接读取项目目录，并实现了与 backend/*.php 等价的
 * save / load / stats 三个接口（数据默认写入站点根目录上一级的 lovecode-data/，
 * 也可通过环境变量 LOVECODE_DATA_DIR 指定）。
 */
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));

function migrateLegacyData(legacyStorage, legacyLogs, newStorage, newLogs) {
  if (fs.existsSync(legacyStorage)) {
    for (const name of fs.readdirSync(legacyStorage)) {
      const src = path.join(legacyStorage, name);
      if (!fs.statSync(src).isFile()) continue;
      if (/\.json$/i.test(name)) {
        const dest = path.join(newStorage, name);
        if (!fs.existsSync(dest)) {
          try { fs.renameSync(src, dest); } catch {
            try { fs.copyFileSync(src, dest); fs.unlinkSync(src); } catch {}
          }
          try { fs.chmodSync(dest, 0o600); } catch {}
        } else {
          try { fs.unlinkSync(src); } catch {}
        }
      } else if (/^(rate_limit_.*\.txt|.*\.tmp|_)/i.test(name)) {
        try { fs.unlinkSync(src); } catch {}
      }
    }
  }
  if (fs.existsSync(legacyLogs)) {
    for (const name of fs.readdirSync(legacyLogs)) {
      if (!/\.(log|txt)$/i.test(name)) continue;
      const src = path.join(legacyLogs, name);
      if (!fs.statSync(src).isFile()) continue;
      const dest = path.join(newLogs, name);
      if (!fs.existsSync(dest)) {
        try { fs.renameSync(src, dest); } catch {
          try { fs.copyFileSync(src, dest); fs.unlinkSync(src); } catch {}
        }
        try { fs.chmodSync(dest, 0o600); } catch {}
      } else {
        try { fs.unlinkSync(src); } catch {}
      }
    }
  }
}

function resolveDataPaths() {
  const envDir = (process.env.LOVECODE_DATA_DIR || '').trim();
  let base = '';
  if (envDir) {
    base = path.resolve(envDir);
    fs.mkdirSync(base, { recursive: true, mode: 0o750 });
    fs.accessSync(base, fs.constants.W_OK);
  } else {
    const candidate = path.resolve(ROOT, '..', 'lovecode-data');
    try {
      fs.mkdirSync(candidate, { recursive: true, mode: 0o750 });
      fs.accessSync(candidate, fs.constants.W_OK);
      base = candidate;
    } catch {
      base = '';
    }
  }
  if (base) {
    const storage = path.join(base, 'storage');
    const logs = path.join(base, 'logs');
    fs.mkdirSync(storage, { recursive: true, mode: 0o700 });
    fs.mkdirSync(logs, { recursive: true, mode: 0o700 });
    const marker = path.join(base, '.migrated');
    if (!fs.existsSync(marker)) {
      migrateLegacyData(path.join(ROOT, 'backend', 'storage'), path.join(ROOT, 'backend', 'logs'), storage, logs);
      try { fs.writeFileSync(marker, new Date().toISOString(), { mode: 0o600 }); } catch {}
    }
    return { base, storage, logs, external: true };
  }
  return {
    base: path.join(ROOT, 'backend'),
    storage: path.join(ROOT, 'backend', 'storage'),
    logs: path.join(ROOT, 'backend', 'logs'),
    external: false
  };
}

const DATA_PATHS = resolveDataPaths();
const STORAGE_DIR = DATA_PATHS.storage;
const LOGS_DIR = DATA_PATHS.logs;
const PORT = Number(process.env.PORT) || 8000;
const HOST = '127.0.0.1';
const MAX_BODY = 6 * 1024 * 1024;
const MAX_STORE = 5 * 1024 * 1024;
const MAX_IMAGE_BYTES = 1800000;
const EXPIRE_MS = 7 * 24 * 60 * 60 * 1000;
const ID_RE = /^[a-zA-Z0-9]{6,12}$/;
const ID_ALPHABET = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const VIEW_SEEN_WINDOW_MS = 6 * 60 * 60 * 1000;

// 与 backend/save.php、backend/stats.php 一致的限流规则（按 IP 分桶计数）
const RATE_LIMITS = {
  save: { max: 10, windowMs: 60 * 1000 },
  stats: { max: 60, windowMs: 60 * 1000 },
  musicSearch: { max: 30, windowMs: 60 * 1000 },
  musicUrl: { max: 90, windowMs: 60 * 1000 },
  musicCover: { max: 180, windowMs: 60 * 1000 }
};
const MUSIC_API_BASE = process.env.LOVECODE_MUSIC_API || 'https://music-api.gdstudio.xyz/api.php';
const NETEASE_API_BASE = 'https://music.163.com';
const NETEASE_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
  'Accept': 'application/json, text/plain, */*',
  'Referer': 'https://music.163.com/'
};
const MUSIC_UPSTREAM_TIMEOUT = 6000;
const KUWO_SEARCH_BASE = 'http://search.kuwo.cn/r.s';
const KUWO_BODIAN_BASE = 'http://bd-api.kuwo.cn';
const KUWO_APP_UA = 'Dart/2.19 (dart:io)';
const KUWO_QIMEI = '1e9970cbcdc20a031dee9f37100017e1840e';
const songCoverCache = new Map();
const songDetailCache = new Map();
const COVER_PLACEHOLDER = '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 100 100"><rect width="100" height="100" rx="14" fill="#EFE9E1"/><path d="M62 26v34a10 10 0 1 1-6-9V34l-20 5v27a10 10 0 1 1-6-9V32z" fill="#B8AEA1"/></svg>';
const rateBuckets = new Map();

function checkRateLimit(bucket, req) {
  const ip = req.socket.remoteAddress || 'unknown';
  const key = `${bucket}:${ip}`;
  const now = Date.now();
  const rule = RATE_LIMITS[bucket];
  let entry = rateBuckets.get(key);
  if (!entry || now - entry.time > rule.windowMs) {
    entry = { count: 1, time: now };
    rateBuckets.set(key, entry);
    return true;
  }
  if (entry.count >= rule.max) return false;
  entry.count += 1;
  return true;
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.mp3': 'audio/mpeg',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.eot': 'application/vnd.ms-fontobject',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8'
};

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'X-Frame-Options': 'SAMEORIGIN',
    'Permissions-Policy': 'geolocation=(), microphone=(), camera=()',
    'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://*.126.net https://*.kuwo.cn; media-src 'self' blob: https://*.126.net https://*.kuwo.cn; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'self'; form-action 'self'"
  });
  res.end(body);
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > limit) {
        reject(Object.assign(new Error('BODY_TOO_LARGE'), { code: 'BODY_TOO_LARGE' }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

const SITE_SETTINGS_FILE = path.join(STORAGE_DIR, 'site-settings.json');
const ADMIN_FILE = path.join(STORAGE_DIR, 'admin.json');
const ACTIVITY_FILE = path.join(STORAGE_DIR, 'admin-activity.json');
const ADMIN_COOKIE = 'lc_admin';
const INITIAL_ADMIN_PASSWORD_FILE = path.join(STORAGE_DIR, '_admin-initial-password.txt');
const DEFAULT_SITE_SETTINGS = {
  siteTitle: '世界第二,你第一咯!',
  announcement: '',
  showChristmas: true,
  showNewYear: true,
  defaultExpireDays: 7,
  maintenance: false,
  maintenanceMessage: '站点正在维护升级，稍后再来看看吧。'
};

function cutText(value, maxLength, fallback = '') {
  if (typeof value !== 'string' || value === '') return fallback;
  return Array.from(value).slice(0, maxLength).join('');
}

function trimText(value, maxLength, fallback = '') {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  if (!trimmed) return fallback;
  return cutText(trimmed, maxLength, fallback);
}

function getSiteSettings() {
  let raw = {};
  try {
    raw = JSON.parse(fs.readFileSync(SITE_SETTINGS_FILE, 'utf8'));
  } catch {}
  const data = raw && typeof raw === 'object' ? raw : {};
  let days = Number(data.defaultExpireDays);
  if (!Number.isFinite(days)) days = DEFAULT_SITE_SETTINGS.defaultExpireDays;
  return {
    siteTitle: trimText(data.siteTitle, 60, DEFAULT_SITE_SETTINGS.siteTitle),
    announcement: trimText(data.announcement, 240, ''),
    showChristmas: typeof data.showChristmas === 'boolean' ? data.showChristmas : true,
    showNewYear: typeof data.showNewYear === 'boolean' ? data.showNewYear : true,
    defaultExpireDays: Math.max(1, Math.min(30, Math.floor(days))),
    maintenance: data.maintenance === true,
    maintenanceMessage: trimText(data.maintenanceMessage, 200, DEFAULT_SITE_SETTINGS.maintenanceMessage)
  };
}

function publicSiteSettings() {
  return getSiteSettings();
}

function writeJsonAtomic(file, data, pretty = false) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, pretty ? 2 : 0), 'utf8');
  fs.renameSync(tmp, file);
  try { fs.chmodSync(file, 0o600); } catch {}
}

function hashPassword(password) {
  const iterations = 120000;
  const salt = crypto.randomBytes(16);
  const hash = crypto.pbkdf2Sync(password, salt, iterations, 32, 'sha256');
  return `pbkdf2_sha256$${iterations}$${salt.toString('hex')}$${hash.toString('hex')}`;
}

function verifyPassword(password, stored) {
  if (typeof stored !== 'string') return false;
  const parts = stored.split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2_sha256') return false;
  const iterations = Number(parts[1]);
  if (!Number.isFinite(iterations) || iterations < 1000 || iterations > 2000000) return false;
  let expected;
  try { expected = Buffer.from(parts[3], 'hex'); } catch { return false; }
  const calc = crypto.pbkdf2Sync(password, Buffer.from(parts[2], 'hex'), iterations, expected.length, 'sha256');
  return expected.length === calc.length && crypto.timingSafeEqual(expected, calc);
}

function generateAdminPassword(length = 18) {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%*-_';
  let out = '';
  while (out.length < length) out += alphabet[crypto.randomInt(0, alphabet.length)];
  return out;
}

function getAdminStore() {
  try {
    const data = JSON.parse(fs.readFileSync(ADMIN_FILE, 'utf8'));
    if (data && data.username && data.passwordHash && data.tokenSecret) {
      if (typeof data.mustChangePassword !== 'boolean') data.mustChangePassword = false;
      return data;
    }
  } catch {}
  fs.mkdirSync(STORAGE_DIR, { recursive: true, mode: 0o700 });
  const envPassword = process.env.LOVECODE_ADMIN_PASSWORD || '';
  const hasEnvPassword = envPassword.length >= 8;
  const initialPassword = hasEnvPassword ? envPassword : generateAdminPassword(18);
  const fresh = {
    username: 'admin',
    passwordHash: hashPassword(initialPassword),
    tokenSecret: crypto.randomBytes(32).toString('hex'),
    mustChangePassword: true,
    createdAt: Date.now(),
    updatedAt: Date.now()
  };
  try {
    fs.writeFileSync(ADMIN_FILE, JSON.stringify(fresh, null, 2), { encoding: 'utf8', flag: 'wx', mode: 0o600 });
    if (!hasEnvPassword) {
      fs.mkdirSync(LOGS_DIR, { recursive: true, mode: 0o700 });
      fs.writeFileSync(
        INITIAL_ADMIN_PASSWORD_FILE,
        `LoveCode 管理后台初始账号: admin\n初始密码: ${initialPassword}\n首次登录后请立即修改密码，修改成功后本文件会自动删除。\n`,
        { encoding: 'utf8', mode: 0o600 }
      );
    }
    return fresh;
  } catch (error) {
    if (error.code === 'EEXIST') {
      try { return JSON.parse(fs.readFileSync(ADMIN_FILE, 'utf8')); } catch {}
    }
    throw error;
  }
}

function saveAdminStore(store) {
  store.updatedAt = Date.now();
  writeJsonAtomic(ADMIN_FILE, store, true);
  try { fs.chmodSync(ADMIN_FILE, 0o600); } catch {}
}

function b64urlEncode(value) {
  return Buffer.from(value, 'utf8').toString('base64url');
}

function adminClientUaHash(req) {
  const ua = String(req.headers['user-agent'] || '');
  return crypto.createHash('sha256').update(ua).digest('hex').slice(0, 16);
}

function signAdminToken(store, req) {
  const exp = Math.floor(Date.now() / 1000) + 12 * 3600;
  const payload = b64urlEncode(JSON.stringify({
    u: store.username,
    ua: adminClientUaHash(req),
    exp,
    iat: Math.floor(Date.now() / 1000)
  }));
  const sig = crypto.createHmac('sha256', store.tokenSecret).update(payload).digest('hex');
  return `${payload}.${sig}`;
}

function parseCookies(req) {
  const out = {};
  const raw = req.headers.cookie || '';
  raw.split(';').forEach((part) => {
    const idx = part.indexOf('=');
    if (idx === -1) return;
    const key = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (key) out[key] = decodeURIComponent(value);
  });
  return out;
}

function isAdminAuthed(req, store) {
  const token = parseCookies(req)[ADMIN_COOKIE] || '';
  if (!token || !token.includes('.')) return false;
  const [payload, sig] = token.split('.');
  const expected = crypto.createHmac('sha256', store.tokenSecret).update(payload).digest('hex');
  if (sig.length !== expected.length) return false;
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return false;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!data || data.u !== store.username) return false;
    if (typeof data.ua !== 'string' || data.ua !== adminClientUaHash(req)) return false;
    if (Number(data.exp) < Math.floor(Date.now() / 1000)) return false;
    if (Number.isFinite(Number(data.iat)) && (Number(data.exp) - Number(data.iat)) > 12 * 3600 + 60) return false;
    return true;
  } catch {
    return false;
  }
}

function adminCookieHeader(store, req) {
  const token = signAdminToken(store, req);
  return `${ADMIN_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=43200`;
}

function adminClearCookieHeader() {
  return `${ADMIN_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
}

function adminClientIP(req) {
  const ip = req.socket && req.socket.remoteAddress ? req.socket.remoteAddress : 'unknown';
  return ip || 'unknown';
}

function adminLoginRateFile(req) {
  return path.join(STORAGE_DIR, `rate_limit_admin_${crypto.createHash('md5').update(adminClientIP(req)).digest('hex')}.txt`);
}

function adminLoginAllowed(req) {
  const file = adminLoginRateFile(req);
  const now = Math.floor(Date.now() / 1000);
  let data = null;
  try { data = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
  let allowed = true;
  if (!data || typeof data.count !== 'number' || typeof data.time !== 'number' || now - data.time > 300) {
    data = { count: 1, time: now };
  } else if (data.count >= 6) {
    allowed = false;
  } else {
    data.count += 1;
  }
  if (allowed) {
    try { fs.mkdirSync(STORAGE_DIR, { recursive: true }); fs.writeFileSync(file, JSON.stringify(data), 'utf8'); } catch {}
  }
  return allowed;
}

function logActivity(action, target = '', detail = '', req = null) {
  let list = [];
  try { list = JSON.parse(fs.readFileSync(ACTIVITY_FILE, 'utf8')); } catch {}
  if (!Array.isArray(list)) list = [];
  list.unshift({
    time: Date.now(),
    action: String(action),
    target: String(target),
    detail: cutText(String(detail || ''), 160, ''),
    ip: req ? adminClientIP(req) : 'unknown'
  });
  if (list.length > 200) list = list.slice(0, 200);
  try { writeJsonAtomic(ACTIVITY_FILE, list); } catch {}
}

function readActivity(limit = 12) {
  try {
    const list = JSON.parse(fs.readFileSync(ACTIVITY_FILE, 'utf8'));
    return Array.isArray(list) ? list.slice(0, limit) : [];
  } catch {
    return [];
  }
}

function normalizeTheme(theme) {
  return theme === 'christmas' || theme === 'newyear' ? theme : '';
}

function shareStatus(record, nowMs) {
  if (record && record.paused) return 'paused';
  const expire = record && Number.isFinite(Number(record.expire)) ? Number(record.expire) : 0;
  if (expire > 0 && nowMs > expire) return 'expired';
  return 'active';
}

function summarizeShare(id, record, size = 0) {
  const config = record && record.config && typeof record.config === 'object' ? record.config : {};
  const texts = Array.isArray(config.floatTexts) ? config.floatTexts.filter(t => typeof t === 'string' && t !== '') : [];
  const images = Array.isArray(config.images) ? config.images.filter(Boolean) : [];
  const music = config.music && typeof config.music === 'object' ? config.music : null;
  const friendName = cutText(typeof config.friendName === 'string' ? config.friendName : '亲爱的', 30, '亲爱的');
  const musicName = music && typeof music.name === 'string' ? music.name : '';
  const musicArtist = music && typeof music.artist === 'string' ? music.artist : '';
  const client = typeof record.client === 'string' ? record.client : '';
  return {
    id,
    friendName,
    theme: normalizeTheme(config.theme),
    status: shareStatus(record, Date.now()),
    paused: Boolean(record.paused),
    viewCount: Number.isFinite(Number(record.viewCount)) ? Number(record.viewCount) : 0,
    createTime: Number.isFinite(Number(record.createTime)) ? Number(record.createTime) : 0,
    expire: Number.isFinite(Number(record.expire)) ? Number(record.expire) : 0,
    textCount: texts.length,
    imageCount: images.length,
    hasMusic: Boolean(music),
    musicName,
    musicArtist,
    bubbleStyle: typeof config.bubbleStyle === 'string' ? config.bubbleStyle : 'classic',
    selectedFont: typeof config.selectedFont === 'string' ? config.selectedFont : 'round',
    selectedAnimation: typeof config.selectedAnimation === 'string' ? config.selectedAnimation : 'float',
    density: typeof config.density === 'string' ? config.density : 'medium',
    duration: Number.isFinite(Number(config.duration)) ? Number(config.duration) : 4,
    previewText: cutText(texts[0] || '', 36, ''),
    client,
    size: Number(size) || 0,
    _search: `${id} ${friendName} ${texts.join(' ')} ${musicName} ${musicArtist} ${client}`.toLowerCase(),
    _file: path.join(STORAGE_DIR, `${id}.json`)
  };
}

function stripInternal(item) {
  const { _search, _file, ...rest } = item;
  return rest;
}

function scanShares() {
  if (!fs.existsSync(STORAGE_DIR)) return [];
  const items = [];
  for (const name of fs.readdirSync(STORAGE_DIR)) {
    if (!/^[A-Za-z0-9]{6,12}\.json$/.test(name)) continue;
    const file = path.join(STORAGE_DIR, name);
    try {
      const stat = fs.statSync(file);
      if (!stat.isFile()) continue;
      const record = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (!record || typeof record !== 'object') continue;
      items.push(summarizeShare(name.slice(0, -5), record, stat.size));
    } catch {}
  }
  return items;
}

function mutateShare(id, mutator) {
  if (!ID_RE.test(id)) return { error: 'invalid' };
  const file = path.join(STORAGE_DIR, `${id}.json`);
  if (!fs.existsSync(file)) return { error: 'not_found' };
  let record;
  try { record = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return { error: 'corrupted' }; }
  if (!record || typeof record !== 'object') return { error: 'corrupted' };
  const next = mutator(record);
  if (!next || typeof next !== 'object') return { error: 'invalid_update' };
  fs.writeFileSync(file, JSON.stringify(next), 'utf8');
  return { ok: true, record: next };
}

function dirStats(dir) {
  let count = 0;
  let bytes = 0;
  try {
    for (const name of fs.readdirSync(dir)) {
      const file = path.join(dir, name);
      try {
        const stat = fs.statSync(file);
        if (stat.isFile()) { count++; bytes += stat.size; }
      } catch {}
    }
  } catch {}
  return { count, bytes };
}

function formatTime(ms) {
  const d = new Date(ms);
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

function csvCell(value) {
  const text = value === null || value === undefined ? '' : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

async function handlePublicSettings(req, res) {
  if (req.method !== 'GET') return sendJson(res, 405, { success: false, message: '不支持的请求方法' });
  return sendJson(res, 200, { success: true, data: publicSiteSettings() });
}

async function handleAdmin(req, res, url) {
  const store = getAdminStore();
  let input = {};
  if (req.method === 'POST') {
    if ((req.headers['x-admin-request'] || '') !== '1') {
      return sendJson(res, 403, { success: false, message: '请求校验失败，请刷新页面后重试' });
    }
    try {
      const raw = await readBody(req, 2 * 1024 * 1024);
      input = raw ? JSON.parse(raw) : {};
      if (!input || typeof input !== 'object') input = {};
    } catch {
      return sendJson(res, 400, { success: false, message: '无效的请求数据' });
    }
  }
  const action = url.searchParams.get('action') || (typeof input.action === 'string' ? input.action : '');

  if (action === 'login') {
    if (req.method !== 'POST') return sendJson(res, 405, { success: false, message: '仅支持 POST' });
    if (!adminLoginAllowed(req)) return sendJson(res, 429, { success: false, message: '尝试次数过多，请 5 分钟后再试' });
    const username = typeof input.username === 'string' ? input.username.trim() : '';
    const password = typeof input.password === 'string' ? input.password : '';
    const userOk = username === store.username;
    const passOk = verifyPassword(password, store.passwordHash);
    if (!userOk || !passOk) {
      logActivity('login_failed', username, '账号或密码错误', req);
      return sendJson(res, 401, { success: false, message: '账号或密码错误' });
    }
    try { fs.unlinkSync(adminLoginRateFile(req)); } catch {}
    logActivity('login', store.username, '登录后台', req);
    res.setHeader('Set-Cookie', adminCookieHeader(store, req));
    return sendJson(res, 200, { success: true, data: { username: store.username, mustChangePassword: Boolean(store.mustChangePassword) } });
  }

  if (action === 'logout') {
    logActivity('logout', store.username, '退出后台', req);
    res.setHeader('Set-Cookie', adminClearCookieHeader());
    return sendJson(res, 200, { success: true, message: '已退出登录' });
  }

  if (action === 'export') {
    if (!isAdminAuthed(req, store)) return sendJson(res, 401, { success: false, message: '请先登录' });
    const format = url.searchParams.get('format') === 'csv' ? 'csv' : 'json';
    const items = scanShares().sort((a, b) => b.createTime - a.createTime);
    logActivity('export', 'shares', `导出 ${format} 备份，共 ${items.length} 条`, req);
    const stamp = formatTime(Date.now()).replace(/[-: ]/g, '').slice(0, 13);
    if (format === 'json') {
      const records = [];
      for (const item of items) {
        try { records.push(JSON.parse(fs.readFileSync(item._file, 'utf8'))); } catch {}
      }
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="lovecode-shares-${stamp}.json"`,
        'Cache-Control': 'no-store'
      });
      return res.end(JSON.stringify(records, null, 2));
    }
    const header = ['ID', '称呼', '主题', '状态', '浏览量', '创建时间', '到期时间', '气泡样式', '字体', '动画', '密度', '速度', '祝福条数', '图片数', '音乐', '预览'];
    const rows = [header];
    for (const item of items) {
      const themeLabel = item.theme === 'christmas' ? '圣诞限定' : item.theme === 'newyear' ? '元旦限定' : '标准';
      const statusLabel = item.status === 'paused' ? '已暂停' : item.status === 'expired' ? '已过期' : '有效';
      rows.push([
        item.id, item.friendName, themeLabel, statusLabel, item.viewCount,
        item.createTime ? formatTime(item.createTime) : '',
        item.expire ? formatTime(item.expire) : '',
        item.bubbleStyle, item.selectedFont, item.selectedAnimation, item.density, item.duration,
        item.textCount, item.imageCount, `${item.musicName} ${item.musicArtist}`.trim(), item.previewText
      ]);
    }
    const csv = '\uFEFF' + rows.map(row => row.map(csvCell).join(',')).join('\r\n');
    res.writeHead(200, {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="lovecode-shares-${stamp}.csv"`,
      'Cache-Control': 'no-store'
    });
    return res.end(csv);
  }

  if (action === 'session') {
    if (!isAdminAuthed(req, store)) {
      return sendJson(res, 200, { success: true, data: { authenticated: false } });
    }
    return sendJson(res, 200, {
      success: true,
      data: { authenticated: true, username: store.username, mustChangePassword: Boolean(store.mustChangePassword) }
    });
  }

  if (!isAdminAuthed(req, store)) {
    return sendJson(res, 401, { success: false, message: '请先登录后台' });
  }

  if (action === 'me') {
    return sendJson(res, 200, { success: true, data: { username: store.username, mustChangePassword: Boolean(store.mustChangePassword) } });
  }

  if (action === 'dashboard') {
    const items = scanShares();
    const now = Date.now();
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const todayStart = today.getTime();
    const soonEnd = now + 3 * 86400 * 1000;
    const rangeDays = [7, 14, 30].includes(Number(input.days)) ? Number(input.days) : 7;
    const localDate = (ms) => {
      const dt = new Date(ms);
      return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
    };
    const stats = {
      total: items.length, active: 0, paused: 0, expired: 0, totalViews: 0, todayNew: 0,
      expiringSoon: 0, withMusic: 0, withImages: 0,
      themeCounts: { standard: 0, christmas: 0, newyear: 0 }
    };
    let shareBytes = 0;
    for (const item of items) {
      stats[item.status] += 1;
      stats.totalViews += item.viewCount;
      if (item.createTime >= todayStart) stats.todayNew += 1;
      if (item.status === 'active' && item.expire > now && item.expire <= soonEnd) stats.expiringSoon += 1;
      if (item.hasMusic) stats.withMusic += 1;
      if (item.imageCount > 0) stats.withImages += 1;
      const themeKey = item.theme || 'standard';
      if (stats.themeCounts[themeKey] !== undefined) stats.themeCounts[themeKey] += 1;
      shareBytes += item.size;
    }
    const daily = [];
    for (let i = rangeDays - 1; i >= 0; i--) {
      const start = todayStart - i * 86400 * 1000;
      const end = start + 86400 * 1000;
      const count = items.filter(item => item.createTime >= start && item.createTime < end).length;
      const d = new Date(start);
      daily.push({ date: localDate(start), label: `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`, count });
    }
    const topShares = [...items].sort((a, b) => b.viewCount - a.viewCount).filter(i => i.viewCount > 0).slice(0, 5).map(stripInternal);
    const recentShares = [...items].sort((a, b) => b.createTime - a.createTime).slice(0, 6).map(stripInternal);
    const rateFiles = fs.existsSync(STORAGE_DIR) ? fs.readdirSync(STORAGE_DIR).filter(n => /^rate_limit_.*\.txt$/.test(n)) : [];
    const tmpFiles = fs.existsSync(STORAGE_DIR) ? fs.readdirSync(STORAGE_DIR).filter(n => n.endsWith('.tmp')) : [];
    const sizeOf = (names) => names.reduce((sum, n) => {
      try { return sum + fs.statSync(path.join(STORAGE_DIR, n)).size; } catch { return sum; }
    }, 0);
    const storageStat = dirStats(STORAGE_DIR);
    const logStat = dirStats(LOGS_DIR);
    return sendJson(res, 200, {
      success: true,
      data: {
        stats, daily, rangeDays, topShares, recentShares,
        activity: readActivity(10),
        storage: {
          storageFiles: storageStat.count,
          storageBytes: storageStat.bytes,
          shareFiles: items.length,
          shareBytes,
          rateFiles: rateFiles.length,
          rateBytes: sizeOf(rateFiles),
          tmpFiles: tmpFiles.length,
          tmpBytes: sizeOf(tmpFiles),
          logFiles: logStat.count,
          logBytes: logStat.bytes,
          diskFree: null,
          diskTotal: null
        }
      }
    });
  }

  if (action === 'list') {
    const q = trimText(input.q, 80, '');
    const qLower = q.toLowerCase();
    const themeFilter = ['standard', 'christmas', 'newyear'].includes(input.theme) ? input.theme : '';
    const statusFilter = ['active', 'paused', 'expired'].includes(input.status) ? input.status : '';
    const dateFilter = typeof input.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input.date) ? input.date : '';
    const flagFilter = ['expiring', 'music', 'images'].includes(input.flag) ? input.flag : '';
    const sort = ['newest', 'oldest', 'views', 'expireAsc', 'expireDesc'].includes(input.sort) ? input.sort : 'newest';
    let page = Number.isFinite(Number(input.page)) ? Math.max(1, Math.floor(Number(input.page))) : 1;
    const pageSize = Number.isFinite(Number(input.pageSize)) ? Math.max(5, Math.min(50, Math.floor(Number(input.pageSize)))) : 10;
    const filtered = [];
    const summaryStats = { total: 0, active: 0, paused: 0, expired: 0, totalViews: 0 };
    const nowMs = Date.now();
    const expiringEnd = nowMs + 3 * 86400 * 1000;
    const localDateOf = (ms) => {
      const dt = new Date(ms);
      return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
    };
    for (const item of scanShares()) {
      if (qLower && !item._search.includes(qLower)) continue;
      const themeKey = item.theme || 'standard';
      if (themeFilter && themeKey !== themeFilter) continue;
      if (statusFilter && item.status !== statusFilter) continue;
      if (dateFilter && localDateOf(item.createTime) !== dateFilter) continue;
      if (flagFilter === 'expiring' && !(item.status === 'active' && item.expire > nowMs && item.expire <= expiringEnd)) continue;
      if (flagFilter === 'music' && !item.hasMusic) continue;
      if (flagFilter === 'images' && !(item.imageCount > 0)) continue;
      filtered.push(item);
      summaryStats.total += 1;
      summaryStats[item.status] += 1;
      summaryStats.totalViews += item.viewCount;
    }
    filtered.sort((a, b) => {
      if (sort === 'oldest') return a.createTime - b.createTime;
      if (sort === 'views') return b.viewCount - a.viewCount;
      if (sort === 'expireAsc') return a.expire - b.expire;
      if (sort === 'expireDesc') return b.expire - a.expire;
      return b.createTime - a.createTime;
    });
    const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
    if (page > totalPages) page = totalPages;
    const items = filtered.slice((page - 1) * pageSize, page * pageSize).map(stripInternal);
    return sendJson(res, 200, {
      success: true,
      data: { items, total: filtered.length, page, pageSize, totalPages, stats: summaryStats }
    });
  }

  if (action === 'detail') {
    const id = typeof input.id === 'string' ? input.id : '';
    if (!ID_RE.test(id)) return sendJson(res, 400, { success: false, message: '无效的 ID' });
    let record;
    try { record = JSON.parse(fs.readFileSync(path.join(STORAGE_DIR, `${id}.json`), 'utf8')); } catch {
      return sendJson(res, 404, { success: false, message: '分享记录不存在' });
    }
    const config = record.config && typeof record.config === 'object' ? record.config : {};
    return sendJson(res, 200, {
      success: true,
      data: {
        id,
        friendName: typeof config.friendName === 'string' ? config.friendName : '亲爱的',
        theme: normalizeTheme(config.theme),
        status: shareStatus(record, Date.now()),
        paused: Boolean(record.paused),
        viewCount: Number(record.viewCount) || 0,
        createTime: Number(record.createTime) || 0,
        expire: Number(record.expire) || 0,
        client: typeof record.client === 'string' ? record.client : '',
        bubbleStyle: config.bubbleStyle || 'classic',
        selectedFont: config.selectedFont || 'round',
        selectedAnimation: config.selectedAnimation || 'float',
        density: config.density || 'medium',
        duration: Number(config.duration) || 4,
        images: Array.isArray(config.images) ? config.images.filter(img => typeof img === 'string' && img) : [],
        floatTexts: Array.isArray(config.floatTexts) ? config.floatTexts.filter(t => typeof t === 'string') : [],
        music: config.music && typeof config.music === 'object' ? config.music : null
      }
    });
  }

  if (action === 'update') {
    if (req.method !== 'POST') return sendJson(res, 405, { success: false, message: '仅支持 POST' });
    const id = typeof input.id === 'string' ? input.id : '';
    if (!ID_RE.test(id)) return sendJson(res, 400, { success: false, message: '无效的 ID' });
    const patch = input.patch && typeof input.patch === 'object' ? input.patch : {};
    if (Object.keys(patch).length === 0) return sendJson(res, 400, { success: false, message: '没有需要保存的修改' });
    const now = Date.now();
    const changes = [];
    const result = mutateShare(id, (record) => {
      if (!record.config || typeof record.config !== 'object') record.config = {};
      const config = record.config;
      if (Object.prototype.hasOwnProperty.call(patch, 'friendName')) {
        config.friendName = trimText(patch.friendName, 30, '亲爱的');
        changes.push('称呼');
      }
      if (Object.prototype.hasOwnProperty.call(patch, 'floatTexts')) {
        if (!Array.isArray(patch.floatTexts)) return null;
        const texts = [];
        for (const raw of patch.floatTexts) {
          if (typeof raw !== 'string') continue;
          const text = raw.trim();
          if (!text) continue;
          texts.push(cutText(text, 200));
          if (texts.length >= 100) break;
        }
        if (texts.length === 0) return null;
        config.floatTexts = texts;
        changes.push('祝福语');
      }
      if (Object.prototype.hasOwnProperty.call(patch, 'theme')) {
        config.theme = normalizeTheme(String(patch.theme));
        changes.push('主题');
      }
      if (Object.prototype.hasOwnProperty.call(patch, 'paused')) {
        record.paused = Boolean(patch.paused);
        changes.push(record.paused ? '暂停访问' : '恢复访问');
      }
      if (Object.prototype.hasOwnProperty.call(patch, 'expire')) {
        const value = Number(patch.expire);
        if (!Number.isFinite(value) || value <= 0) return null;
        record.expire = Math.min(now + 365 * 86400 * 1000, Math.max(now, Math.floor(value)));
        changes.push('到期时间');
      } else if (Object.prototype.hasOwnProperty.call(patch, 'extendDays')) {
        const days = Number(patch.extendDays);
        if (!Number.isFinite(days)) return null;
        const clamped = Math.max(1, Math.min(365, Math.floor(days)));
        const base = Number.isFinite(Number(record.expire)) ? Math.max(now, Number(record.expire)) : now;
        record.expire = Math.min(now + 730 * 86400 * 1000, base + clamped * 86400 * 1000);
        changes.push(`延长 ${clamped} 天`);
      }
      record.updatedAt = now;
      return record;
    });
    if (result.error) {
      if (result.error === 'not_found') return sendJson(res, 404, { success: false, message: '分享记录不存在' });
      if (result.error === 'invalid') return sendJson(res, 400, { success: false, message: '无效的修改内容' });
      return sendJson(res, 500, { success: false, message: '保存失败，请检查存储目录权限' });
    }
    logActivity('update', id, [...new Set(changes)].join('、'), req);
    let size = 0;
    try { size = fs.statSync(path.join(STORAGE_DIR, `${id}.json`)).size; } catch {}
    return sendJson(res, 200, { success: true, message: '已保存修改', data: stripInternal(summarizeShare(id, result.record, size)) });
  }

  if (action === 'bulk') {
    if (req.method !== 'POST') return sendJson(res, 405, { success: false, message: '仅支持 POST' });
    const op = typeof input.op === 'string' ? input.op : '';
    if (!['delete', 'pause', 'resume', 'extend'].includes(op)) return sendJson(res, 400, { success: false, message: '未知的批量操作' });
    const ids = Array.isArray(input.ids) ? input.ids.slice(0, 500) : [];
    const days = Number.isFinite(Number(input.days)) ? Math.max(1, Math.min(365, Math.floor(Number(input.days)))) : 7;
    const now = Date.now();
    let affected = 0;
    let failed = 0;
    for (const id of ids) {
      if (typeof id !== 'string' || !ID_RE.test(id)) { failed++; continue; }
      if (op === 'delete') {
        try { fs.unlinkSync(path.join(STORAGE_DIR, `${id}.json`)); affected++; } catch { failed++; }
        continue;
      }
      const result = mutateShare(id, (record) => {
        if (op === 'pause') record.paused = true;
        else if (op === 'resume') record.paused = false;
        else if (op === 'extend') {
          const base = Number.isFinite(Number(record.expire)) ? Math.max(now, Number(record.expire)) : now;
          record.expire = Math.min(now + 730 * 86400 * 1000, base + days * 86400 * 1000);
        }
        record.updatedAt = now;
        return record;
      });
      if (result.ok) affected++; else failed++;
    }
    const label = { delete: '批量删除', pause: '批量暂停', resume: '批量恢复', extend: `批量延长${days}天` }[op];
    logActivity(`bulk_${op}`, `${affected} 条`, label, req);
    return sendJson(res, 200, { success: true, message: `${label}完成，共处理 ${affected} 条`, data: { affected, failed } });
  }

  if (action === 'cleanup') {
    if (req.method !== 'POST') return sendJson(res, 405, { success: false, message: '仅支持 POST' });
    const target = ['expired', 'runtime', 'all', 'logs'].includes(input.target) ? input.target : 'all';
    const now = Date.now();
    let removedShares = 0;
    let freedBytes = 0;
    let removedRateFiles = 0;
    let removedTmpFiles = 0;
    let clearedLogs = 0;
    if (target === 'expired' || target === 'all') {
      for (const item of scanShares()) {
        if (!(item.expire > 0 && now > item.expire)) continue;
        try { fs.unlinkSync(item._file); removedShares++; freedBytes += item.size; } catch {}
      }
    }
    if (target === 'runtime' || target === 'all') {
      if (fs.existsSync(STORAGE_DIR)) {
        for (const name of fs.readdirSync(STORAGE_DIR)) {
          const file = path.join(STORAGE_DIR, name);
          try {
            if (/^rate_limit_.*\.txt$/.test(name)) {
              const size = fs.statSync(file).size;
              fs.unlinkSync(file); removedRateFiles++; freedBytes += size;
            } else if (name.endsWith('.tmp')) {
              const stat = fs.statSync(file);
              if (Date.now() - stat.mtimeMs >= 300000) {
                fs.unlinkSync(file); removedTmpFiles++; freedBytes += stat.size;
              }
            }
          } catch {}
        }
      }
    }
    if (target === 'logs' || target === 'all') {
      const logsDir = LOGS_DIR;
      if (fs.existsSync(logsDir)) {
        for (const name of fs.readdirSync(logsDir)) {
          if (name === '.htaccess') continue;
          const file = path.join(logsDir, name);
          try {
            const stat = fs.statSync(file);
            if (!stat.isFile()) continue;
            fs.unlinkSync(file); clearedLogs++; freedBytes += stat.size;
          } catch {}
        }
      }
    }
    const label = { expired: '清理过期分享', runtime: '清理限流与临时文件', all: '一键清理', logs: '清空日志' }[target];
    logActivity('cleanup', target, `${label}：分享 ${removedShares} 条，限流 ${removedRateFiles} 个，临时 ${removedTmpFiles} 个`, req);
    return sendJson(res, 200, {
      success: true,
      message: `${label}完成`,
      data: { removedShares, removedRateFiles, removedTmpFiles, clearedLogs, freedBytes }
    });
  }

  if (action === 'get-settings') {
    return sendJson(res, 200, { success: true, data: getSiteSettings() });
  }

  if (action === 'save-settings') {
    if (req.method !== 'POST') return sendJson(res, 405, { success: false, message: '仅支持 POST' });
    const s = input.settings && typeof input.settings === 'object' ? input.settings : {};
    const current = getSiteSettings();
    const next = {
      siteTitle: trimText(s.siteTitle, 60, current.siteTitle),
      announcement: trimText(s.announcement, 240, ''),
      showChristmas: Object.prototype.hasOwnProperty.call(s, 'showChristmas') ? Boolean(s.showChristmas) : current.showChristmas,
      showNewYear: Object.prototype.hasOwnProperty.call(s, 'showNewYear') ? Boolean(s.showNewYear) : current.showNewYear,
      defaultExpireDays: Number.isFinite(Number(s.defaultExpireDays)) ? Math.max(1, Math.min(30, Math.floor(Number(s.defaultExpireDays)))) : current.defaultExpireDays,
      maintenance: Object.prototype.hasOwnProperty.call(s, 'maintenance') ? Boolean(s.maintenance) : current.maintenance,
      maintenanceMessage: trimText(s.maintenanceMessage, 200, current.maintenanceMessage)
    };
    writeJsonAtomic(SITE_SETTINGS_FILE, next, true);
    logActivity('settings', 'site', '更新站点设置', req);
    return sendJson(res, 200, { success: true, message: '站点设置已保存', data: next });
  }

  if (action === 'change-password') {
    if (req.method !== 'POST') return sendJson(res, 405, { success: false, message: '仅支持 POST' });
    const currentPw = typeof input.currentPassword === 'string' ? input.currentPassword : '';
    const newPw = typeof input.newPassword === 'string' ? input.newPassword : '';
    if (!verifyPassword(currentPw, store.passwordHash)) return sendJson(res, 400, { success: false, message: '当前密码错误' });
    if (newPw.length < 8) return sendJson(res, 400, { success: false, message: '新密码至少需要 8 位' });
    if (newPw.length > 128) return sendJson(res, 400, { success: false, message: '新密码过长' });
    if (newPw === currentPw) return sendJson(res, 400, { success: false, message: '新密码需要和当前密码不同' });
    store.passwordHash = hashPassword(newPw);
    store.tokenSecret = crypto.randomBytes(32).toString('hex');
    store.mustChangePassword = false;
    saveAdminStore(store);
    try { fs.unlinkSync(INITIAL_ADMIN_PASSWORD_FILE); } catch {}
    logActivity('change_password', store.username, '修改后台密码', req);
    res.setHeader('Set-Cookie', adminCookieHeader(store, req));
    return sendJson(res, 200, { success: true, message: '密码已更新，下次请使用新密码登录' });
  }

  if (action === 'activity') {
    return sendJson(res, 200, { success: true, data: readActivity(40) });
  }

  return sendJson(res, 400, { success: false, message: '未知的操作' });
}

function sanitizeConfig(input) {
  const inConfig = input && typeof input === 'object' ? input : {};
  const str = (value, fallback) => (typeof value === 'string' ? value : fallback);
  const cut = (value, max, fallback = '') => cutText(typeof value === 'string' ? value.trim() : '', max, fallback);
  const clean = {
    isFriend: Boolean(inConfig.isFriend),
    friendName: cut(inConfig.friendName, 40, '亲爱的'),
    images: [],
    selectedColor: cut(inConfig.selectedColor, 20, 'random'),
    bubbleStyle: ['classic', 'letter', 'jelly', 'starlit', 'memo'].includes(inConfig.bubbleStyle) ? inConfig.bubbleStyle : 'classic',
    selectedFont: cut(inConfig.selectedFont, 20, 'round'),
    selectedAnimation: cut(inConfig.selectedAnimation, 20, 'float'),
    duration: Number.isFinite(Number(inConfig.duration)) ? Math.max(1, Math.min(60, Math.trunc(Number(inConfig.duration)))) : 4,
    density: cut(inConfig.density, 20, 'medium'),
    floatTexts: [],
    theme: ['christmas', 'newyear'].includes(inConfig.theme) ? inConfig.theme : '',
    music: null
  };

  const music = inConfig.music;
  if (music && typeof music === 'object') {
    const id = String(music.id || '');
    if (/^\d{1,20}$/.test(id)) {
      const start = Math.max(0, Math.floor(Number(music.start) || 0));
      let end = Math.floor(Number(music.end) || 0);
      if (Number.isFinite(end) && end > start) {
        end = Math.min(end, start + 300);
        clean.music = {
          id,
          name: cut(music.name, 60, '已选歌曲'),
          artist: cut(music.artist, 60, ''),
          album: cut(music.album, 60, ''),
          pic_id: typeof music.pic_id === 'string' ? music.pic_id.replace(/[^0-9]/g, '').slice(0, 30) : '',
          start,
          end,
          duration: Math.max(0, Math.floor(Number(music.duration) || 0))
        };
      }
    }
  }

  if (Array.isArray(inConfig.images)) {
    for (const img of inConfig.images) {
      if (clean.images.length >= 5) break;
      if (typeof img !== 'string' || img === '' || Buffer.byteLength(img, 'utf8') > MAX_IMAGE_BYTES) continue;
      if (/^data:image\/(png|jpe?g|gif|webp);base64,[A-Za-z0-9+/=\r\n]+$/i.test(img)) {
        clean.images.push(img);
      } else if (/^[A-Za-z0-9+/=\r\n]+$/.test(img)) {
        clean.images.push(img.replace(/\s+/g, ''));
      }
    }
  }
  if (Array.isArray(inConfig.floatTexts)) {
    for (const text of inConfig.floatTexts) {
      if (clean.floatTexts.length >= 100) break;
      if (typeof text !== 'string') continue;
      const value = cut(text, 120, '');
      if (value) clean.floatTexts.push(value);
    }
  }
  return clean;
}

function generateShareId() {
  let id = '';
  for (let i = 0; i < 8; i++) id += ID_ALPHABET[crypto.randomInt(0, ID_ALPHABET.length)];
  return id;
}

function checkDailySaveQuota(req) {
  const ip = req.socket ? req.socket.remoteAddress || 'unknown' : 'unknown';
  const file = path.join(STORAGE_DIR, `rate_limit_save_day_${crypto.createHash('md5').update(ip).digest('hex')}.txt`);
  const now = Date.now();
  let data = null;
  try { data = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
  let allowed = true;
  if (!data || typeof data.count !== 'number' || typeof data.time !== 'number' || now - data.time > 86400 * 1000) {
    data = { count: 1, time: now };
  } else if (data.count >= 80) {
    allowed = false;
  } else {
    data.count += 1;
  }
  if (allowed) {
    try {
      fs.mkdirSync(STORAGE_DIR, { recursive: true, mode: 0o700 });
      fs.writeFileSync(file, JSON.stringify(data), { encoding: 'utf8', mode: 0o600 });
    } catch {}
  }
  return allowed;
}

async function handleSave(req, res) {
  if (req.method !== 'POST') {
    return sendJson(res, 405, { success: false, message: '不支持的请求方法' });
  }
  const siteSettings = getSiteSettings();
  if (siteSettings.maintenance) {
    return sendJson(res, 503, { success: false, message: siteSettings.maintenanceMessage });
  }
  if (!checkRateLimit('save', req)) {
    return sendJson(res, 429, { success: false, message: '请求过于频繁，请稍后再试' });
  }
  if (!checkDailySaveQuota(req)) {
    return sendJson(res, 429, { success: false, message: '今日创建数量已达上限，请明天再试' });
  }

  let data;
  try {
    const raw = await readBody(req, MAX_BODY);
    data = JSON.parse(raw);
  } catch (error) {
    if (error.code === 'BODY_TOO_LARGE') {
      return sendJson(res, 413, { success: false, message: '数据过大，超出存储限制' });
    }
    return sendJson(res, 400, { success: false, message: '无效的请求数据' });
  }

  if (!data || typeof data !== 'object' || !data.config || typeof data.config !== 'object') {
    return sendJson(res, 400, { success: false, message: '无效的请求数据' });
  }

  const now = Date.now();
  const expireMs = siteSettings.defaultExpireDays * 24 * 60 * 60 * 1000;
  const record = {
    id: '',
    config: sanitizeConfig(data.config),
    expire: now + expireMs,
    createTime: now,
    client: typeof data.client === 'string' ? cutText(data.client, 200, '') : '',
    viewCount: 0
  };

  const preview = JSON.stringify(record);
  if (Buffer.byteLength(preview, 'utf8') > MAX_STORE) {
    return sendJson(res, 413, { success: false, message: '数据过大，超出存储限制' });
  }

  await fsp.mkdir(STORAGE_DIR, { recursive: true, mode: 0o700 });
  let json = '';
  let id = '';
  let filePath = '';
  let written = false;
  for (let attempt = 0; attempt < 8; attempt++) {
    id = generateShareId();
    record.id = id;
    json = JSON.stringify(record);
    filePath = path.join(STORAGE_DIR, `${id}.json`);
    try {
      await fsp.writeFile(filePath, json, { encoding: 'utf8', flag: 'wx', mode: 0o600 });
      written = true;
      break;
    } catch (error) {
      if (error.code === 'EEXIST') continue;
      console.error('[save] write failed:', error);
      return sendJson(res, 500, { success: false, message: '保存失败' });
    }
  }
  if (!written) {
    return sendJson(res, 500, { success: false, message: '保存失败' });
  }

  return sendJson(res, 200, { success: true, message: '保存成功', data: { id, expire: record.expire } });
}

async function handleLoad(req, res, url) {
  if (req.method !== 'GET') {
    return sendJson(res, 405, { success: false, message: '不支持的请求方法' });
  }

  const id = url.searchParams.get('id') || '';
  if (!ID_RE.test(id)) {
    return sendJson(res, 400, { success: false, message: '无效的ID格式' });
  }

  const filePath = path.join(STORAGE_DIR, `${id}.json`);
  let content;
  try {
    content = await fsp.readFile(filePath, 'utf8');
  } catch {
    return sendJson(res, 404, { success: false, message: '配置不存在' });
  }

  let data;
  try {
    data = JSON.parse(content);
  } catch {
    data = null;
  }
  if (!data || typeof data !== 'object') {
    await fsp.unlink(filePath).catch(() => {});
    return sendJson(res, 500, { success: false, message: '配置文件损坏' });
  }
  if (typeof data.expire !== 'number' || Date.now() > data.expire) {
    await fsp.unlink(filePath).catch(() => {});
    return sendJson(res, 410, { success: false, message: '配置已过期' });
  }
  if (data.paused) {
    return sendJson(res, 403, { success: false, message: '该分享已被站长暂停访问' });
  }

  return sendJson(res, 200, { success: true, data });
}

async function handleStats(req, res) {
  if (req.method !== 'POST') {
    return sendJson(res, 405, { success: false, message: '不支持的请求方法' });
  }
  if ((req.headers['x-lovecode-view'] || '') !== '1') {
    return sendJson(res, 403, { success: false, message: '无效的浏览上报来源' });
  }
  const origin = req.headers.origin;
  if (origin) {
    let sameOrigin = false;
    try { sameOrigin = new URL(origin).host === req.headers.host; } catch {}
    if (!sameOrigin) {
      return sendJson(res, 403, { success: false, message: '无效的浏览上报来源' });
    }
  }
  if (!checkRateLimit('stats', req)) {
    return sendJson(res, 429, { success: false, message: '请求过于频繁，请稍后再试' });
  }

  let data;
  try {
    data = JSON.parse(await readBody(req, 64 * 1024));
  } catch {
    return sendJson(res, 400, { success: false, message: '无效的请求数据' });
  }

  if (!data || typeof data.id !== 'string' || typeof data.action !== 'string') {
    return sendJson(res, 400, { success: false, message: '无效的请求数据' });
  }
  if (!ID_RE.test(data.id)) {
    return sendJson(res, 400, { success: false, message: '无效的ID格式' });
  }
  if (data.action !== 'view') {
    return sendJson(res, 400, { success: false, message: '无效的统计操作' });
  }

  const filePath = path.join(STORAGE_DIR, `${data.id}.json`);
  let record;
  try {
    record = JSON.parse(await fsp.readFile(filePath, 'utf8'));
  } catch {
    return sendJson(res, 404, { success: false, message: '配置不存在' });
  }
  if (!record || typeof record !== 'object') {
    return sendJson(res, 500, { success: false, message: '配置文件损坏' });
  }
  if (record.paused) {
    return sendJson(res, 403, { success: false, message: '该分享已被站长暂停访问' });
  }
  if (typeof record.expire === 'number' && Date.now() > record.expire) {
    return sendJson(res, 410, { success: false, message: '配置已过期' });
  }

  if (!Number.isFinite(record.viewCount)) record.viewCount = 0;
  const ip = req.socket.remoteAddress || 'unknown';
  const seenFile = path.join(
    STORAGE_DIR,
    `rate_limit_stats_view_${crypto.createHash('md5').update(`${ip}|${data.id}`).digest('hex')}.txt`
  );
  const now = Date.now();
  let lastSeen = 0;
  try {
    const seen = JSON.parse(fs.readFileSync(seenFile, 'utf8'));
    if (seen && Number.isFinite(seen.time)) lastSeen = seen.time;
  } catch {}
  let counted = false;
  if (!lastSeen || now - lastSeen >= VIEW_SEEN_WINDOW_MS) {
    counted = true;
    try {
      fs.mkdirSync(STORAGE_DIR, { recursive: true, mode: 0o700 });
      fs.writeFileSync(seenFile, JSON.stringify({ time: now }), { encoding: 'utf8', mode: 0o600 });
    } catch {}
  }
  if (counted) {
    record.viewCount += 1;
    await fsp.writeFile(filePath, JSON.stringify(record), { encoding: 'utf8' });
    try { fs.chmodSync(filePath, 0o600); } catch {}
  }
  return sendJson(res, 200, { success: true, data: { viewCount: record.viewCount, counted } });
}

function isAllowedNetUrl(rawUrl, audioOnly = false) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
  const host = parsed.hostname.toLowerCase();
  if (audioOnly) {
    return /(^|\.)music\.126\.net$/.test(host) || /(^|\.)kuwo\.cn$/.test(host);
  }
  return /(^|\.)126\.net$/.test(host);
}

async function fetchMusicUpstream(params, timeoutMs = MUSIC_UPSTREAM_TIMEOUT) {
  const upstream = new URL(MUSIC_API_BASE);
  upstream.searchParams.set('source', 'netease');
  Object.entries(params).forEach(([key, value]) => upstream.searchParams.set(key, String(value)));
  const response = await fetch(upstream, {
    headers: { 'User-Agent': 'LoveCode/1.0', 'Accept': 'application/json, text/plain, */*' },
    signal: AbortSignal.timeout(timeoutMs)
  });
  if (!response.ok) throw new Error(`UPSTREAM_${response.status}`);
  const data = await response.json();
  if (!data || typeof data !== 'object') throw new Error('UPSTREAM_BAD_DATA');
  return data;
}

function upgradeHttps(rawUrl) {
  return rawUrl.startsWith('http://') ? `https://${rawUrl.slice(7)}` : rawUrl;
}

async function fetchNeteaseJson(url, timeoutMs = 6000) {
  const response = await fetch(url, {
    headers: NETEASE_HEADERS,
    signal: AbortSignal.timeout(timeoutMs)
  });
  if (!response.ok) throw new Error(`NETEASE_${response.status}`);
  const data = await response.json();
  if (!data || typeof data !== 'object') throw new Error('NETEASE_BAD_DATA');
  return data;
}

function normalizeOfficialSong(item) {
  if (!item || typeof item !== 'object') return null;
  const id = String(item.id || '');
  const name = typeof item.name === 'string' ? item.name : '';
  if (!/^\d{1,20}$/.test(id) || !name) return null;
  const artists = Array.isArray(item.artists)
    ? item.artists.map(artist => (artist && typeof artist.name === 'string' ? artist.name : '')).filter(Boolean)
    : [];
  const album = item.album && typeof item.album === 'object' ? item.album : {};
  return {
    id,
    name: name.slice(0, 80),
    artist: (artists.join(' / ') || '未知歌手').slice(0, 80),
    album: (typeof album.name === 'string' ? album.name : '').slice(0, 80),
    pic_id: String(album.picId || '').replace(/[^0-9]/g, '').slice(0, 30),
    source: 'netease'
  };
}

async function searchNeteaseOfficial(keyword, limit) {
  const url = new URL('/api/search/get/web', NETEASE_API_BASE);
  url.searchParams.set('s', keyword);
  url.searchParams.set('type', '1');
  url.searchParams.set('limit', String(limit));
  url.searchParams.set('offset', '0');
  const data = await fetchNeteaseJson(url.toString());
  if (!data.result || typeof data.result !== 'object') throw new Error('NETEASE_BAD_RESULT');
  const songs = Array.isArray(data.result.songs) ? data.result.songs : [];
  const results = [];
  for (const item of songs) {
    const song = normalizeOfficialSong(item);
    if (!song) continue;
    results.push(song);
    if (results.length >= limit) break;
  }
  return results;
}

async function resolveNeteaseOuter(id) {
  try {
    const response = await fetch(`${NETEASE_API_BASE}/song/media/outer/url?id=${encodeURIComponent(id)}.mp3`, {
      redirect: 'manual',
      headers: NETEASE_HEADERS,
      signal: AbortSignal.timeout(5000)
    });
    const location = response.headers.get('location') || '';
    if (!location) return { url: '', blocked: false };
    let target = location.startsWith('//') ? `https:${location}` : location;
    let parsed;
    try {
      parsed = new URL(target);
    } catch {
      return { url: '', blocked: false };
    }
    const host = parsed.hostname.toLowerCase();
    if (host === 'music.163.com' || host.endsWith('.music.163.com')) return { url: '', blocked: true };
    target = upgradeHttps(target);
    if (!isAllowedNetUrl(target, true)) return { url: '', blocked: false };
    return { url: target, blocked: false };
  } catch (error) {
    console.warn('[music url] outer resolve failed:', error.message);
    return { url: '', blocked: false };
  }
}

async function getNeteaseSongDetail(songId) {
  const cached = songDetailCache.get(songId);
  if (cached && Date.now() - cached.time < 86400000) return cached.data;
  const detailUrl = new URL('/api/song/detail/', NETEASE_API_BASE);
  detailUrl.searchParams.set('id', songId);
  detailUrl.searchParams.set('ids', `[${songId}]`);
  const data = await fetchNeteaseJson(detailUrl.toString());
  const song = data.songs && data.songs[0];
  if (!song || typeof song !== 'object') return null;
  const detail = {
    name: typeof song.name === 'string' ? song.name : '',
    artists: Array.isArray(song.artists)
      ? song.artists.map(artist => (artist && typeof artist.name === 'string' ? artist.name : '')).filter(Boolean)
      : [],
    album: song.album && typeof song.album.name === 'string' ? song.album.name : '',
    duration: Number(song.duration) || 0
  };
  if (!detail.name) return null;
  songDetailCache.set(songId, { data: detail, time: Date.now() });
  return detail;
}

async function searchKuwoSong(detail) {
  const keyword = `${detail.name} ${detail.artists.join(' ')}`.trim();
  if (!keyword) return '';
  const query = new URLSearchParams({
    correct: '1',
    vipver: '1',
    stype: 'comprehensive',
    encoding: 'utf8',
    rformat: 'json',
    mobi: '1',
    show_copyright_off: '1',
    searchapi: '6',
    all: keyword
  });
  const response = await fetch(`${KUWO_SEARCH_BASE}?&${query.toString()}`, {
    headers: {
      'User-Agent': NETEASE_HEADERS['User-Agent'],
      'Accept': 'application/json, text/plain, */*',
      'Referer': 'http://www.kuwo.cn/'
    },
    signal: AbortSignal.timeout(5000)
  });
  if (!response.ok) throw new Error(`KUWO_SEARCH_${response.status}`);
  const data = await response.json();
  const block = data && Array.isArray(data.content) ? data.content[1] : null;
  const list = block && block.musicpage && Array.isArray(block.musicpage.abslist) ? block.musicpage.abslist : [];
  const candidates = [];
  for (const item of list.slice(0, 5)) {
    if (!item || typeof item !== 'object') continue;
    const kuwoId = String(item.MUSICRID || '').split('_').pop();
    if (!/^\d{1,20}$/.test(kuwoId)) continue;
    candidates.push({ id: kuwoId, duration: Number(item.DURATION) * 1000 || 0 });
  }
  if (candidates.length === 0) return '';
  const matched = candidates.find(item => item.duration && detail.duration && Math.abs(item.duration - detail.duration) < 5000);
  return (matched || candidates[0]).id;
}

function kuwoSign(rawUrl) {
  const withTime = `${rawUrl}&timestamp=${Date.now()}`;
  const filtered = withTime
    .substring(withTime.indexOf('?') + 1)
    .replace(/[^a-zA-Z0-9]/g, '')
    .split('')
    .sort()
    .join('');
  const pathname = new URL(withTime).pathname;
  const sign = crypto.createHash('md5').update(`kuwotest${filtered}${pathname}`).digest('hex');
  return `${withTime}&sign=${sign}`;
}

async function resolveKuwoAudio(kuwoId) {
  const deviceId = String(Math.floor(10000000000 + Math.random() * 89999999999));
  try {
    await fetch(`${KUWO_BODIAN_BASE}/api/service/advert/watch?uid=-1&token=&timestamp=1724306124436&sign=15a676d66285117ad714e8c8371691da`, {
      method: 'POST',
      headers: {
        'User-Agent': KUWO_APP_UA,
        'Accept': 'application/json, text/plain, */*',
        'Accept-Language': 'zh-CN,zh;q=0.9',
        'plat': 'ar',
        'channel': 'aliopen',
        'devid': deviceId,
        'ver': '3.9.0',
        'qimei36': KUWO_QIMEI,
        'Content-Type': 'application/json; charset=utf-8'
      },
      body: JSON.stringify({ type: 5, subType: 5, musicId: 0, adToken: '' }),
      signal: AbortSignal.timeout(5000)
    });
  } catch (error) {
    console.warn('[music url] kuwo ad unlock failed:', error.message);
  }

  const rawUrl = `${KUWO_BODIAN_BASE}/api/play/music/v2/audioUrl?&br=320kmp3&musicId=${encodeURIComponent(kuwoId)}`;
  const response = await fetch(kuwoSign(rawUrl), {
    headers: {
      'User-Agent': KUWO_APP_UA,
      'Accept': 'application/json, text/plain, */*',
      'Accept-Language': 'zh-CN,zh;q=0.9',
      'plat': 'ar',
      'channel': 'aliopen',
      'devid': deviceId,
      'ver': '3.9.0',
      'X-Forwarded-For': '1.0.1.114'
    },
    signal: AbortSignal.timeout(5000)
  });
  if (!response.ok) throw new Error(`KUWO_AUDIO_${response.status}`);
  const data = await response.json();
  const audio = data && data.code === 200 && data.data ? (data.data.audioHttpsUrl || data.data.audioUrl || '') : '';
  if (!audio) throw new Error(`KUWO_AUDIO_CODE_${data && data.code ? data.code : 'EMPTY'}`);
  const target = upgradeHttps(String(audio));
  if (!isAllowedNetUrl(target, true)) throw new Error('KUWO_AUDIO_HOST');
  return target;
}

async function resolveUnblockAudio(songId) {
  try {
    const detail = await getNeteaseSongDetail(songId);
    if (!detail) return '';
    const kuwoId = await searchKuwoSong(detail);
    if (!kuwoId) return '';
    return await resolveKuwoAudio(kuwoId);
  } catch (error) {
    console.warn('[music url] unblock failed:', error.message);
    return '';
  }
}

async function getNeteaseSongCover(songId) {
  const cached = songCoverCache.get(songId);
  if (cached && Date.now() - cached.time < 86400000) return cached.url;
  try {
    const detailUrl = new URL('/api/song/detail/', NETEASE_API_BASE);
    detailUrl.searchParams.set('id', songId);
    detailUrl.searchParams.set('ids', `[${songId}]`);
    const data = await fetchNeteaseJson(detailUrl.toString());
    const song = data.songs && data.songs[0];
    const raw = song && song.album && typeof song.album.picUrl === 'string' ? song.album.picUrl.trim() : '';
    if (!raw) return '';
    const target = upgradeHttps(raw);
    if (!isAllowedNetUrl(target)) return '';
    songCoverCache.set(songId, { url: target, time: Date.now() });
    return target;
  } catch (error) {
    console.warn('[music cover] netease detail failed:', error.message);
    return '';
  }
}

function sendCoverPlaceholder(res) {
  res.writeHead(200, {
    'Content-Type': 'image/svg+xml',
    'Cache-Control': 'public, max-age=300'
  });
  res.end(COVER_PLACEHOLDER);
}

async function handleMusic(req, res, url) {
  if (req.method !== 'GET') {
    return sendJson(res, 405, { success: false, message: '不支持的请求方法' });
  }
  const action = url.searchParams.get('action') || '';

  if (action === 'search') {
    if (!checkRateLimit('musicSearch', req)) {
      return sendJson(res, 429, { success: false, message: '搜索太频繁了，休息一下再试' });
    }
    const keyword = (url.searchParams.get('q') || '').trim();
    if (!keyword) return sendJson(res, 400, { success: false, message: '请输入歌名或歌手' });
    if (keyword.length > 60) return sendJson(res, 400, { success: false, message: '搜索词太长了' });
    const requested = parseInt(url.searchParams.get('limit') || '8', 10);
    const limit = Math.min(15, Math.max(1, Number.isFinite(requested) ? requested : 8));

    let results = null;
    try {
      results = await searchNeteaseOfficial(keyword, limit);
    } catch (error) {
      console.warn('[music search] netease direct failed:', error.message);
    }

    if (!results || results.length === 0) {
      try {
        const list = await fetchMusicUpstream({ types: 'search', name: keyword, count: limit, pages: 1 });
        if (!Array.isArray(list)) throw new Error('UPSTREAM_BAD_LIST');
        const fallback = [];
        for (const item of list) {
          if (!item || typeof item !== 'object') continue;
          const id = String(item.url_id || item.id || '');
          const name = typeof item.name === 'string' ? item.name : '';
          if (!/^[A-Za-z0-9_-]{1,32}$/.test(id) || !name) continue;
          const artists = Array.isArray(item.artist) ? item.artist.filter(a => typeof a === 'string' && a) : [];
          const artist = typeof item.artist === 'string' ? item.artist : artists.join(' / ');
          fallback.push({
            id,
            name: name.slice(0, 80),
            artist: (artist || '未知歌手').slice(0, 80),
            album: (typeof item.album === 'string' ? item.album : '').slice(0, 80),
            pic_id: String(item.pic_id || '').replace(/[^0-9]/g, ''),
            source: 'netease'
          });
        }
        if (fallback.length > 0 || results !== null) results = fallback;
      } catch (error) {
        console.error('[music search] failed:', error.message);
      }
    }

    if (results === null) {
      return sendJson(res, 502, { success: false, message: '音乐搜索服务暂时不可用，请稍后重试' });
    }
    return sendJson(res, 200, { success: true, data: results });
  }

  if (action === 'url') {
    if (!checkRateLimit('musicUrl', req)) {
      return sendJson(res, 429, { success: false, message: '请求太频繁了，稍后再试' });
    }
    const id = (url.searchParams.get('id') || '').trim();
    if (!/^\d{1,20}$/.test(id)) {
      return sendJson(res, 400, { success: false, message: '无效的歌曲 ID' });
    }
    try {
      const outer = await resolveNeteaseOuter(id);
      if (outer.url) {
        return sendJson(res, 200, {
          success: true,
          data: { url: outer.url, br: 128, size: 0 }
        });
      }

      const unblocked = await resolveUnblockAudio(id);
      if (unblocked) {
        return sendJson(res, 200, {
          success: true,
          data: { url: unblocked, br: 320, size: 0 }
        });
      }

      let data = null;
      let lastError = null;
      let gotResponse = false;
      const attempts = [320, 128];
      for (const br of attempts) {
        try {
          const result = await fetchMusicUpstream({ types: 'url', id, br });
          gotResponse = true;
          if (result.url && isAllowedNetUrl(String(result.url), true)) {
            data = result;
            break;
          }
        } catch (error) {
          lastError = error;
          console.warn(`[music url] upstream attempt br=${br} failed:`, error.message);
        }
        await new Promise(resolve => setTimeout(resolve, 200));
      }
      if (!data) {
        if (outer.blocked || gotResponse) {
          return sendJson(res, 404, { success: false, message: '这首歌暂时没有可用音源' });
        }
        if (lastError) console.error('[music url] failed:', lastError.message);
        return sendJson(res, 502, { success: false, message: '音源解析失败，请稍后重试' });
      }
      return sendJson(res, 200, {
        success: true,
        data: {
          url: String(data.url),
          br: Number(data.br) || 0,
          size: Number(data.size) || 0
        }
      });
    } catch (error) {
      console.error('[music url] failed:', error.message);
      return sendJson(res, 502, { success: false, message: '音源解析失败，请稍后重试' });
    }
  }

  if (action === 'cover') {
    if (!checkRateLimit('musicCover', req)) {
      res.writeHead(429, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Too Many Requests');
    }
    const picId = (url.searchParams.get('id') || '').replace(/[^0-9]/g, '').slice(0, 30);
    const songId = (url.searchParams.get('sid') || '').replace(/[^0-9]/g, '').slice(0, 20);
    if (songId) {
      const target = await getNeteaseSongCover(songId);
      if (target) {
        res.writeHead(302, {
          'Location': target,
          'Cache-Control': 'public, max-age=86400'
        });
        return res.end();
      }
    }
    if (picId) {
      try {
        const data = await fetchMusicUpstream({ types: 'pic', id: picId, size: 200 });
        const target = String(data.url || '');
        if (target && isAllowedNetUrl(target)) {
          res.writeHead(302, {
            'Location': target,
            'Cache-Control': 'public, max-age=86400'
          });
          return res.end();
        }
      } catch (error) {
        console.error('[music cover] failed:', error.message);
      }
    }
    return sendCoverPlaceholder(res);
  }

  return sendJson(res, 400, { success: false, message: '未知的接口操作' });
}

async function serveStatic(req, res, url) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Method Not Allowed');
  }

  let pathname;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Bad Request');
  }

  if (pathname === '/') pathname = '/index.html';
  if (pathname.startsWith('/backend/storage') || pathname.startsWith('/backend/logs') || pathname.startsWith('/deploy') || pathname.includes('.htaccess') || /\.(md|example)$/i.test(pathname)) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Not Found');
  }

  const filePath = path.normalize(path.join(ROOT, pathname));
  if (filePath !== ROOT && !filePath.startsWith(ROOT + path.sep)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Forbidden');
  }

  let stat;
  try {
    stat = await fsp.stat(filePath);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Not Found');
  }

  if (stat.isDirectory()) {
    res.writeHead(302, { Location: url.pathname.replace(/\/?$/, '/') + 'index.html' });
    return res.end();
  }

  const ext = path.extname(filePath).toLowerCase();
  const headers = {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Content-Length': stat.size,
    'Cache-Control': 'no-cache',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'X-Frame-Options': 'SAMEORIGIN',
    'Permissions-Policy': 'geolocation=(), microphone=(), camera=()',
    'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://*.126.net https://*.kuwo.cn; media-src 'self' blob: https://*.126.net https://*.kuwo.cn; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'self'; form-action 'self'"
  };
  res.writeHead(200, headers);
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(filePath).pipe(res);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  try {
    if (url.pathname === '/backend/save.php') return await handleSave(req, res);
    if (url.pathname === '/backend/load.php') return await handleLoad(req, res, url);
    if (url.pathname === '/backend/stats.php') return await handleStats(req, res);
    if (url.pathname === '/backend/music.php') return await handleMusic(req, res, url);
    if (url.pathname === '/backend/settings.php') return await handlePublicSettings(req, res);
    if (url.pathname === '/backend/admin.php') return await handleAdmin(req, res, url);
    if (url.pathname.startsWith('/backend/') && url.pathname.endsWith('.php')) {
      return sendJson(res, 404, { success: false, message: '接口不存在' });
    }
    return await serveStatic(req, res, url);
  } catch (error) {
    console.error(`[error] ${req.method} ${req.url}:`, error);
    if (!res.headersSent) sendJson(res, 500, { success: false, message: '服务器内部错误' });
    else res.end();
  }
});

server.listen(PORT, HOST, () => {
  console.log(`LoveCode dev server running at http://${HOST}:${PORT}`);
  console.log('Press Ctrl+C to stop.');
});