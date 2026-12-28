import { BACKEND_CONFIG } from './config.js?v=2026122803';
import { showToast } from './ui.js';

export async function requestWithRetry(url, options, retryCount = 0) {
  try {
    const defaultHeaders = {
      'X-Requested-With': 'XMLHttpRequest',
      'Cache-Control': 'no-cache'
    };

    const response = await axios({
      url,
      ...options,
      headers: {
        ...defaultHeaders,
        ...options.headers
      },
      timeout: BACKEND_CONFIG.TIMEOUT
    });
    return response;
  } catch (error) {
    const status = error.response ? error.response.status : 0;
    const retryable = status === 0 || status >= 500;
    if (retryable && retryCount < BACKEND_CONFIG.MAX_RETRY && error.code !== 'ECONNABORTED') {
      await new Promise(resolve => setTimeout(resolve, (retryCount + 1) * 1000));
      return requestWithRetry(url, options, retryCount + 1);
    }
    throw error;
  }
}

const SHARE_ID_LENGTH = 6;
const BUBBLE_STYLE_VALUES = ['classic', 'letter', 'jelly', 'starlit', 'memo'];

function sanitizeBubbleStyle(value) {
  return BUBBLE_STYLE_VALUES.includes(value) ? value : 'classic';
}

function generateShareId(length = SHARE_ID_LENGTH) {
  const chars = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const maxByte = 248; // 62 * 4，丢弃 >=248 的字节以消除取模偏差
  const hasCrypto = typeof globalThis.crypto !== 'undefined' && globalThis.crypto.getRandomValues;
  const buf = new Uint8Array(32);
  let id = '';

  while (id.length < length) {
    if (hasCrypto) {
      globalThis.crypto.getRandomValues(buf);
      for (let i = 0; i < buf.length && id.length < length; i++) {
        if (buf[i] < maxByte) id += chars[buf[i] % chars.length];
      }
    } else {
      id += chars[Math.floor(Math.random() * chars.length)];
    }
  }
  return id;
}

function sanitizeMusicForSave(music) {
  if (!music || typeof music !== 'object') return null;
  const id = String(music.id || '');
  if (!/^\d{1,20}$/.test(id)) return null;
  const start = Math.max(0, Math.floor(Number(music.start) || 0));
  let end = Math.floor(Number(music.end) || 0);
  if (!Number.isFinite(end) || end <= start) end = start + 30;
  end = Math.min(end, start + 300);
  return {
    id,
    name: String(music.name || '已选歌曲').slice(0, 60),
    artist: String(music.artist || '').slice(0, 60),
    album: String(music.album || '').slice(0, 60),
    pic_id: String(music.pic_id || '').replace(/[^0-9]/g, '').slice(0, 30),
    start,
    end,
    duration: Math.max(0, Math.floor(Number(music.duration) || 0))
  };
}

function parseSavedMusic(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = String(raw.id || '');
  if (!/^\d{1,20}$/.test(id)) return null;
  const start = Math.max(0, Math.floor(Number(raw.start) || 0));
  const end = Math.floor(Number(raw.end) || 0);
  if (!Number.isFinite(end) || end <= start) return null;
  return {
    id,
    name: typeof raw.name === 'string' && raw.name ? raw.name : '已选歌曲',
    artist: typeof raw.artist === 'string' ? raw.artist : '',
    album: typeof raw.album === 'string' ? raw.album : '',
    pic_id: typeof raw.pic_id === 'string' ? raw.pic_id.replace(/[^0-9]/g, '').slice(0, 30) : '',
    start,
    end,
    duration: Math.max(0, Math.floor(Number(raw.duration) || 0))
  };
}

export function getMusicCoverUrl(picId, songId = '') {
  let url = `${BACKEND_CONFIG.API_BASE}/music.php?action=cover&id=${encodeURIComponent(String(picId || ''))}`;
  const sid = String(songId || '').replace(/[^0-9]/g, '');
  if (sid) url += `&sid=${encodeURIComponent(sid)}`;
  return url;
}

export async function searchNeteaseMusic(keyword, limit = 8) {
  try {
    const response = await axios({
      url: `${BACKEND_CONFIG.API_BASE}/music.php?action=search&q=${encodeURIComponent(keyword)}&limit=${encodeURIComponent(limit)}`,
      method: 'GET',
      headers: { 'Cache-Control': 'no-cache' },
      timeout: 15000
    });
    if (!response.data || !response.data.success) {
      throw new Error((response.data && response.data.message) || '音乐搜索失败');
    }
    return Array.isArray(response.data.data) ? response.data.data : [];
  } catch (error) {
    const serverMessage = error.response && error.response.data && error.response.data.message;
    throw new Error(serverMessage || '音乐搜索失败，请稍后重试');
  }
}

export async function resolveMusicUrl(id) {
  try {
    const response = await axios({
      url: `${BACKEND_CONFIG.API_BASE}/music.php?action=url&id=${encodeURIComponent(String(id))}`,
      method: 'GET',
      headers: { 'Cache-Control': 'no-cache' },
      timeout: 25000
    });
    if (!response.data || !response.data.success || !response.data.data || !response.data.data.url) {
      throw new Error((response.data && response.data.message) || '音源解析失败');
    }
    return response.data.data;
  } catch (error) {
    const serverMessage = error.response && error.response.data && error.response.data.message;
    throw new Error(serverMessage || '音源解析失败，请稍后重试');
  }
}

export async function saveConfigToBackend(state) {
  const configPayload = {
    isFriend: state.isFriend,
    friendName: state.friendName,
    images: (Array.isArray(state.images) ? state.images : []).map(img => {
      return String(img).replace(/^data:image\/[a-z0-9.+-]+;base64,/i, '');
    }),
    selectedColor: 'random',
    bubbleStyle: sanitizeBubbleStyle(state.bubbleStyle),
    selectedFont: state.selectedFont || 'round',
    selectedAnimation: state.selectedAnimation || 'float',
    duration: state.duration,
    density: state.density || 'medium',
    floatTexts: state.floatTexts,
    theme: state.theme === 'christmas' ? 'christmas' : state.theme === 'newyear' ? 'newyear' : '',
    music: sanitizeMusicForSave(state.music)
  };
  const client = navigator.userAgent.substring(0, 200);

  // 每次分享生成全新 6 位 ID（服务端禁止覆盖，旧链接不受影响）
  const maxAttempts = 3;
  let lastError = null;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const shareId = generateShareId();
    try {
      const response = await requestWithRetry(
        `${BACKEND_CONFIG.API_BASE}/save.php`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json'
          },
          data: {
            id: shareId,
            config: configPayload,
            client
          }
        }
      );

      if (response.data.success) {
        showToast('保存成功', 'success');
        return shareId;
      }
      throw new Error('保存失败: ' + (response.data.message || '未知错误'));
    } catch (error) {
      lastError = error;
      // 短 ID 极小概率撞号：409 时换一个 ID 重试
      if (error.response && error.response.status === 409 && attempt < maxAttempts - 1) {
        continue;
      }
      break;
    }
  }

  console.error('云端保存失败:', lastError);
  const message = lastError && lastError.response && lastError.response.data && lastError.response.data.message
    ? lastError.response.data.message
    : (lastError ? lastError.message : '未知错误');
  showToast('保存失败：' + message, 'error');
  throw lastError;
}

export async function loadConfigFromBackend(shareId) {
  try {
    const response = await requestWithRetry(
      `${BACKEND_CONFIG.API_BASE}/load.php?id=${encodeURIComponent(shareId)}`,
      {
        method: 'GET',
        headers: {
          'Accept': 'application/json'
        }
      }
    );

    if (!response.data.success) {
      throw new Error(response.data.message || '配置不存在或已过期');
    }

    const configData = response.data.data;

    if (!configData || !configData.config || typeof configData.config !== 'object') {
      throw new Error('配置数据异常');
    }

    if (Date.now() > configData.expire) {
      showToast('分享链接已过期', 'error');
      return false;
    }

    const raw = configData.config;
    const images = Array.isArray(raw.images)
      ? raw.images
          .filter(img => typeof img === 'string' && img.length > 0)
          .map(img => (img.startsWith('data:') ? img : `data:image/jpeg;base64,${img}`))
      : [];

    return {
      isFriend: raw.isFriend === true,
      friendName: typeof raw.friendName === 'string' && raw.friendName ? raw.friendName : '亲爱的',
      images,
      selectedColor: typeof raw.selectedColor === 'string' ? raw.selectedColor : 'random',
      bubbleStyle: sanitizeBubbleStyle(raw.bubbleStyle),
      selectedFont: typeof raw.selectedFont === 'string' && raw.selectedFont ? raw.selectedFont : 'round',
      selectedAnimation: typeof raw.selectedAnimation === 'string' ? raw.selectedAnimation : 'float',
      duration: Number.isFinite(Number(raw.duration)) ? Number(raw.duration) : 4,
      density: typeof raw.density === 'string' ? raw.density : 'medium',
      floatTexts: Array.isArray(raw.floatTexts)
        ? raw.floatTexts.filter(text => typeof text === 'string').slice(0, 100)
        : [],
      theme: raw.theme === 'christmas' ? 'christmas' : raw.theme === 'newyear' ? 'newyear' : '',
      music: parseSavedMusic(raw.music),
      shareId,
      isSharedPlay: true,
      viewCount: configData.viewCount || 0
    };
  } catch (error) {
    console.error('云端加载失败:', error);
    const serverMessage = error.response && error.response.data && error.response.data.message;
    showToast('加载失败：' + (serverMessage || error.message), 'error');
    return false;
  }
}

export async function getPublicSettings() {
  try {
    const response = await axios({
      url: `${BACKEND_CONFIG.API_BASE}/settings.php`,
      method: 'GET',
      headers: { 'Cache-Control': 'no-cache' },
      timeout: 5000
    });
    if (response.data && response.data.success && response.data.data) {
      return response.data.data;
    }
  } catch (error) {
    console.warn('读取站点设置失败:', error.message);
  }
  return null;
}

export async function incrementViewCount(shareId) {
  try {
    await requestWithRetry(
      `${BACKEND_CONFIG.API_BASE}/stats.php`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        data: {
          id: shareId,
          action: 'view'
        }
      }
    );
  } catch (error) {
    console.error('统计更新失败:', error);
  }
}