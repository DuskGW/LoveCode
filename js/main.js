import { stateManager } from './state.js';
import { showToast, showLoading } from './ui.js';
import { saveConfigToBackend, loadConfigFromBackend, incrementViewCount, searchNeteaseMusic, resolveMusicUrl, getMusicCoverUrl, getPublicSettings } from './api.js?v=2026122805';
import { createImageCarousel, stopImageCarousel, startFloatAnimation, stopFloatAnimation, createAutoPlayGuide, pauseFloatAnimation, resumeFloatAnimation, isFloatPaused } from './animation.js?v=2026122805';
import { openTemplateModal, TEMPLATES } from './templates.js?v=2026122805';
import { BUBBLE_STYLES, ANIMATIONS, FONT_STYLES, DENSITY_OPTIONS, BACKEND_CONFIG, getBubblePalette, getBubbleColorVars, getBubbleStyle } from './config.js?v=2026122805';
import { initSnow } from './snow.js?v=2026122805';
import { startTextTree, stopTextTree, pauseTextTree, resumeTextTree, toggleTextTree, hitTestTextTree } from './text-tree.js?v=2026122805';
import { startNewYearScene, stopNewYearScene, pauseNewYearScene, resumeNewYearScene, toggleNewYearScene, hitTestNewYear, getNewYearCountdownInfo } from './newyear.js?v=2026122805';
import { ImageCompressor, createProgressIndicator, safeJsonParse, generateId, debounce, escapeHtml } from './utils.js?v=2026122805';

let isMusicPlaying = false;
let musicReady = false;
let snowCleanup = null;
let musicLoadToken = 0;
let activeMusicClip = null;
let musicSearchResults = [];
let musicSearchSeq = 0;
let musicResolveSeq = 0;
let musicSelectedDraft = null;
let musicPreviewAudio = null;
let musicPreviewPlaying = false;

const bgMusic = document.getElementById('background-music');
bgMusic.volume = 0.35;
bgMusic.loop = false;
bgMusic.addEventListener('timeupdate', enforceMusicClip);
bgMusic.addEventListener('ended', () => {
  if (activeMusicClip) {
    try { bgMusic.currentTime = activeMusicClip.start; } catch (e) {}
    if (isMusicPlaying) bgMusic.play().catch(() => {});
  }
});

const TOTAL_STAGES = 7;

const STAGE_INFO = {
  start:     { step: 1, label: '开始' },
  name:      { step: 1, label: '称呼' },
  image:     { step: 2, label: '背景' },
  music:     { step: 3, label: '音乐' },
  bubble:    { step: 4, label: '气泡' },
  font:      { step: 5, label: '字体' },
  animation: { step: 6, label: '动效' },
  density:   { step: 7, label: '密度' },
  speed:     { step: 7, label: '速度' },
  texts:     { step: 7, label: '祝福语' },
  complete:  { step: 7, label: '完成' }
};

const CHAT_STAGES = {
  START: 'start',
  NAME: 'name',
  IMAGE: 'image',
  MUSIC: 'music',
  BUBBLE: 'bubble',
  FONT: 'font',
  ANIMATION: 'animation',
  DENSITY: 'density',
  SPEED: 'speed',
  TEXTS: 'texts',
  COMPLETE: 'complete'
};

let currentChatStage = CHAT_STAGES.START;
let chatRawTexts = null;
const explicitChoices = { bubble: false, font: false, animation: false, density: false };
function resetExplicitChoices() {
  explicitChoices.bubble = false;
  explicitChoices.font = false;
  explicitChoices.animation = false;
  explicitChoices.density = false;
}

document.addEventListener('DOMContentLoaded', () => {
  tryCleanupOldStorage();
  setupGlobalErrorHandler();
  applyTheme(stateManager.get('theme') || '');
  applySiteSettings();

  const urlParams = new URLSearchParams(window.location.search);
  const shareId = urlParams.get('id');

  if (shareId) {
    showLoading(true);
    loadConfigFromBackend(shareId).then(config => {
      showLoading(false);
      if (config) {
        Object.keys(config).forEach(key => {
          stateManager.set(key, config[key]);
        });
        incrementViewCount(shareId);
        startPlay();
      }
    }).catch(() => {
      showLoading(false);
    });
  }
  
  initEventListeners();
});

function tryCleanupOldStorage() {
  try {
    const keysToCleanup = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && key.startsWith('blessing_') && key !== LOCAL_STORAGE_KEY) {
        keysToCleanup.push(key);
      }
    }
    keysToCleanup.forEach(key => localStorage.removeItem(key));

    const backupRaw = localStorage.getItem(LOCAL_STORAGE_KEY);
    if (backupRaw) {
      const backup = safeJsonParse(backupRaw);
      if (!backup || !backup._backupTime || Date.now() - backup._backupTime > BACKUP_EXPIRE_TIME) {
        localStorage.removeItem(LOCAL_STORAGE_KEY);
      }
    }
  } catch (e) {
    console.warn('清理旧数据失败:', e);
  }
}

function isNewYearTheme() {
  return stateManager.get('theme') === 'newyear';
}

// 节日主题只在各自限定入口（及由它生成并分享出去的链接）中启用
function applyTheme(theme) {
  const isXmas = theme === 'christmas';
  const isNewYear = theme === 'newyear';
  document.body.classList.toggle('christmas-mode', isXmas);
  document.body.classList.toggle('newyear-mode', isNewYear);
  const mark = document.getElementById('chat-xmas-mark');
  if (mark) mark.classList.toggle('hidden', !isXmas);
  const newYearMark = document.getElementById('chat-newyear-mark');
  if (newYearMark) newYearMark.classList.toggle('hidden', !isNewYear);
  if (isXmas) {
    if (!snowCleanup) snowCleanup = initSnow();
  } else {
    if (snowCleanup) {
      snowCleanup();
      snowCleanup = null;
    }
    stopTextTree();
  }
  if (!isNewYear) {
    stopNewYearScene();
  }
}

function updateNewYearBadge() {
  const badge = document.getElementById('play-newyear');
  if (!badge) return;
  const info = getNewYearCountdownInfo();
  badge.textContent = `🎆 ${info.text}`;
}

function applySiteSettings() {
  const shareId = new URLSearchParams(window.location.search).get('id');
  getPublicSettings().then(settings => {
    if (!settings) return;
    if (typeof settings.siteTitle === 'string' && settings.siteTitle.trim()) {
      document.title = settings.siteTitle.trim();
    }
    const xmasBtn = document.getElementById('btn-xmas');
    if (xmasBtn) xmasBtn.classList.toggle('hidden', settings.showChristmas === false);
    const newYearBtn = document.getElementById('btn-newyear');
    if (newYearBtn) newYearBtn.classList.toggle('hidden', settings.showNewYear === false);
    const announcement = document.getElementById('site-announcement');
    if (announcement) {
      const text = typeof settings.announcement === 'string' ? settings.announcement.trim() : '';
      if (text) {
        announcement.innerHTML = `<i class="fa fa-bullhorn" aria-hidden="true"></i><span>${escapeHtml(text)}</span>`;
        announcement.classList.remove('hidden');
      } else {
        announcement.classList.add('hidden');
      }
    }
    if (settings.maintenance === true && !shareId) {
      const overlay = document.getElementById('maintenance-overlay');
      const msg = document.getElementById('maintenance-message');
      if (msg) msg.textContent = (settings.maintenanceMessage || '').trim() || '站点正在维护升级，稍后再来看看吧。';
      if (overlay) overlay.classList.remove('hidden');
      document.body.classList.add('maintenance-mode');
    }
  });
}

function initEventListeners() {
  document.getElementById('btn-self').addEventListener('click', () => {
    stateManager.set('theme', '');
    applyTheme('');
    stateManager.set('isFriend', false);
    stateManager.set('friendName', '亲爱的');
    stateManager.set('selectedColor', 'random');
    openChatPanel();
    currentChatStage = CHAT_STAGES.IMAGE;
    showBotMessage('好的！接下来请上传背景图片，最多可以选5张，也可以跳过用默认背景哦~', CHAT_STAGES.IMAGE);
  });

  document.getElementById('btn-friend').addEventListener('click', () => {
    stateManager.set('theme', '');
    applyTheme('');
    stateManager.set('isFriend', true);
    stateManager.set('selectedColor', 'random');
    openChatPanel();
    currentChatStage = CHAT_STAGES.NAME;
    showBotMessage('好的！那请问你朋友的名字是什么呢？', CHAT_STAGES.NAME);
  });

  document.getElementById('btn-xmas').addEventListener('click', () => {
    stateManager.set('theme', 'christmas');
    stateManager.set('isFriend', true);
    stateManager.set('selectedColor', 'random');
    applyTheme('christmas');
    openChatPanel();
    currentChatStage = CHAT_STAGES.NAME;
    showBotMessage('🎄 圣诞快乐！这是圣诞限定入口，把节日祝福送给重要的人吧~ 先告诉我，这份祝福要送给谁呢？', CHAT_STAGES.NAME);
  });

  document.getElementById('btn-newyear').addEventListener('click', () => {
    stateManager.set('theme', 'newyear');
    stateManager.set('isFriend', true);
    stateManager.set('selectedColor', 'random');
    applyTheme('newyear');
    openChatPanel();
    currentChatStage = CHAT_STAGES.NAME;
    showBotMessage('🎆 元旦快乐！这是元旦限定入口，把新年祝福送给重要的人吧~ 先告诉我，这份祝福要送给谁呢？', CHAT_STAGES.NAME);
  });

  document.getElementById('chat-back').addEventListener('click', handleChatBack);
  document.getElementById('chat-send').addEventListener('click', handleChatSend);
  document.getElementById('chat-input').addEventListener('keypress', (e) => {
    if (e.key === 'Enter') {
      handleChatSend();
    }
  });

  document.getElementById('start-play').addEventListener('click', startPlay);
  document.getElementById('restart-btn').addEventListener('click', restart);

  document.getElementById('play-pause').addEventListener('click', togglePlayPause);
  const maintenanceRefresh = document.getElementById('maintenance-refresh');
  if (maintenanceRefresh) maintenanceRefresh.addEventListener('click', () => window.location.reload());
  document.getElementById('play-fullscreen').addEventListener('click', toggleFullscreen);
  document.getElementById('play-music').addEventListener('click', toggleBackgroundMusic);
  const treeToggleBtn = document.getElementById('play-tree-toggle');
  if (treeToggleBtn) {
    treeToggleBtn.addEventListener('click', () => {
      if (isNewYearTheme()) toggleNewYearScene();
      else toggleTextTree();
    });
  }
  const playControlsToggle = document.getElementById('play-controls-toggle');
  if (playControlsToggle) {
    playControlsToggle.addEventListener('click', () => {
      const controls = document.getElementById('play-controls');
      setPlayControlsExpanded(!(controls && controls.classList.contains('expanded')));
    });
  }
  const playAreaEl = document.getElementById('play-area');
  if (playAreaEl) {
    playAreaEl.addEventListener('click', (e) => {
      const path = typeof e.composedPath === 'function' ? e.composedPath() : [];
      const insideControls = path.some(node => node && node.id === 'play-controls')
        || !!(e.target && e.target.closest && e.target.closest('.play-controls'));
      if (!insideControls) setPlayControlsExpanded(false);
      const theme = stateManager.get('theme');
      if ((theme !== 'christmas' && theme !== 'newyear') || !stateManager.get('isPlaying')) return;
      if (insideControls || (e.target && e.target.closest && e.target.closest('button'))) return;
      if (theme === 'christmas') {
        if (hitTestTextTree(e.clientX, e.clientY)) toggleTextTree();
      } else if (hitTestNewYear(e.clientX, e.clientY)) {
        toggleNewYearScene();
      }
    });
  }
  document.getElementById('play-share').addEventListener('click', () => {
    showLoading(true);
    generateShareLink().finally(() => {
      showLoading(false);
      openShareSheet();
    });
  });
  document.getElementById('sheet-close').addEventListener('click', closeShareSheet);
  document.getElementById('share-sheet').addEventListener('click', (e) => {
    if (e.target.id === 'share-sheet') closeShareSheet();
  });
  document.getElementById('sheet-copy-btn').addEventListener('click', copyShareLink);
  document.getElementById('sheet-native-share').addEventListener('click', () => {
    const url = document.getElementById('sheet-share-link').value;
    if (navigator.share) {
      navigator.share({ title: 'LoveCode 祝福', text: '送你一份特别的祝福', url })
        .catch(() => {});
    }
  });
  document.getElementById('play-exit').addEventListener('click', () => {
    stopPlay();
    document.getElementById('control-panel').classList.add('hidden');
    document.getElementById('result-panel').classList.remove('hidden');
    renderResultSummary();
  });
  document.getElementById('generate-share').addEventListener('click', () => {
    showLoading(true);
    generateShareLink().finally(() => {
      showLoading(false);
    });
  });
  document.getElementById('copy-link').addEventListener('click', copyShareLink);

  document.getElementById('action-main-btn').addEventListener('click', toggleActionMenu);
  document.getElementById('home-button').addEventListener('click', () => {
    if (stateManager.get('isPlaying')) {
      stopPlay();
      document.getElementById('control-panel').classList.add('hidden');
      document.getElementById('result-panel').classList.remove('hidden');
      hideActionMenu();
      return;
    }
    restart();
    hideActionMenu();
  });
  document.getElementById('share-button').addEventListener('click', () => {
    if (stateManager.get('isPlaying')) {
      stopPlay();
    }
    document.getElementById('control-panel').classList.add('hidden');
    document.getElementById('result-panel').classList.remove('hidden');
    showLoading(true);
    generateShareLink().finally(() => {
      showLoading(false);
      hideActionMenu();
    });
  });
  
  document.getElementById('author-button').addEventListener('click', () => {
    window.open('https://github.com/DuskGW/LoveCode', '_blank');
    hideActionMenu();
  });
  document.getElementById('music-toggle').addEventListener('click', () => {
    toggleBackgroundMusic();
    hideActionMenu();
  });
}

function closeChatAudioPreview() {
  stopMusicPreview();
  if (musicPreviewAudio) {
    musicPreviewAudio.removeAttribute('src');
    try { musicPreviewAudio.load(); } catch (e) {}
    musicPreviewAudio = null;
  }
  musicResolveSeq++;
}

function openChatPanel() {
  chatRawTexts = null;
  resetExplicitChoices();
  document.getElementById('control-panel').classList.add('hidden');
  document.getElementById('chat-panel').classList.remove('hidden');
  document.getElementById('chat-input').value = '';
  updateStageIndicator(currentChatStage);
  updateChatBackButton(currentChatStage);
  const theme = stateManager.get('theme');
  const welcomeText = theme === 'newyear'
    ? '嗨~ 我是你的LoveCode小助手，元旦快乐呀 🎆 让我来帮你创建一份特别的元旦祝福吧！'
    : theme === 'christmas'
      ? '嗨~ 我是你的LoveCode小助手，圣诞快乐呀 🎄 让我来帮你创建一份特别的圣诞祝福吧！'
      : '嗨~ 我是你的LoveCode小助手，让我来帮你创建一份特别的祝福吧！';
  document.getElementById('chat-messages').innerHTML = `
    <div class="chat-message bot">
      <img src="images/robot.gif" alt="LoveCode小助手" class="message-avatar bot">
      <div class="message-content">
        <p>${welcomeText}</p>
      </div>
    </div>
  `;
  scrollChatToBottom();
}

function closeChatPanel() {
  closeChatAudioPreview();
  chatRawTexts = null;
  resetExplicitChoices();
  document.getElementById('chat-panel').classList.add('hidden');
  document.getElementById('control-panel').classList.remove('hidden');
  stateManager.set('theme', '');
  applyTheme('');
  currentChatStage = CHAT_STAGES.START;
}

function showBotMessage(message, nextStage = null) {
  const messagesContainer = document.getElementById('chat-messages');
  
  setTimeout(() => {
    const botMessage = document.createElement('div');
    botMessage.className = 'chat-message bot';
    botMessage.innerHTML = `
      <img src="images/robot.gif" alt="LoveCode小助手" class="message-avatar bot">
      <div class="message-content">
        <p>${escapeHtml(message)}</p>
      </div>
    `;
    messagesContainer.appendChild(botMessage);
    scrollChatToBottom();
    
    if (nextStage) {
      currentChatStage = nextStage;
      showStageOptions(nextStage);
    }
  }, 300);
}

function showUserMessage(message) {
  const messagesContainer = document.getElementById('chat-messages');
  
  const userMessage = document.createElement('div');
  userMessage.className = 'chat-message user';
  userMessage.innerHTML = `
    <div class="message-avatar user">
      <i class="fa fa-user"></i>
    </div>
    <div class="message-content">
      <p>${escapeHtml(message)}</p>
    </div>
  `;
  messagesContainer.appendChild(userMessage);
  scrollChatToBottom();
}

function scrollChatToBottom() {
  const messagesContainer = document.getElementById('chat-messages');
  messagesContainer.scrollTop = messagesContainer.scrollHeight;
}

function updateStageIndicator(stage) {
  const info = STAGE_INFO[stage] || STAGE_INFO.start;
  const badge = document.getElementById('step-badge');
  const fill = document.getElementById('progress-fill');
  if (badge) badge.textContent = `${info.step} / ${TOTAL_STAGES}`;
  if (fill) fill.style.width = `${(info.step / TOTAL_STAGES) * 100}%`;
}

function getPreviousChatStage(stage) {
  if (stage === CHAT_STAGES.NAME) return null;
  if (stage === CHAT_STAGES.IMAGE) {
    return stateManager.get('isFriend') ? CHAT_STAGES.NAME : null;
  }
  const order = [
    CHAT_STAGES.IMAGE,
    CHAT_STAGES.MUSIC,
    CHAT_STAGES.BUBBLE,
    CHAT_STAGES.FONT,
    CHAT_STAGES.ANIMATION,
    CHAT_STAGES.DENSITY,
    CHAT_STAGES.SPEED,
    CHAT_STAGES.TEXTS,
    CHAT_STAGES.COMPLETE
  ];
  const index = order.indexOf(stage);
  return index > 0 ? order[index - 1] : null;
}

function updateChatBackButton(stage) {
  const backBtn = document.getElementById('chat-back');
  if (!backBtn) return;
  const hasPrevious = Boolean(getPreviousChatStage(stage));
  const label = hasPrevious ? '上一步' : '返回';
  const text = backBtn.querySelector('span');
  if (text) text.textContent = label;
  backBtn.setAttribute('aria-label', hasPrevious ? '上一步' : '返回首页');
}

function handleChatBack() {
  const previousStage = getPreviousChatStage(currentChatStage);
  if (!previousStage) {
    closeChatPanel();
    return;
  }
  closeChatAudioPreview();
  currentChatStage = previousStage;
  showStageOptions(previousStage);
  if (previousStage === CHAT_STAGES.NAME) {
    const input = document.getElementById('chat-input');
    const savedName = stateManager.get('friendName');
    if (input && savedName && savedName !== '亲爱的') input.value = savedName;
  }
  showBotMessage('已回到上一步，可以重新选择~');
}

function showStageOptions(stage) {
  updateStageIndicator(stage);
  updateChatBackButton(stage);
  if (stage !== CHAT_STAGES.MUSIC) {
    closeChatAudioPreview();
  }
  const choicesContainer = document.getElementById('chat-choices');
  choicesContainer.innerHTML = '';
  document.getElementById('chat-input').style.display = 'none';
  document.getElementById('chat-send').style.display = 'none';

  switch (stage) {
    case CHAT_STAGES.NAME:
      document.getElementById('chat-input').style.display = 'block';
      document.getElementById('chat-send').style.display = 'flex';
      document.getElementById('chat-input').placeholder = '请输入朋友的名字';
      document.getElementById('chat-input').focus();
      break;

    case CHAT_STAGES.IMAGE:
      showImageUpload();
      break;

    case CHAT_STAGES.MUSIC:
      showMusicOptions();
      break;

    case CHAT_STAGES.BUBBLE:
      showBubbleStyleOptions();
      break;

    case CHAT_STAGES.FONT:
      showFontOptions();
      break;

    case CHAT_STAGES.ANIMATION:
      showAnimationOptions();
      break;

    case CHAT_STAGES.DENSITY:
      showDensityOptions();
      break;

    case CHAT_STAGES.SPEED:
      showSpeedSlider();
      break;

    case CHAT_STAGES.TEXTS:
      showTextsInput();
      break;

    case CHAT_STAGES.COMPLETE:
      choicesContainer.innerHTML = `
        <div class="complete-btn-container">
          <button class="complete-btn" data-action="goToResult">太棒了！点击完成创建</button>
        </div>
      `;
      break;
  }

  requestAnimationFrame(scrollChatToBottom);
}

function showImageUpload() {
  const choicesContainer = document.getElementById('chat-choices');
  
  choicesContainer.innerHTML = `
    <div class="chat-options-block">
      <label for="chat-image-upload" class="chat-image-upload">
        <i class="fa fa-cloud-upload"></i>
        <p>点击或拖拽图片到此处上传作为背景图轮播</p>
        <p class="chat-upload-sub">可选 · 最多 5 张图片，单张不超过 10MB</p>
        <input id="chat-image-upload" type="file" accept="image/*" multiple class="hidden">
      </label>
      <div id="chat-image-preview" class="chat-image-preview"></div>
      <button class="chat-choice w-full chat-action-spaced" data-action="confirmImageUpload" id="confirm-image-btn" disabled>确认上传并继续</button>
      <button type="button" class="chat-skip-btn" data-action="skipImageUpload">不用背景图，继续下一步</button>
    </div>
  `;

  const imageUpload = document.getElementById('chat-image-upload');
  imageUpload.addEventListener('change', async (e) => {
    await handleChatImageUpload(e.target.files);
  });

  const uploadArea = document.querySelector('label[for="chat-image-upload"]');
  uploadArea.addEventListener('dragover', (e) => {
    e.preventDefault();
    uploadArea.classList.add('dragover');
  });

  uploadArea.addEventListener('dragleave', () => {
    uploadArea.classList.remove('dragover');
  });

  uploadArea.addEventListener('drop', async (e) => {
    e.preventDefault();
    uploadArea.classList.remove('dragover');
    if (e.dataTransfer.files.length) {
      await handleChatImageUpload(e.dataTransfer.files);
    }
  });

  const existingImages = stateManager.get('images');
  if (existingImages.length > 0) {
    renderImagePreview();
  }
}

window.confirmImageUpload = function() {
  const images = stateManager.get('images');
  if (images.length > 0) {
    showUserMessage(`已上传 ${images.length} 张图片`);
    showBotMessage('图片上传完成！接下来选一首喜欢的音乐，截取最想放的片段吧~', CHAT_STAGES.MUSIC);
  }
};

window.skipImageUpload = function() {
  stateManager.set('images', []);
  stateManager.set('uploadedFileHashes', []);
  showUserMessage('这次不用背景图');
  showBotMessage('好呀，那就不放背景图，用默认渐变背景。接下来选一首喜欢的音乐，截取最想放的片段吧~', CHAT_STAGES.MUSIC);
};

function renderImagePreview() {
  const previewContainer = document.getElementById('chat-image-preview');
  previewContainer.innerHTML = '';
  const images = stateManager.get('images');
  
  images.forEach((image, index) => {
    const imageWrapper = document.createElement('div');
    imageWrapper.className = 'image-wrapper';
    imageWrapper.innerHTML = `
      <img src="${image}" alt="图片${index + 1}">
      <button class="image-delete-btn" data-action="deleteImage" data-index="${index}">
        <i class="fa fa-times"></i>
      </button>
    `;
    previewContainer.appendChild(imageWrapper);
  });
  
  const confirmBtn = document.getElementById('confirm-image-btn');
  if (images.length > 0) {
    confirmBtn.disabled = false;
    confirmBtn.classList.remove('opacity-50', 'cursor-not-allowed');
  } else {
    confirmBtn.disabled = true;
    confirmBtn.classList.add('opacity-50', 'cursor-not-allowed');
  }
}

window.deleteImage = function(index) {
  const images = [...stateManager.get('images')];
  const fileHashes = [...(stateManager.get('uploadedFileHashes') || [])];
  
  images.splice(index, 1);
  fileHashes.splice(index, 1);
  
  stateManager.set('images', images);
  stateManager.set('uploadedFileHashes', fileHashes);
  
  renderImagePreview();
  showToast('图片已删除', 'success');
}

async function handleChatImageUpload(files) {
  const currentImages = [...stateManager.get('images')];
  
  const existingFileHashes = stateManager.get('uploadedFileHashes') || [];
  let newFileHashes = [...existingFileHashes];

  if (currentImages.length + files.length > 5) {
    showToast('最多上传5张图片', 'error');
    return;
  }

  const progressIndicator = createProgressIndicator(document.body);
  let processedCount = 0;
  const totalFiles = Array.from(files).filter(f => f.type.startsWith('image/')).length;
  let newImagesAdded = 0;

  for (const file of files) {
    if (file.type.startsWith('image/')) {
      try {
        if (file.size > 10 * 1024 * 1024) {
          showToast('图片大小超过10MB限制', 'error');
          continue;
        }

        const fileHash = await calculateFileHash(file);
        
        if (newFileHashes.includes(fileHash)) {
          showToast(`"${file.name}" 已上传过，请勿重复上传`, 'warning');
          continue;
        }

        const dataUrl = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = (e) => resolve(e.target.result);
          reader.onerror = reject;
          reader.readAsDataURL(file);
        });

        const compressor = new ImageCompressor({
          maxWidth: 1200,
          maxHeight: 1200,
          maxSizeKB: 500
        });

        const compressedDataUrl = await compressor.compress(dataUrl, (progress) => {
          const overallProgress = Math.floor(
            (processedCount / totalFiles) * 100 + (progress / totalFiles)
          );
          progressIndicator.update(overallProgress);
        });

        currentImages.push(compressedDataUrl);
        stateManager.set('images', [...currentImages]);
        
        newFileHashes.push(fileHash);
        stateManager.set('uploadedFileHashes', newFileHashes);

        processedCount++;
        newImagesAdded++;
      } catch (error) {
        console.error('图片处理失败:', error);
        showToast('图片处理失败', 'error');
      }
    }
  }

  progressIndicator.update(100);
  setTimeout(() => progressIndicator.remove(), 500);

  if (newImagesAdded > 0) {
    renderImagePreview();
    showToast(`已成功上传 ${newImagesAdded} 张图片，可继续添加或删除`, 'success');
  }
}

async function calculateFileHash(file) {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      const arrayBuffer = e.target.result;
      const hash = simpleHash(arrayBuffer);
      resolve(hash);
    };
    reader.onerror = () => {
      resolve(`${file.name}_${file.size}_${file.lastModified}`);
    };
    reader.readAsArrayBuffer(file);
  });
}

function simpleHash(arrayBuffer) {
  const bytes = new Uint8Array(arrayBuffer);
  let hash = 0;
  for (let i = 0; i < bytes.length; i++) {
    hash = ((hash << 5) - hash) + bytes[i];
    hash = hash & hash;
  }
  return Math.abs(hash).toString(36);
}

function formatMusicTime(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function stopMusicPreview() {
  if (musicPreviewAudio) {
    musicPreviewAudio.pause();
  }
  musicPreviewPlaying = false;
  const btn = document.getElementById('music-preview-btn');
  if (btn) btn.innerHTML = '<i class="fa fa-play"></i> 试听片段';
}

function setMusicStatus(text, tone = '') {
  const statusEl = document.getElementById('music-status');
  if (!statusEl) return;
  if (!text) {
    statusEl.className = 'music-status hidden';
    statusEl.textContent = '';
    return;
  }
  statusEl.className = `music-status${tone ? ` is-${tone}` : ''}`;
  statusEl.textContent = text;
}

function showMusicOptions() {
  closeChatAudioPreview();
  musicSearchResults = [];
  musicSelectedDraft = null;
  musicSearchSeq++;

  const choicesContainer = document.getElementById('chat-choices');
  const hotKeywords = ['告白气球', '晴天', '小幸运', '起风了', '温柔'];
  choicesContainer.innerHTML = `
    <div class="chat-options-block music-panel">
      <p class="chat-option-hint">🎵 搜一首网易云音乐里的歌，再截取最想放的那一小段</p>
      <div class="music-search-row">
        <input id="music-search-input" class="music-search-input" type="search" placeholder="搜索歌名 / 歌手" autocomplete="off" enterkeyhint="search" aria-label="搜索音乐">
        <button id="music-search-btn" class="music-search-btn" type="button"><i class="fa fa-search"></i> 搜索</button>
      </div>
      <div class="music-hot" aria-label="热门搜索">
        ${hotKeywords.map(keyword => `<button type="button" class="music-hot-chip" data-keyword="${keyword}">${keyword}</button>`).join('')}
      </div>
      <div id="music-status" class="music-status hidden"></div>
      <div id="music-results" class="music-results"></div>
      <div id="music-editor" class="music-editor hidden"></div>
      <button id="music-confirm-btn" class="chat-choice w-full chat-action-spaced" type="button" disabled>用这首歌，继续下一步</button>
      <button id="music-skip-btn" class="music-skip-btn" type="button">不用音乐，继续下一步</button>
      <p class="music-source-note">音乐来自网易云音乐，会员歌曲会自动换源，仅用于个人祝福页试听与播放</p>
    </div>
  `;

  const input = document.getElementById('music-search-input');
  const searchBtn = document.getElementById('music-search-btn');
  searchBtn.addEventListener('click', () => searchMusicStage(input.value.trim()));
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      searchMusicStage(input.value.trim());
    }
  });
  document.querySelectorAll('.music-hot-chip').forEach(chip => {
    chip.addEventListener('click', () => {
      input.value = chip.dataset.keyword || '';
      searchMusicStage(input.value);
    });
  });
  document.getElementById('music-confirm-btn').addEventListener('click', confirmMusicSelection);
  document.getElementById('music-skip-btn').addEventListener('click', skipMusicSelection);

  // 进入这一步先展示一首热门歌，省得面对空白列表；搜索框随时可以换关键词
  searchMusicStage('告白气球', { silentInput: true });
}

async function searchMusicStage(keyword, options = {}) {
  if (!keyword) {
    showToast('请输入歌名或歌手', 'info');
    return;
  }

  const seq = ++musicSearchSeq;
  if (!options.silentInput) {
    const input = document.getElementById('music-search-input');
    if (input) input.value = keyword;
  }

  const searchBtn = document.getElementById('music-search-btn');
  if (searchBtn) searchBtn.disabled = true;
  setMusicStatus(options.silentInput ? '正在准备推荐歌曲…' : '正在搜索…', 'loading');

  try {
    const list = await searchNeteaseMusic(keyword, 8);
    if (seq !== musicSearchSeq) return;
    musicSearchResults = list;
    renderMusicResults(list);
    if (list.length === 0) {
      setMusicStatus('没有找到相关的歌，换个关键词试试', 'error');
    } else {
      setMusicStatus(`找到 ${list.length} 首，点一首试听并截取片段`, 'hint');
    }
  } catch (error) {
    if (seq !== musicSearchSeq) return;
    console.error('音乐搜索失败:', error);
    musicSearchResults = [];
    renderMusicResults([]);
    setMusicStatus(error.message || '搜索失败，请稍后重试', 'error');
  } finally {
    if (seq === musicSearchSeq && searchBtn) searchBtn.disabled = false;
  }
}

function renderMusicResults(list) {
  const resultsEl = document.getElementById('music-results');
  if (!resultsEl) return;
  resultsEl.innerHTML = '';

  list.forEach((song, index) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'music-result';
    button.dataset.index = String(index);
    const coverUrl = (song.pic_id || song.id) ? getMusicCoverUrl(song.pic_id || '', song.id) : '';
    button.innerHTML = `
      ${coverUrl ? `<img class="music-cover" src="${coverUrl}" alt="" loading="lazy">` : '<span class="music-cover music-cover-empty"><i class="fa fa-music"></i></span>'}
      <span class="music-result-meta">
        <span class="music-result-title">${escapeHtml(song.name || '未知歌曲')}</span>
        <span class="music-result-artist">${escapeHtml(song.artist || '未知歌手')}${song.album ? ` · ${escapeHtml(song.album)}` : ''}</span>
      </span>
      <i class="fa fa-check music-result-check" aria-hidden="true"></i>
    `;
    const coverImg = button.querySelector('img.music-cover');
    if (coverImg) {
      coverImg.addEventListener('error', () => {
        coverImg.style.display = 'none';
      }, { once: true });
    }
    button.addEventListener('click', () => selectMusicResult(index));
    resultsEl.appendChild(button);
  });
}

function updateMusicResultSelection(index) {
  document.querySelectorAll('.music-result').forEach((el, i) => {
    el.classList.toggle('selected', i === index);
  });
}

function renderMusicEditorLoading(song) {
  const editor = document.getElementById('music-editor');
  if (!editor) return;
  editor.classList.remove('hidden');
  const coverUrl = (song.pic_id || song.id) ? getMusicCoverUrl(song.pic_id || '', song.id) : '';
  editor.innerHTML = `
    <div class="music-now">
      ${coverUrl ? `<img class="music-now-cover" src="${coverUrl}" alt="">` : '<span class="music-now-cover music-cover-empty"><i class="fa fa-music"></i></span>'}
      <div class="music-now-meta">
        <div class="music-now-title">${escapeHtml(song.name || '未知歌曲')}</div>
        <div class="music-now-artist">${escapeHtml(song.artist || '未知歌手')}</div>
      </div>
    </div>
    <p class="music-editor-note"><i class="fa fa-spinner fa-spin"></i> 正在获取试听链接…</p>
  `;
  const confirmBtn = document.getElementById('music-confirm-btn');
  if (confirmBtn) confirmBtn.disabled = true;
}

function renderMusicEditorError(message) {
  const editor = document.getElementById('music-editor');
  if (!editor) return;
  const note = editor.querySelector('.music-editor-note');
  if (note) note.innerHTML = `<i class="fa fa-exclamation-circle"></i> ${escapeHtml(message)}`;
  const confirmBtn = document.getElementById('music-confirm-btn');
  if (confirmBtn) confirmBtn.disabled = true;
}

async function selectMusicResult(index) {
  const song = musicSearchResults[index];
  if (!song) return;

  closeChatAudioPreview();
  musicSelectedDraft = {
    ...song,
    start: 0,
    end: 30,
    totalDuration: 0,
    previewUrl: ''
  };
  updateMusicResultSelection(index);
  renderMusicEditorLoading(song);

  const seq = ++musicResolveSeq;
  try {
    const data = await resolveMusicUrl(song.id);
    if (seq !== musicResolveSeq || !musicSelectedDraft || musicSelectedDraft.id !== song.id) return;

    const audio = new Audio();
    audio.preload = 'metadata';
    musicPreviewAudio = audio;
    musicSelectedDraft.previewUrl = data.url;

    const fallbackDuration = data.size && data.br
      ? Math.max(5, Math.round(data.size * 8 / (data.br * 1000)))
      : 240;

    let settled = false;
    const finishLoading = (rawDuration, failed = false) => {
      if (settled || seq !== musicResolveSeq) return;
      settled = true;
      if (!musicSelectedDraft || musicSelectedDraft.id !== song.id) return;

      if (failed || (rawDuration !== fallbackDuration && (!Number.isFinite(rawDuration) || rawDuration <= 0))) {
        renderMusicEditorError('试听加载失败，换一首歌试试');
        return;
      }

      const total = Math.max(1, Math.floor(Number.isFinite(rawDuration) && rawDuration > 0 ? rawDuration : fallbackDuration));
      musicSelectedDraft.totalDuration = total;
      musicSelectedDraft.start = 0;
      musicSelectedDraft.end = Math.min(30, total);
      renderMusicEditorReady(song);
    };

    audio.addEventListener('loadedmetadata', () => finishLoading(audio.duration), { once: true });
    audio.addEventListener('error', () => finishLoading(0, true), { once: true });
    audio.src = data.url;
    audio.load();
    setTimeout(() => finishLoading(fallbackDuration), 6000);
  } catch (error) {
    if (seq !== musicResolveSeq) return;
    console.error('获取试听链接失败:', error);
    renderMusicEditorError(error.message || '这首歌暂时没有可用音源，换一首试试');
  }
}

function renderMusicEditorReady(song) {
  const draft = musicSelectedDraft;
  const editor = document.getElementById('music-editor');
  if (!draft || !editor) return;

  const total = Math.max(1, Math.floor(draft.totalDuration));
  const minClip = Math.min(5, total);
  draft.start = Math.max(0, Math.min(Math.floor(draft.start), total - minClip));
  draft.end = Math.max(draft.start + minClip, Math.min(Math.floor(draft.end), total));
  const coverUrl = (song.pic_id || song.id) ? getMusicCoverUrl(song.pic_id || '', song.id) : '';

  editor.innerHTML = `
    <div class="music-now">
      ${coverUrl ? `<img class="music-now-cover" src="${coverUrl}" alt="">` : '<span class="music-now-cover music-cover-empty"><i class="fa fa-music"></i></span>'}
      <div class="music-now-meta">
        <div class="music-now-title">${escapeHtml(song.name || '未知歌曲')}</div>
        <div class="music-now-artist">${escapeHtml(song.artist || '未知歌手')} · 全长 ${formatMusicTime(total)}</div>
      </div>
    </div>
    <div class="music-clip-box">
      <div class="music-clip-head">
        <span><i class="fa fa-scissors"></i> 截取片段</span>
        <strong id="music-clip-range-label"></strong>
      </div>
      <div class="music-slider-group">
        <div class="music-slider-label"><span>开始时间</span><span id="music-start-label"></span></div>
        <input type="range" id="music-start-range" class="chat-speed-slider music-range" min="0" max="0" step="1" aria-label="片段开始时间">
      </div>
      <div class="music-slider-group">
        <div class="music-slider-label"><span>结束时间</span><span id="music-end-label"></span></div>
        <input type="range" id="music-end-range" class="chat-speed-slider music-range" min="0" max="${total}" step="1" aria-label="片段结束时间">
      </div>
    </div>
    <div class="music-preview-row">
      <button type="button" id="music-preview-btn" class="music-preview-btn"><i class="fa fa-play"></i> 试听片段</button>
      <span class="music-preview-hint">试听只会播放选中的一段</span>
    </div>
  `;

  const startRange = document.getElementById('music-start-range');
  const endRange = document.getElementById('music-end-range');

  const applyClipChange = (restartPlayback) => {
    if (draft.end > total) draft.end = total;
    if (draft.end < draft.start + minClip) draft.end = Math.min(total, draft.start + minClip);
    updateMusicClipUI(total, minClip);
    if (restartPlayback && musicPreviewAudio) {
      try { musicPreviewAudio.currentTime = draft.start; } catch (e) {}
    }
  };

  startRange.addEventListener('input', () => {
    const value = Math.max(0, Math.floor(Number(startRange.value) || 0));
    draft.start = Math.min(value, Math.max(0, total - minClip));
    if (draft.end < draft.start + minClip) {
      draft.end = Math.min(total, draft.start + minClip);
    }
    applyClipChange(true);
  });

  endRange.addEventListener('input', () => {
    const minEnd = Math.min(total, draft.start + minClip);
    const value = Math.max(minEnd, Math.floor(Number(endRange.value) || 0));
    draft.end = Math.min(total, value);
    applyClipChange(true);
  });

  document.getElementById('music-preview-btn').addEventListener('click', toggleMusicPreview);

  if (musicPreviewAudio) {
    musicPreviewAudio.addEventListener('timeupdate', () => {
      if (!musicPreviewAudio || musicPreviewAudio.paused || !musicSelectedDraft) return;
      const currentDraft = musicSelectedDraft;
      if (musicPreviewAudio.currentTime >= currentDraft.end - 0.05) {
        musicPreviewAudio.pause();
        try { musicPreviewAudio.currentTime = currentDraft.start; } catch (e) {}
        musicPreviewPlaying = false;
        const btn = document.getElementById('music-preview-btn');
        if (btn) btn.innerHTML = '<i class="fa fa-play"></i> 试听片段';
      }
    });
    musicPreviewAudio.addEventListener('ended', () => {
      musicPreviewPlaying = false;
      const btn = document.getElementById('music-preview-btn');
      if (btn) btn.innerHTML = '<i class="fa fa-play"></i> 试听片段';
    });
  }

  updateMusicClipUI(total, minClip);
  const confirmBtn = document.getElementById('music-confirm-btn');
  if (confirmBtn) confirmBtn.disabled = false;
}

function updateMusicClipUI(total, minClip) {
  const draft = musicSelectedDraft;
  if (!draft) return;
  const startRange = document.getElementById('music-start-range');
  const endRange = document.getElementById('music-end-range');
  if (startRange) {
    startRange.max = String(Math.max(0, total - minClip));
    startRange.value = String(draft.start);
  }
  if (endRange) {
    endRange.min = String(Math.min(total, draft.start + minClip));
    endRange.max = String(total);
    endRange.value = String(draft.end);
  }
  const startLabel = document.getElementById('music-start-label');
  const endLabel = document.getElementById('music-end-label');
  const rangeLabel = document.getElementById('music-clip-range-label');
  if (startLabel) startLabel.textContent = formatMusicTime(draft.start);
  if (endLabel) endLabel.textContent = formatMusicTime(draft.end);
  if (rangeLabel) rangeLabel.textContent = `${formatMusicTime(draft.start)} – ${formatMusicTime(draft.end)} · ${Math.max(1, Math.round(draft.end - draft.start))} 秒`;
}

function toggleMusicPreview() {
  const draft = musicSelectedDraft;
  const audio = musicPreviewAudio;
  if (!draft || !audio) return;

  if (!audio.paused) {
    audio.pause();
    musicPreviewPlaying = false;
    const btn = document.getElementById('music-preview-btn');
    if (btn) btn.innerHTML = '<i class="fa fa-play"></i> 试听片段';
    return;
  }

  try { audio.currentTime = draft.start; } catch (e) {}
  const btn = document.getElementById('music-preview-btn');
  audio.play().then(() => {
    musicPreviewPlaying = true;
    if (btn) btn.innerHTML = '<i class="fa fa-pause"></i> 暂停试听';
  }).catch(() => {
    musicPreviewPlaying = false;
    if (btn) btn.innerHTML = '<i class="fa fa-play"></i> 试听片段';
    showToast('试听加载失败，换一首试试', 'warning');
  });
}

function confirmMusicSelection() {
  const draft = musicSelectedDraft;
  if (!draft || !draft.id) {
    showToast('先搜索并选择一首歌', 'warning');
    return;
  }
  if (!draft.previewUrl) {
    showToast('这首歌的试听还没准备好，稍等一下', 'warning');
    return;
  }
  if (!(draft.end - draft.start >= 1)) {
    showToast('片段太短了，拉长一点吧', 'warning');
    return;
  }

  const music = {
    id: String(draft.id),
    name: draft.name || '已选歌曲',
    artist: draft.artist || '',
    album: draft.album || '',
    pic_id: draft.pic_id || '',
    start: Math.round(draft.start),
    end: Math.round(draft.end),
    duration: Math.round(draft.totalDuration || 0)
  };

  closeChatAudioPreview();
  musicSelectedDraft = null;
  stateManager.set('music', music);

  showUserMessage(`选择音乐：《${music.name}》${music.artist ? ` - ${music.artist}` : ''}（${formatMusicTime(music.start)} - ${formatMusicTime(music.end)}）`);
  showBotMessage('音乐选好啦！接下来选一种飘字的气泡样式吧~', CHAT_STAGES.BUBBLE);
}

function skipMusicSelection() {
  closeChatAudioPreview();
  musicSelectedDraft = null;
  musicSearchSeq++;
  stateManager.set('music', null);
  updateMusicUI(false);
  showUserMessage('这次不加背景音乐');
  showBotMessage('好呀，那就不放音乐，接下来选一种飘字的气泡样式吧~', CHAT_STAGES.BUBBLE);
}

function showBubbleStyleOptions() {
  const choicesContainer = document.getElementById('chat-choices');
  const theme = stateManager.get('theme');
  const isXmas = theme === 'christmas';
  const isNewYear = theme === 'newyear';
  const currentStyle = getBubbleStyle(stateManager.get('bubbleStyle'));
  const palette = getBubblePalette(stateManager.get('theme'));
  const sampleText = '想你啦';

  const cards = BUBBLE_STYLES.map(style => {
    const sampleColor = palette[Math.floor(Math.random() * palette.length)] || { color: '#FFB7C5' };
    const vars = getBubbleColorVars(sampleColor);
    return `
      <button
        type="button"
        class="bubble-style-card ${explicitChoices.bubble && style.value === currentStyle.value ? 'selected' : ''}"
        data-bubble-style="${style.value}"
        data-action="selectBubbleStyle"
        data-value="${style.value}"
      >
        <span class="bubble-style-preview">
          <span class="bubble-sample bubble-sample-${style.value}" style="--bubble-color: ${vars.color}; --bubble-rgb: ${vars.rgb}; --bubble-accent-rgb: ${vars.accentRgb}; --bubble-ink: ${vars.ink};">${sampleText}</span>
        </span>
        <span class="bubble-style-meta">
          <span class="bubble-style-name">${style.name}</span>
          <span class="bubble-style-desc">${style.desc}</span>
        </span>
        <i class="fa fa-check bubble-style-check" aria-hidden="true"></i>
      </button>
    `;
  }).join('');

  const promptText = isXmas
    ? '🎄 选一种气泡样式，颜色会自动从全部颜色里随机'
    : isNewYear
      ? '🎆 选一种气泡样式，颜色会自动从全部颜色里随机'
      : '✨ 选一种气泡样式，颜色会自动随机';

  choicesContainer.innerHTML = `
    <div class="chat-options-block">
      <p class="chat-option-hint">${promptText}</p>
      <div class="bubble-style-options">${cards}</div>
    </div>
  `;
}

window.selectBubbleStyle = function(styleValue) {
  const style = getBubbleStyle(styleValue);
  explicitChoices.bubble = true;
  stateManager.set('bubbleStyle', style.value);
  stateManager.set('selectedColor', 'random');
  document.querySelectorAll('.bubble-style-card').forEach(el => {
    el.classList.toggle('selected', el.dataset.bubbleStyle === style.value);
  });

  showUserMessage(`气泡样式：${style.name}`);
  showBotMessage('气泡选好啦！颜色会自动随机～接下来选择飘字的字体风格~', CHAT_STAGES.FONT);
};

function showFontOptions() {
  const choicesContainer = document.getElementById('chat-choices');
  const selectedFont = stateManager.get('selectedFont');

  choicesContainer.innerHTML = `
    <div class="chat-options-block">
      <p class="chat-option-hint">✒️ 选一种喜欢的字体风格</p>
      <div class="font-options">
        ${FONT_STYLES.map(font => `
          <div
            class="font-option ${explicitChoices.font && font.value === selectedFont ? 'selected' : ''}"
            data-font="${font.value}"
            data-action="selectFont"
            data-value="${font.value}"
          >
            <span class="font-option-name ${font.className}">${font.name}</span>
            <span class="font-option-desc">${font.preview}</span>
          </div>
        `).join('')}
      </div>
    </div>
  `;
}

window.selectFont = function(font) {
  explicitChoices.font = true;
  stateManager.set('selectedFont', font);
  document.querySelectorAll('.font-option').forEach(el => el.classList.remove('selected'));
  document.querySelector(`[data-font="${font}"]`)?.classList.add('selected');

  showUserMessage(FONT_STYLES.find(f => f.value === font)?.name || '清新圆体');
  showBotMessage('字体真好看！接下来选择飘字的动画效果~', CHAT_STAGES.ANIMATION);
};

function showAnimationOptions() {
  const choicesContainer = document.getElementById('chat-choices');
  const selectedAnimation = stateManager.get('selectedAnimation');
  
  choicesContainer.innerHTML = `
    <div class="chat-options-block">
      <p class="chat-option-hint">选择动画效果</p>
      <div class="chat-animation-options">
        ${ANIMATIONS.map(anim => `
          <div 
            class="chat-animation-option ${explicitChoices.animation && anim.value === selectedAnimation ? 'selected' : ''}" 
            data-animation="${anim.value}"
            data-action="selectAnimation"
            data-value="${anim.value}"
          >
            <i class="fa ${getAnimationIcon(anim.value)} mr-1"></i>${anim.name}
          </div>
        `).join('')}
      </div>
    </div>
  `;
}

function getAnimationIcon(type) {
  const icons = {
    float: 'fa-arrow-up',
    fall: 'fa-arrow-down'
  };
  return icons[type] || 'fa-circle';
}

window.selectAnimation = function(animation) {
  explicitChoices.animation = true;
  stateManager.set('selectedAnimation', animation);
  document.querySelectorAll('.chat-animation-option').forEach(el => el.classList.remove('selected'));
  document.querySelector(`[data-animation="${animation}"]`)?.classList.add('selected');

  showUserMessage(ANIMATIONS.find(a => a.value === animation)?.name || '飘升');
  showBotMessage('动画效果很棒！接下来选择飘字的密度~', CHAT_STAGES.DENSITY);
};

function showDensityOptions() {
  const choicesContainer = document.getElementById('chat-choices');
  const selectedDensity = stateManager.get('density');
  
  choicesContainer.innerHTML = `
    <div class="chat-options-block">
      <p class="chat-option-hint">选择飘字密度</p>
      <div class="chat-density-options">
        ${DENSITY_OPTIONS.map(density => `
          <div 
            class="chat-density-option ${explicitChoices.density && density.value === selectedDensity ? 'selected' : ''}" 
            data-density="${density.value}"
            data-action="selectDensity"
            data-value="${density.value}"
          >
            ${density.name}
          </div>
        `).join('')}
      </div>
    </div>
  `;
}

window.selectDensity = function(density) {
  explicitChoices.density = true;
  stateManager.set('density', density);
  document.querySelectorAll('.chat-density-option').forEach(el => el.classList.remove('selected'));
  document.querySelector(`[data-density="${density}"]`).classList.add('selected');
  
  showUserMessage(DENSITY_OPTIONS.find(d => d.value === density)?.name || '适中');
  showBotMessage('密度选好了！接下来调整飘动速度~', CHAT_STAGES.SPEED);
};

function showSpeedSlider() {
  const choicesContainer = document.getElementById('chat-choices');
  
  choicesContainer.innerHTML = `
    <div class="chat-options-block">
      <p class="chat-option-hint">调整飘动速度</p>
      <input 
        type="range" 
        id="chat-speed-slider" 
        min="1" 
        max="8" 
        value="4" 
        class="chat-speed-slider"
      />
      <div class="chat-speed-label">
        <span>快</span>
        <span>当前: ${getSpeedLabel(4)}</span>
        <span>慢</span>
      </div>
      <button class="chat-choice w-full chat-action-spaced" data-action="confirmSpeed">确认速度</button>
    </div>
  `;

  const slider = document.getElementById('chat-speed-slider');
  const label = document.querySelector('.chat-speed-label span:nth-child(2)');
  
  slider.addEventListener('input', (e) => {
    const value = parseInt(e.target.value);
    stateManager.set('duration', value);
    label.textContent = `当前: ${getSpeedLabel(value)}`;
  });
}

function getSpeedLabel(value) {
  const labels = {
    1: '极快',
    2: '快速',
    3: '较快',
    4: '适中',
    5: '较慢',
    6: '慢速',
    7: '很慢',
    8: '极慢'
  };
  return labels[value] || '适中';
}

window.confirmSpeed = function() {
  const duration = stateManager.get('duration');
  showUserMessage(getSpeedLabel(duration));
  showBotMessage('速度调整完成！最后一步，输入飘字内容~', CHAT_STAGES.TEXTS);
};

function showTextsInput() {
  const choicesContainer = document.getElementById('chat-choices');
  const theme = stateManager.get('theme');
  const isXmas = theme === 'christmas';
  const isNewYear = theme === 'newyear';
  const hintText = isXmas
    ? '已为你套用「温馨圣诞」模板，可直接修改，或点下方按钮切换其他圣诞模板 🎄'
    : isNewYear
      ? '已为你套用「跨年烟花」模板，可直接修改，或点下方按钮切换其他元旦模板 🎆'
      : '输入飘字内容（每行一条，已放 10 条常用语，可点下方按钮换整套模板）';
  const defaultTexts = isXmas
    ? TEMPLATES.christmas.items[0].content
    : isNewYear
      ? TEMPLATES.newyear.items[0].content
      : `记得好好吃饭哦
早点休息喔
别熬夜啦
要注意身体
不开心可以找我呀
你已经很棒了
我一直都在你身边
我想你了
今天也要好好爱自己
你值得被爱`;
  const templateBtnText = isXmas ? '🎄 切换圣诞模板' : isNewYear ? '🎆 切换元旦模板' : '📖 选择其他模板';
  const initialTexts = Array.isArray(chatRawTexts) && chatRawTexts.length
    ? chatRawTexts.join('\n')
    : defaultTexts;

  choicesContainer.innerHTML = `
    <div class="chat-options-block">
      <p class="chat-option-hint">${hintText}</p>
      <textarea 
        id="chat-texts" 
        class="chat-textarea"
        placeholder="每行一条祝福内容，名字会自动添加在前面"
      >${escapeHtml(initialTexts)}</textarea>
      <div class="chat-inline-actions">
        <button class="chat-choice template-btn" data-action="openTemplate">${templateBtnText}</button>
      </div>
      <button class="chat-choice w-full chat-action-spaced" data-action="confirmTexts">确认内容</button>
    </div>
  `;

  const textarea = document.getElementById('chat-texts');
  if (textarea) {
    textarea.addEventListener('input', () => {
      chatRawTexts = textarea.value.split('\n');
    });
  }
}

window.openTemplate = function() {
  const textarea = document.getElementById('chat-texts');
  const theme = stateManager.get('theme');
  openTemplateModal((content) => {
    textarea.value = content;
    chatRawTexts = content.split('\n');
  }, { theme: theme === 'christmas' || theme === 'newyear' ? theme : '' });
};

window.confirmTexts = function() {
  const textarea = document.getElementById('chat-texts');
  const friendName = stateManager.get('friendName');
  const lines = textarea.value.split('\n').map(text => text.trim()).filter(text => text.length > 0);
  chatRawTexts = lines;
  
  if (lines.length === 0) {
    showToast('请至少输入一条飘字内容', 'error');
    return;
  }
  
  const floatTexts = lines.map(line => {
    if (line.includes('{name}')) {
      return line.replace(/{name}/g, friendName);
    } else {
      return `${friendName}${line}`;
    }
  });
  
  stateManager.set('floatTexts', floatTexts);
  showUserMessage(`已输入 ${floatTexts.length} 条祝福`);
  showBotMessage('所有配置都完成啦！点击下方按钮完成创建~', CHAT_STAGES.COMPLETE);
};

window.goToResult = function() {
  closeChatAudioPreview();
  document.getElementById('chat-panel').classList.add('hidden');
  document.getElementById('result-panel').classList.remove('hidden');
  renderResultSummary();
};

function renderResultSummary() {
  const box = document.getElementById('result-summary');
  if (!box) return;
  const bubbleStyle = getBubbleStyle(stateManager.get('bubbleStyle'));
  const font = FONT_STYLES.find(f => f.value === stateManager.get('selectedFont'));
  const anim = ANIMATIONS.find(a => a.value === stateManager.get('selectedAnimation'));
  const density = DENSITY_OPTIONS.find(d => d.value === stateManager.get('density'));
  const count = (stateManager.get('floatTexts') || []).length;
  const imageCount = (stateManager.get('images') || []).length;
  const music = stateManager.get('music');
  const musicValue = isValidMusicConfig(music)
    ? `${music.name || '已选歌曲'}（${formatMusicTime(music.start)}-${formatMusicTime(music.end)}）`
    : '未选择';

  const items = [
    { icon: 'fa-heart', label: '祝福对象', value: stateManager.get('friendName') || '亲爱的' },
    { icon: 'fa-picture-o', label: '背景照片', value: imageCount > 0 ? `${imageCount} 张` : '默认背景' },
    { icon: 'fa-music', label: '背景音乐', value: musicValue },
    { icon: 'fa-comment-o', label: '气泡样式', value: bubbleStyle.name },
    { icon: 'fa-font', label: '字体', value: font?.name || '清新圆体' },
    { icon: 'fa-magic', label: '动画', value: anim?.name || '飘升' },
    { icon: 'fa-comments', label: '祝福语', value: `${count} 条` }
  ];

  box.innerHTML = `
    <div class="summary-grid">
      ${items.map(item => `
        <div class="summary-item">
          <i class="fa ${item.icon}"></i>
          <span class="summary-label">${item.label}</span>
          <strong class="summary-value">${escapeHtml(item.value)}</strong>
        </div>
      `).join('')}
    </div>
  `;
}

function handleChatSend() {
  const input = document.getElementById('chat-input');
  const value = input.value.trim();
  
  if (!value) return;
  
  input.value = '';
  showUserMessage(value);
  
  switch (currentChatStage) {
    case CHAT_STAGES.NAME:
      if (value.length > 0 && value.length <= 20) {
        stateManager.set('friendName', value);
        showBotMessage(`好的，祝福将送给 ${value}！接下来请上传背景图片，最多可以选5张，也可以跳过用默认背景哦~`, CHAT_STAGES.IMAGE);
      } else {
        showBotMessage('名字需要在1-20个字符之间哦，请重新输入~');
      }
      break;
  }
}

function toggleActionMenu() {
  const subContainer = document.getElementById('action-sub-container');
  subContainer.classList.toggle('show');
}

function hideActionMenu() {
  document.getElementById('action-sub-container').classList.remove('show');
}

function isValidMusicConfig(music) {
  if (!music || typeof music !== 'object') return false;
  if (!/^\d{1,20}$/.test(String(music.id || ''))) return false;
  const start = Number(music.start);
  const end = Number(music.end);
  return Number.isFinite(start) && Number.isFinite(end) && end > start;
}

function getMusicClip(music) {
  let start = Math.max(0, Number(music.start) || 0);
  let end = Number(music.end) || 0;
  if (!Number.isFinite(end) || end <= start) end = start + 30;
  return { start, end };
}

function updateMusicUI(playing) {
  const actionIcon = document.querySelector('#music-toggle i');
  const actionBtn = document.getElementById('music-toggle');
  const playIcon = document.querySelector('#play-music i');
  const playBtn = document.getElementById('play-music');
  const hasMusic = isValidMusicConfig(stateManager.get('music'));
  if (actionBtn) actionBtn.style.display = hasMusic ? '' : 'none';
  if (playBtn) playBtn.style.display = hasMusic ? '' : 'none';

  if (playing) {
    if (actionIcon) actionIcon.className = 'fa fa-pause text-primary text-xl';
    if (actionBtn) actionBtn.classList.add('music-pulse');
    if (playIcon) playIcon.className = 'fa fa-pause';
    if (playBtn) {
      playBtn.title = '暂停音乐';
      playBtn.setAttribute('aria-label', '暂停音乐');
    }
  } else {
    if (actionIcon) actionIcon.className = 'fa fa-music text-primary text-xl';
    if (actionBtn) actionBtn.classList.remove('music-pulse');
    if (playIcon) playIcon.className = 'fa fa-music';
    if (playBtn) {
      playBtn.title = '播放音乐';
      playBtn.setAttribute('aria-label', '播放音乐');
    }
  }
  isMusicPlaying = playing;
}

function resetBackgroundMusic() {
  musicLoadToken++;
  musicReady = false;
  activeMusicClip = null;
  bgMusic.pause();
  bgMusic.removeAttribute('src');
  try { bgMusic.load(); } catch (e) {}
  updateMusicUI(false);
}

function loadAudioTrack(url, startTime) {
  return new Promise((resolve, reject) => {
    let timer = null;
    const cleanup = () => {
      bgMusic.removeEventListener('loadedmetadata', onLoaded);
      bgMusic.removeEventListener('error', onError);
      if (timer) clearTimeout(timer);
    };
    const onLoaded = () => {
      cleanup();
      try {
        const maxStart = Number.isFinite(bgMusic.duration) ? Math.max(0, bgMusic.duration - 0.2) : startTime;
        bgMusic.currentTime = Math.min(Math.max(0, startTime), maxStart);
      } catch (e) {}
      resolve();
    };
    const onError = () => {
      cleanup();
      reject(new Error('音频加载失败'));
    };

    bgMusic.addEventListener('loadedmetadata', onLoaded, { once: true });
    bgMusic.addEventListener('error', onError, { once: true });
    timer = setTimeout(() => {
      cleanup();
      reject(new Error('音频加载超时'));
    }, 12000);

    bgMusic.src = url;
    bgMusic.load();
  });
}

function enforceMusicClip() {
  if (!activeMusicClip || !bgMusic.src || bgMusic.paused) return;
  if (!Number.isFinite(bgMusic.currentTime)) return;
  const { start, end } = activeMusicClip;
  if (bgMusic.currentTime >= end || bgMusic.currentTime < start - 0.6) {
    try { bgMusic.currentTime = start; } catch (e) {}
    if (isMusicPlaying) {
      bgMusic.play().catch(() => {});
    }
  }
}

async function playSelectedMusic() {
  const music = stateManager.get('music');
  if (!isValidMusicConfig(music)) {
    updateMusicUI(false);
    return false;
  }

  const token = ++musicLoadToken;
  musicReady = false;
  activeMusicClip = getMusicClip(music);

  try {
    const data = await resolveMusicUrl(String(music.id));
    if (token !== musicLoadToken) return false;
    if (!data || !data.url) throw new Error('没有可用音源');
    await loadAudioTrack(data.url, activeMusicClip.start);
    if (token !== musicLoadToken) return false;
    musicReady = true;
    return await tryPlayMusic({ silent: false });
  } catch (error) {
    if (token !== musicLoadToken) return false;
    console.error('背景音乐加载失败:', error);
    updateMusicUI(false);
    showToast('背景音乐加载失败，可以继续观看或稍后再试', 'warning');
    return false;
  }
}

async function tryPlayMusic(options = {}) {
  const music = stateManager.get('music');
  if (!isValidMusicConfig(music)) {
    updateMusicUI(false);
    if (!options.silent) showToast('这次祝福没有选择音乐', 'info');
    return false;
  }
  if (!musicReady) {
    return playSelectedMusic();
  }

  try {
    await bgMusic.play();
    updateMusicUI(true);
    if (!options.silent) showToast('背景音乐已播放', 'success');
    return true;
  } catch (error) {
    updateMusicUI(false);
    if (!options.silent) {
      showToast('点一下页面就能播放音乐', 'warning');
      document.body.addEventListener('click', () => {
        if (!isMusicPlaying && stateManager.get('isPlaying')) {
          tryPlayMusic({ silent: true });
        }
      }, { once: true });
    }
    return false;
  }
}

function toggleBackgroundMusic() {
  if (!isValidMusicConfig(stateManager.get('music'))) {
    showToast('这次祝福没有选择音乐', 'info');
    return;
  }
  if (isMusicPlaying) {
    bgMusic.pause();
    updateMusicUI(false);
    showToast('背景音乐已暂停', 'info');
  } else {
    tryPlayMusic();
  }
}

function startPlay() {
  stateManager.set('isPlaying', true);
  applyTheme(stateManager.get('theme'));
  if (isNewYearTheme()) updateNewYearBadge();
  resetBackgroundMusic();
  const playArea = document.getElementById('play-area');
  playArea.classList.remove('hidden');
  document.getElementById('control-panel').classList.add('hidden');
  document.getElementById('result-panel').classList.add('hidden');
  document.getElementById('action-container').classList.add('hidden');
  setPlayControlsExpanded(false);
  updatePlayPauseUI(false);

  const playImages = Array.isArray(stateManager.get('images')) ? stateManager.get('images') : [];
  playArea.classList.toggle('no-images', playImages.length === 0);
  createImageCarousel(playImages, stateManager.get('duration'));

  const startExperience = () => {
    playSelectedMusic();
    startFloatAnimation(stateManager.getAll());
    const theme = stateManager.get('theme');
    if (theme === 'christmas') {
      stopNewYearScene();
      startTextTree(stateManager.getAll(), {
        onComplete: () => showToast('祝福已长成圣诞树，点树或树按钮可散成星河', 'success')
      });
    } else if (theme === 'newyear') {
      stopTextTree();
      updateNewYearBadge();
      startNewYearScene(stateManager.getAll(), {
        onComplete: () => showToast('祝福已聚成 2027，点数字或「散烟花」可散成烟花', 'success')
      });
    } else {
      stopTextTree();
      stopNewYearScene();
    }
  };

  if (stateManager.get('isSharedPlay')) {
    createAutoPlayGuide(stateManager.getAll()).then(startExperience);
  } else {
    startExperience();
  }
}

function stopPlay() {
  stateManager.set('isPlaying', false);
  resetBackgroundMusic();
  document.getElementById('play-area').classList.add('hidden');
  document.getElementById('play-area').classList.remove('force-fullscreen', 'no-images');
  document.getElementById('control-panel').classList.remove('hidden');
  document.getElementById('action-container').classList.add('hidden');
  setPlayControlsExpanded(false);
  stopFloatAnimation();
  stopImageCarousel();
  stopTextTree();
  stopNewYearScene();
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
}

function togglePlayPause() {
  if (!stateManager.get('isPlaying')) return;
  if (isFloatPaused()) {
    resumeFloatAnimation();
    resumeTextTree();
    resumeNewYearScene();
    updatePlayPauseUI(false);
    showToast('已继续播放', 'info');
  } else {
    pauseFloatAnimation();
    pauseTextTree();
    pauseNewYearScene();
    updatePlayPauseUI(true);
    showToast('已暂停播放', 'info');
  }
}

function setPlayControlsExpanded(expanded) {
  const controls = document.getElementById('play-controls');
  const toggle = document.getElementById('play-controls-toggle');
  if (!controls || !toggle) return;
  controls.classList.toggle('expanded', expanded);
  toggle.setAttribute('aria-expanded', expanded ? 'true' : 'false');
  toggle.setAttribute('aria-label', expanded ? '收起播放控制' : '展开播放控制');
  const panel = document.getElementById('play-controls-panel');
  if (panel) {
    panel.setAttribute('aria-hidden', expanded ? 'false' : 'true');
    panel.inert = !expanded;
  }
  const text = toggle.querySelector('.play-controls-toggle-text');
  if (text) text.textContent = expanded ? '收起' : '操作';
  const icon = toggle.querySelector('i');
  if (icon) icon.className = expanded ? 'fa fa-times' : 'fa fa-sliders';
}

function updatePlayPauseUI(paused) {
  const btn = document.getElementById('play-pause');
  if (!btn) return;
  const icon = btn.querySelector('i');
  if (icon) icon.className = paused ? 'fa fa-play' : 'fa fa-pause';
  const label = btn.querySelector('.play-ctrl-label');
  if (label) label.textContent = paused ? '继续' : '暂停';
  btn.title = paused ? '继续' : '暂停';
  btn.setAttribute('aria-label', paused ? '继续播放' : '暂停播放');
}

function toggleFullscreen() {
  const doc = document;
  const isFullscreen = doc.fullscreenElement || doc.webkitFullscreenElement;
  const request = doc.documentElement.requestFullscreen || doc.documentElement.webkitRequestFullscreen;
  const exit = doc.exitFullscreen || doc.webkitExitFullscreen;

  if (isFullscreen) {
    if (exit) {
      const p = exit.call(doc);
      if (p && p.catch) p.catch(() => {});
    }
    return;
  }
  if (request) {
    const p = request.call(doc.documentElement);
    if (p && p.catch) p.catch(() => showToast('当前浏览器不支持全屏', 'warning'));
  } else {
    showToast('当前浏览器不支持全屏，已为你铺满屏幕', 'warning');
    const playArea = doc.getElementById('play-area');
    if (playArea) playArea.classList.add('force-fullscreen');
  }
}

function restart() {
  stateManager.reset();
  stopTextTree();
  stopNewYearScene();
  applyTheme('');
  clearLocalBackup();
  stopFloatAnimation();
  stopImageCarousel();
  closeChatAudioPreview();
  resetBackgroundMusic();

  document.getElementById('chat-panel').classList.add('hidden');
  document.getElementById('control-panel').classList.remove('hidden');
  document.getElementById('result-panel').classList.add('hidden');

  resetExplicitChoices();
  currentChatStage = CHAT_STAGES.START;

  stateManager.set('uploadedFileHashes', []);
}

const LOCAL_STORAGE_KEY = 'blessing_float_backup';
const BACKUP_EXPIRE_TIME = 24 * 60 * 60 * 1000;

function saveLocalBackup() {
  try {
    const state = stateManager.getAll();
    if (!state || typeof state !== 'object') return;
    if (!state.floatTexts || state.floatTexts.length === 0) return;

    state._backupTime = Date.now();
    localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(state));
  } catch (e) {
    console.warn('本地保存失败:', e);
  }
}

const debouncedBackup = debounce(saveLocalBackup, 400);
stateManager.addListener(() => debouncedBackup());

function clearLocalBackup() {
  try {
    localStorage.removeItem(LOCAL_STORAGE_KEY);
  } catch (e) {}
}

function setupGlobalErrorHandler() {
  let isInitialized = false;
  
  setTimeout(() => {
    isInitialized = true;
  }, 1000);

  window.onerror = function(message, source, lineno, colno, error) {
    console.error('全局错误:', { message, source, lineno, colno, error });
    
    if (isInitialized) {
      showToast('发生错误，请刷新页面重试', 'error');
    }
    return true;
  };

  window.addEventListener('unhandledrejection', function(event) {
    console.error('未处理的 Promise 拒绝:', event.reason);
    
    if (isInitialized) {
      showToast('操作失败，请重试', 'error');
    }
  });
}

function copyShareLink() {
  const shareLinkEl = document.getElementById('sheet-share-link').value
    ? document.getElementById('sheet-share-link')
    : document.getElementById('share-link');
  const copyBtn = document.getElementById('sheet-share-link').value
    ? document.getElementById('sheet-copy-btn')
    : document.getElementById('copy-link');
  const text = shareLinkEl.value;

  const done = () => {
    copyBtn.textContent = '已复制';
    copyBtn.classList.add('copy-btn-success');
    setTimeout(() => {
      copyBtn.textContent = '复制';
      copyBtn.classList.remove('copy-btn-success');
    }, 2000);
    showToast('链接已复制到剪贴板', 'success');
  };

  const fallback = () => {
    try {
      shareLinkEl.removeAttribute('readonly');
      shareLinkEl.select();
      shareLinkEl.setSelectionRange(0, shareLinkEl.value.length);
      const ok = document.execCommand('copy');
      shareLinkEl.setAttribute('readonly', 'readonly');
      if (ok) done();
      else showToast('复制失败，请长按链接手动复制', 'warning');
    } catch (e) {
      showToast('复制失败，请长按链接手动复制', 'warning');
    }
  };

  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(done).catch(fallback);
  } else {
    fallback();
  }
}

function openShareSheet() {
  const link = document.getElementById('share-link').value;
  document.getElementById('sheet-share-link').value = link;
  document.getElementById('share-sheet').classList.remove('hidden');

  const nativeBtn = document.getElementById('sheet-native-share');
  if (navigator.share && !/MicroMessenger|QQ\//i.test(navigator.userAgent)) {
    nativeBtn.classList.remove('hidden');
  } else {
    nativeBtn.classList.add('hidden');
  }
}

function closeShareSheet() {
  document.getElementById('share-sheet').classList.add('hidden');
}

async function generateShareLink() {
  const shareLinkEl = document.getElementById('share-link');
  const shareContainer = document.getElementById('share-link-container');

  shareLinkEl.value = '生成中...';
  shareContainer.classList.remove('hidden');

  try {
    const state = stateManager.getAll();
    const shareId = await saveConfigToBackend(state);

    if (!shareId) {
      throw new Error('生成ID失败');
    }

    stateManager.set('shareId', shareId);

    const shareUrl = new URL(`${window.location.origin}${window.location.pathname}`);
    shareUrl.searchParams.set('id', shareId);

    shareLinkEl.value = shareUrl.toString();
    showToast('分享链接已生成', 'success');
  } catch (error) {
    console.error('生成分享链接失败:', error);
    shareLinkEl.value = '生成失败，请重试';
    showToast('生成失败：' + error.message, 'error');
  }
}

// 统一处理对话流程按钮点击，避免内联 onclick 被 CSP 拦截
const delegatedClickActions = {
  goToResult: () => window.goToResult(),
  confirmImageUpload: () => window.confirmImageUpload(),
  skipImageUpload: () => window.skipImageUpload(),
  deleteImage: el => window.deleteImage(Number(el.dataset.index)),
  selectBubbleStyle: el => window.selectBubbleStyle(el.dataset.value),
  selectFont: el => window.selectFont(el.dataset.value),
  selectAnimation: el => window.selectAnimation(el.dataset.value),
  selectDensity: el => window.selectDensity(el.dataset.value),
  confirmSpeed: () => window.confirmSpeed(),
  openTemplate: () => window.openTemplate(),
  confirmTexts: () => window.confirmTexts()
};

document.addEventListener('click', (event) => {
  const target = event.target instanceof Element ? event.target : null;
  const trigger = target ? target.closest('[data-action]') : null;
  if (!trigger) return;
  const handler = delegatedClickActions[trigger.dataset.action];
  if (handler) handler(trigger);
});