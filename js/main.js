import { stateManager } from './state.js';
import { showToast, showLoading } from './ui.js';
import { saveConfigToBackend, loadConfigFromBackend, incrementViewCount } from './api.js?v=2026122401';
import { createImageCarousel, stopImageCarousel, startFloatAnimation, stopFloatAnimation, createAutoPlayGuide, pauseFloatAnimation, resumeFloatAnimation, isFloatPaused } from './animation.js?v=2026122402';
import { openTemplateModal, TEMPLATES } from './templates.js?v=2026122401';
import { COLORS, ANIMATIONS, FONT_STYLES, DENSITY_OPTIONS, BACKEND_CONFIG, getColorOptions } from './config.js?v=2026122401';
import { initSnow } from './snow.js?v=2026122401';
import { startTextTree, stopTextTree, pauseTextTree, resumeTextTree, toggleTextTree, hitTestTextTree } from './text-tree.js?v=2026122401';
import { ImageCompressor, createProgressIndicator, safeJsonParse, generateId, debounce, escapeHtml } from './utils.js?v=2026122401';

let isMusicPlaying = false;
const bgMusic = document.getElementById('background-music');
bgMusic.volume = 0.35;

const STAGE_INFO = {
  start:     { step: 1, label: '开始' },
  name:      { step: 1, label: '称呼' },
  image:     { step: 2, label: '背景' },
  color:     { step: 3, label: '颜色' },
  font:      { step: 4, label: '字体' },
  animation: { step: 5, label: '动效' },
  density:   { step: 6, label: '密度' },
  speed:     { step: 6, label: '速度' },
  texts:     { step: 6, label: '祝福语' },
  complete:  { step: 6, label: '完成' }
};

const CHAT_STAGES = {
  START: 'start',
  NAME: 'name',
  IMAGE: 'image',
  COLOR: 'color',
  FONT: 'font',
  ANIMATION: 'animation',
  DENSITY: 'density',
  SPEED: 'speed',
  TEXTS: 'texts',
  COMPLETE: 'complete'
};

let currentChatStage = CHAT_STAGES.START;

document.addEventListener('DOMContentLoaded', () => {
  tryCleanupOldStorage();
  setupGlobalErrorHandler();
  applyTheme(stateManager.get('theme') || '');
  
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

function isChristmasTheme() {
  return stateManager.get('theme') === 'christmas';
}

// 圣诞主题只在「圣诞限定」入口（及由它生成并分享出去的链接）中启用
function applyTheme(theme) {
  const isXmas = theme === 'christmas';
  document.body.classList.toggle('christmas-mode', isXmas);
  const mark = document.getElementById('chat-xmas-mark');
  if (mark) mark.classList.toggle('hidden', !isXmas);
  if (isXmas) initSnow();
  else stopTextTree();
}

function initEventListeners() {
  document.getElementById('btn-self').addEventListener('click', () => {
    stateManager.set('theme', '');
    applyTheme('');
    stateManager.set('isFriend', false);
    stateManager.set('friendName', '亲爱的');
    openChatPanel();
    currentChatStage = CHAT_STAGES.IMAGE;
    showBotMessage('好的！接下来请上传背景图片，可以选择1-5张哦~', CHAT_STAGES.IMAGE);
  });

  document.getElementById('btn-friend').addEventListener('click', () => {
    stateManager.set('theme', '');
    applyTheme('');
    stateManager.set('isFriend', true);
    openChatPanel();
    currentChatStage = CHAT_STAGES.NAME;
    showBotMessage('好的！那请问你朋友的名字是什么呢？', CHAT_STAGES.NAME);
  });

  document.getElementById('btn-xmas').addEventListener('click', () => {
    stateManager.set('theme', 'christmas');
    stateManager.set('isFriend', true);
    stateManager.set('selectedColor', 'xmas-red');
    applyTheme('christmas');
    openChatPanel();
    currentChatStage = CHAT_STAGES.NAME;
    showBotMessage('🎄 Merry Christmas！这是圣诞限定入口，给重要的人送上一份特别的圣诞祝福吧~ 先告诉我，这份祝福要送给谁呢？', CHAT_STAGES.NAME);
  });

  document.getElementById('chat-back').addEventListener('click', closeChatPanel);
  document.getElementById('chat-send').addEventListener('click', handleChatSend);
  document.getElementById('chat-input').addEventListener('keypress', (e) => {
    if (e.key === 'Enter') {
      handleChatSend();
    }
  });

  document.getElementById('start-play').addEventListener('click', startPlay);
  document.getElementById('restart-btn').addEventListener('click', restart);

  document.getElementById('play-pause').addEventListener('click', togglePlayPause);
  document.getElementById('play-fullscreen').addEventListener('click', toggleFullscreen);
  document.getElementById('play-music').addEventListener('click', toggleBackgroundMusic);
  const treeToggleBtn = document.getElementById('play-tree-toggle');
  if (treeToggleBtn) {
    treeToggleBtn.addEventListener('click', () => toggleTextTree());
  }
  const playAreaEl = document.getElementById('play-area');
  if (playAreaEl) {
    playAreaEl.addEventListener('click', (e) => {
      if (!isChristmasTheme() || !stateManager.get('isPlaying')) return;
      if (e.target && e.target.closest && e.target.closest('button')) return;
      if (hitTestTextTree(e.clientX, e.clientY)) toggleTextTree();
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

  document.body.addEventListener('touchstart', unlockAudio, { once: true });
  document.addEventListener('WeixinJSBridgeReady', unlockAudio, { once: true });
}

function unlockAudio() {
  if (!isMusicPlaying && bgMusic.paused) {
    bgMusic.play().catch(() => {});
  }
}

function openChatPanel() {
  document.getElementById('control-panel').classList.add('hidden');
  document.getElementById('chat-panel').classList.remove('hidden');
  document.getElementById('chat-input').value = '';
  updateStageIndicator(currentChatStage);
  const welcomeText = isChristmasTheme()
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
  if (badge) badge.textContent = `${info.step} / 6`;
  if (fill) fill.style.width = `${(info.step / 6) * 100}%`;
}

function showStageOptions(stage) {
  updateStageIndicator(stage);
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

    case CHAT_STAGES.COLOR:
      showColorOptions();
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
          <button class="complete-btn" onclick="goToResult()">太棒了！点击完成创建</button>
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
        <p class="chat-upload-sub">最多 5 张图片，单张不超过 10MB</p>
        <input id="chat-image-upload" type="file" accept="image/*" multiple class="hidden">
      </label>
      <div id="chat-image-preview" class="chat-image-preview"></div>
      <button class="chat-choice w-full chat-action-spaced" onclick="confirmImageUpload()" id="confirm-image-btn" disabled>确认上传并继续</button>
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
    showBotMessage('图片上传完成！接下来选择飘字的颜色主题吧~', CHAT_STAGES.COLOR);
  }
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
      <button class="image-delete-btn" onclick="deleteImage(${index})">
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

function showColorOptions() {
  const choicesContainer = document.getElementById('chat-choices');
  const isXmas = isChristmasTheme();
  const colorOptions = getColorOptions(stateManager.get('theme'));
  const selectedColor = stateManager.get('selectedColor');
  const promptText = isXmas ? '🎄 选个圣诞色作为漂浮气泡背景色吧~' : '🎨 选个颜色作为漂浮气泡背景色吧~';
  
  choicesContainer.innerHTML = `
    <div class="chat-options-block">
      <p class="chat-option-hint">${promptText}</p>
      <div class="chat-color-options-grid">
        ${colorOptions.map(color => `
          <div 
            class="chat-color-item" 
            data-color="${color.value}"
            onclick="selectColor('${color.value}')"
          >
            <div 
              class="chat-color-circle ${color.value === selectedColor ? 'selected' : ''}" 
              style="${color.value === 'random' ? `background: ${color.color}` : `background-color: ${color.color}`}"
            >
              ${color.value === 'random' ? '<i class="fa fa-random text-white text-xs"></i>' : ''}
            </div>
            <span class="chat-color-name">${color.name}</span>
          </div>
        `).join('')}
      </div>
    </div>
  `;
}

window.selectColor = function(color) {
  stateManager.set('selectedColor', color);
  document.querySelectorAll('.chat-color-circle').forEach(el => el.classList.remove('selected'));
  const colorItem = document.querySelector(`[data-color="${color}"]`);
  if (colorItem) {
    colorItem.querySelector('.chat-color-circle').classList.add('selected');
  }
  
  showUserMessage(getColorOptions(stateManager.get('theme')).find(c => c.value === color)?.name || '随机');
  showBotMessage('颜色选好啦！接下来选择飘字的字体风格~', CHAT_STAGES.FONT);
};

function showFontOptions() {
  const choicesContainer = document.getElementById('chat-choices');

  choicesContainer.innerHTML = `
    <div class="chat-options-block">
      <p class="chat-option-hint">✒️ 选一种喜欢的字体风格</p>
      <div class="font-options">
        ${FONT_STYLES.map(font => `
          <div
            class="font-option ${font.value === 'round' ? 'selected' : ''}"
            data-font="${font.value}"
            onclick="selectFont('${font.value}')"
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
  stateManager.set('selectedFont', font);
  document.querySelectorAll('.font-option').forEach(el => el.classList.remove('selected'));
  document.querySelector(`[data-font="${font}"]`)?.classList.add('selected');

  showUserMessage(FONT_STYLES.find(f => f.value === font)?.name || '清新圆体');
  showBotMessage('字体真好看！接下来选择飘字的动画效果~', CHAT_STAGES.ANIMATION);
};

function showAnimationOptions() {
  const choicesContainer = document.getElementById('chat-choices');
  
  choicesContainer.innerHTML = `
    <div class="chat-options-block">
      <p class="chat-option-hint">选择动画效果</p>
      <div class="chat-animation-options">
        ${ANIMATIONS.map(anim => `
          <div 
            class="chat-animation-option ${anim.value === 'float' ? 'selected' : ''}" 
            data-animation="${anim.value}"
            onclick="selectAnimation('${anim.value}')"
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
  stateManager.set('selectedAnimation', animation);
  document.querySelectorAll('.chat-animation-option').forEach(el => el.classList.remove('selected'));
  document.querySelector(`[data-animation="${animation}"]`)?.classList.add('selected');

  showUserMessage(ANIMATIONS.find(a => a.value === animation)?.name || '飘升');
  showBotMessage('动画效果很棒！接下来选择飘字的密度~', CHAT_STAGES.DENSITY);
};

function showDensityOptions() {
  const choicesContainer = document.getElementById('chat-choices');
  
  choicesContainer.innerHTML = `
    <div class="chat-options-block">
      <p class="chat-option-hint">选择飘字密度</p>
      <div class="chat-density-options">
        ${DENSITY_OPTIONS.map(density => `
          <div 
            class="chat-density-option ${density.value === 'medium' ? 'selected' : ''}" 
            data-density="${density.value}"
            onclick="selectDensity('${density.value}')"
          >
            ${density.name}
          </div>
        `).join('')}
      </div>
    </div>
  `;
}

window.selectDensity = function(density) {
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
      <button class="chat-choice w-full chat-action-spaced" onclick="confirmSpeed()">确认速度</button>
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
  const isXmas = isChristmasTheme();
  const hintText = isXmas
    ? '已为你套用「温馨圣诞」模板，可直接修改，或点下方按钮切换其他圣诞模板 🎄'
    : '输入飘字内容（每行一条，已放 10 条常用语，可点下方按钮换整套模板）';
  const defaultTexts = isXmas
    ? TEMPLATES.christmas.items[0].content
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
  const templateBtnText = isXmas ? '🎄 切换圣诞模板' : '📖 选择其他模板';

  choicesContainer.innerHTML = `
    <div class="chat-options-block">
      <p class="chat-option-hint">${hintText}</p>
      <textarea 
        id="chat-texts" 
        class="chat-textarea"
        placeholder="每行一条祝福内容，名字会自动添加在前面"
      >${escapeHtml(defaultTexts)}</textarea>
      <div class="chat-inline-actions">
        <button class="chat-choice template-btn" onclick="openTemplate()">${templateBtnText}</button>
      </div>
      <button class="chat-choice w-full chat-action-spaced" onclick="confirmTexts()">确认内容</button>
    </div>
  `;
}

window.openTemplate = function() {
  const textarea = document.getElementById('chat-texts');
  openTemplateModal((content) => {
    textarea.value = content;
  }, { christmas: isChristmasTheme() });
};

window.confirmTexts = function() {
  const textarea = document.getElementById('chat-texts');
  const friendName = stateManager.get('friendName');
  const lines = textarea.value.split('\n').map(text => text.trim()).filter(text => text.length > 0);
  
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
  document.getElementById('chat-panel').classList.add('hidden');
  document.getElementById('result-panel').classList.remove('hidden');
  renderResultSummary();
};

function renderResultSummary() {
  const box = document.getElementById('result-summary');
  if (!box) return;
  const color = getColorOptions(stateManager.get('theme')).find(c => c.value === stateManager.get('selectedColor'));
  const font = FONT_STYLES.find(f => f.value === stateManager.get('selectedFont'));
  const anim = ANIMATIONS.find(a => a.value === stateManager.get('selectedAnimation'));
  const density = DENSITY_OPTIONS.find(d => d.value === stateManager.get('density'));
  const count = (stateManager.get('floatTexts') || []).length;

  const items = [
    { icon: 'fa-heart', label: '祝福对象', value: stateManager.get('friendName') || '亲爱的' },
    { icon: 'fa-picture-o', label: '背景照片', value: `${stateManager.get('images').length} 张` },
    { icon: 'fa-paint-brush', label: '主题色', value: color?.name || '随机' },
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
        showBotMessage(`好的，祝福将送给 ${value}！接下来请上传背景图片~`, CHAT_STAGES.IMAGE);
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

function updateMusicUI(playing) {
  const icon = document.querySelector('#music-toggle i');
  const btn = document.querySelector('#music-toggle');
  if (playing) {
    if (icon) icon.className = 'fa fa-pause text-primary text-xl';
    if (btn) btn.classList.add('music-pulse');
  } else {
    if (icon) icon.className = 'fa fa-music text-primary text-xl';
    if (btn) btn.classList.remove('music-pulse');
  }
  isMusicPlaying = playing;
}

function tryPlayMusic() {
  bgMusic.play().then(() => {
    updateMusicUI(true);
    showToast('背景音乐已播放', 'success');
  }).catch(() => {
    updateMusicUI(false);
    showToast('点击屏幕后才能播放音乐', 'warning');
    document.body.addEventListener('click', () => {
      bgMusic.play().then(() => updateMusicUI(true)).catch(() => {});
    }, { once: true });
  });
}

function toggleBackgroundMusic() {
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
  const playArea = document.getElementById('play-area');
  playArea.classList.remove('hidden');
  document.getElementById('control-panel').classList.add('hidden');
  document.getElementById('result-panel').classList.add('hidden');
  document.getElementById('action-container').classList.add('hidden');

  const title = document.getElementById('play-title');
  if (title) {
    const name = stateManager.get('friendName') || '亲爱的';
    title.textContent = stateManager.get('isFriend') ? `送给 ${name} 的祝福` : '送给自己的一份温柔';
  }
  updatePlayPauseUI(false);

  createImageCarousel(stateManager.get('images'), stateManager.get('duration'));

  if (!isMusicPlaying) {
    toggleBackgroundMusic();
  }

  const startExperience = () => {
    startFloatAnimation(stateManager.getAll());
    if (stateManager.get('theme') === 'christmas') {
      startTextTree(stateManager.getAll(), {
        onComplete: () => showToast('祝福已长成圣诞树，点树或树按钮可散成星河', 'success')
      });
    } else {
      stopTextTree();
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
  document.getElementById('play-area').classList.add('hidden');
  document.getElementById('play-area').classList.remove('force-fullscreen');
  document.getElementById('control-panel').classList.remove('hidden');
  document.getElementById('action-container').classList.add('hidden');
  stopFloatAnimation();
  stopImageCarousel();
  stopTextTree();
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
}

function togglePlayPause() {
  if (!stateManager.get('isPlaying')) return;
  if (isFloatPaused()) {
    resumeFloatAnimation();
    resumeTextTree();
    updatePlayPauseUI(false);
    showToast('已继续播放', 'info');
  } else {
    pauseFloatAnimation();
    pauseTextTree();
    updatePlayPauseUI(true);
    showToast('已暂停播放', 'info');
  }
}

function updatePlayPauseUI(paused) {
  const btn = document.getElementById('play-pause');
  if (!btn) return;
  btn.innerHTML = paused ? '<i class="fa fa-play"></i>' : '<i class="fa fa-pause"></i>';
  btn.title = paused ? '继续' : '暂停';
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
  applyTheme('');
  clearLocalBackup();
  stopFloatAnimation();
  stopImageCarousel();

  document.getElementById('chat-panel').classList.add('hidden');
  document.getElementById('control-panel').classList.remove('hidden');
  document.getElementById('result-panel').classList.add('hidden');
  
  if (isMusicPlaying) {
    toggleBackgroundMusic();
  }
  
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