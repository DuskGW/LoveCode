import { BACKEND_CONFIG } from './config.js?v=20261225';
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

export async function saveConfigToBackend(state) {
  const configPayload = {
    isFriend: state.isFriend,
    friendName: state.friendName,
    images: (Array.isArray(state.images) ? state.images : []).map(img => {
      return String(img).replace(/^data:image\/[a-z0-9.+-]+;base64,/i, '');
    }),
    selectedColor: state.selectedColor,
    selectedFont: state.selectedFont || 'round',
    selectedAnimation: state.selectedAnimation || 'float',
    duration: state.duration,
    density: state.density || 'medium',
    floatTexts: state.floatTexts,
    theme: state.theme === 'christmas' ? 'christmas' : ''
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
      selectedFont: typeof raw.selectedFont === 'string' && raw.selectedFont ? raw.selectedFont : 'round',
      selectedAnimation: typeof raw.selectedAnimation === 'string' ? raw.selectedAnimation : 'float',
      duration: Number.isFinite(Number(raw.duration)) ? Number(raw.duration) : 4,
      density: typeof raw.density === 'string' ? raw.density : 'medium',
      floatTexts: Array.isArray(raw.floatTexts)
        ? raw.floatTexts.filter(text => typeof text === 'string').slice(0, 100)
        : [],
      theme: raw.theme === 'christmas' ? 'christmas' : '',
      shareId,
      isSharedPlay: true,
      viewCount: configData.viewCount || 0
    };
  } catch (error) {
    console.error('云端加载失败:', error);
    showToast('加载失败：' + error.message, 'error');
    return false;
  }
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