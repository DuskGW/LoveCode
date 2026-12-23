/**
 * LoveCode 本地开发服务器（零依赖，Node 18+）
 *
 * 本机没有 PHP 时用它来完整预览项目：
 *   node dev-server.mjs            # 默认 http://127.0.0.1:8000
 *   set PORT=8080 && node dev-server.mjs
 *
 * 静态文件直接读取项目目录，并实现了与 backend/*.php 等价的
 * save / load / stats 三个接口（数据写入 backend/storage/）。
 */
import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const STORAGE_DIR = path.join(ROOT, 'backend', 'storage');
const PORT = Number(process.env.PORT) || 8000;
const HOST = '127.0.0.1';
const MAX_BODY = 8 * 1024 * 1024;
const MAX_STORE = 5 * 1024 * 1024;
const EXPIRE_MS = 7 * 24 * 60 * 60 * 1000;
const ID_RE = /^[a-zA-Z0-9]{6,12}$/;

// 与 backend/save.php、backend/stats.php 一致的限流规则（按 IP 分桶计数）
const RATE_LIMITS = {
  save: { max: 10, windowMs: 60 * 1000 },
  stats: { max: 60, windowMs: 60 * 1000 }
};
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
    'X-Content-Type-Options': 'nosniff'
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

function sanitizeConfig(input) {
  const inConfig = input && typeof input === 'object' ? input : {};
  const str = (value, fallback) => (typeof value === 'string' ? value : fallback);
  const clean = {
    isFriend: Boolean(inConfig.isFriend),
    friendName: str(inConfig.friendName, '亲爱的'),
    images: [],
    selectedColor: str(inConfig.selectedColor, 'random'),
    selectedFont: str(inConfig.selectedFont, 'round'),
    selectedAnimation: str(inConfig.selectedAnimation, 'float'),
    duration: Number.isFinite(Number(inConfig.duration)) ? Number(inConfig.duration) : 4,
    density: str(inConfig.density, 'medium'),
    floatTexts: [],
    theme: inConfig.theme === 'christmas' ? 'christmas' : ''
  };

  if (Array.isArray(inConfig.images)) {
    for (const img of inConfig.images) {
      if (clean.images.length >= 5) break;
      if (typeof img === 'string' && img !== '') clean.images.push(img);
    }
  }
  if (Array.isArray(inConfig.floatTexts)) {
    for (const text of inConfig.floatTexts) {
      if (clean.floatTexts.length >= 100) break;
      if (typeof text === 'string') clean.floatTexts.push(text);
    }
  }
  return clean;
}

async function handleSave(req, res) {
  if (req.method !== 'POST') {
    return sendJson(res, 405, { success: false, message: '不支持的请求方法' });
  }
  if (!checkRateLimit('save', req)) {
    return sendJson(res, 429, { success: false, message: '请求过于频繁，请稍后再试' });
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

  if (!data || typeof data !== 'object' || typeof data.id !== 'string' || !data.config || typeof data.config !== 'object') {
    return sendJson(res, 400, { success: false, message: '无效的请求数据' });
  }
  if (!ID_RE.test(data.id)) {
    return sendJson(res, 400, { success: false, message: '无效的ID格式' });
  }

  const now = Date.now();
  const record = {
    id: data.id,
    config: sanitizeConfig(data.config),
    expire: now + EXPIRE_MS,
    createTime: now,
    client: typeof data.client === 'string' ? data.client.slice(0, 200) : '',
    viewCount: 0
  };

  const json = JSON.stringify(record);
  if (Buffer.byteLength(json, 'utf8') > MAX_STORE) {
    return sendJson(res, 413, { success: false, message: '数据过大，超出存储限制' });
  }

  await fsp.mkdir(STORAGE_DIR, { recursive: true });
  const filePath = path.join(STORAGE_DIR, `${data.id}.json`);

  // 首次保存后禁止覆盖：wx = 排他创建，文件已存在时直接报错，不会覆盖原内容
  try {
    await fsp.writeFile(filePath, json, { encoding: 'utf8', flag: 'wx' });
  } catch (error) {
    if (error.code === 'EEXIST') {
      return sendJson(res, 409, { success: false, message: '该分享ID已存在，禁止覆盖' });
    }
    console.error('[save] write failed:', error);
    return sendJson(res, 500, { success: false, message: '保存失败' });
  }

  return sendJson(res, 200, { success: true, message: '保存成功', data: { id: data.id, expire: record.expire } });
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

  return sendJson(res, 200, { success: true, data });
}

async function handleStats(req, res) {
  if (req.method !== 'POST') {
    return sendJson(res, 405, { success: false, message: '不支持的请求方法' });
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

  if (!Number.isFinite(record.viewCount)) record.viewCount = 0;
  if (data.action === 'view') record.viewCount += 1;

  await fsp.writeFile(filePath, JSON.stringify(record), 'utf8');
  return sendJson(res, 200, { success: true, data: { viewCount: record.viewCount } });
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
  if (pathname.startsWith('/backend/storage') || pathname.startsWith('/backend/logs') || pathname.includes('.htaccess')) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Forbidden');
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
    'X-Content-Type-Options': 'nosniff'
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