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
import crypto from 'node:crypto';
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
    bubbleStyle: ['classic', 'letter', 'jelly', 'starlit', 'memo'].includes(inConfig.bubbleStyle) ? inConfig.bubbleStyle : 'classic',
    selectedFont: str(inConfig.selectedFont, 'round'),
    selectedAnimation: str(inConfig.selectedAnimation, 'float'),
    duration: Number.isFinite(Number(inConfig.duration)) ? Number(inConfig.duration) : 4,
    density: str(inConfig.density, 'medium'),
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
          name: typeof music.name === 'string' ? music.name.slice(0, 60) : '已选歌曲',
          artist: typeof music.artist === 'string' ? music.artist.slice(0, 60) : '',
          album: typeof music.album === 'string' ? music.album.slice(0, 60) : '',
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
    if (url.pathname === '/backend/music.php') return await handleMusic(req, res, url);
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