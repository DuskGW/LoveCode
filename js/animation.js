import { COLORS, ANIMATIONS, DENSITY_OPTIONS, FONT_STYLES } from './config.js';
import { escapeHtml } from './utils.js';

let floatTimer = null;
let pendingTimers = [];
let isPaused = false;

export function createImageCarousel(images, duration) {
  const carouselContainer = document.querySelector('.carousel-container');
  if (!carouselContainer) return;

  carouselContainer.innerHTML = '';

  images.forEach((src, index) => {
    const item = document.createElement('div');
    item.className = `carousel-item ${index === 0 ? 'active' : ''}`;
    item.style.backgroundImage = `url(${src})`;
    carouselContainer.appendChild(item);
  });

  if (images.length > 1) {
    let currentIndex = 0;
    const items = document.querySelectorAll('.carousel-item');
    const interval = (8 - duration) * 1000 + 3000;

    if (window.carouselInterval) clearInterval(window.carouselInterval);

    window.carouselInterval = setInterval(() => {
      items[currentIndex].classList.remove('active');
      currentIndex = (currentIndex + 1) % items.length;
      items[currentIndex].classList.add('active');
    }, interval);
  }
}

export function startFloatAnimation(state) {
  stopFloatAnimation();
  isPaused = false;

  const floatContainer = document.getElementById('float-container');
  if (!floatContainer) return;

  floatContainer.innerHTML = '';
  floatContainer.classList.remove('paused');

  const displayTexts = state.floatTexts && state.floatTexts.length
    ? state.floatTexts.map(text => text.replace(/{name}/g, state.friendName || '亲爱的'))
    : ['愿你被这个世界温柔以待'];

  const densityConfig = DENSITY_OPTIONS.find(d => d.value === state.density) || DENSITY_OPTIONS[1];
  const batchSize = densityConfig.batchSize;
  const batchInterval = densityConfig.interval;
  const perFloatDelay = 100;

  for (let i = 0; i < 10; i++) {
    const randomText = displayTexts[Math.floor(Math.random() * displayTexts.length)];
    createFloatText(randomText, state);
  }

  scheduleBatch(() => {
    const randomText = displayTexts[Math.floor(Math.random() * displayTexts.length)];
    createFloatText(randomText, state);
  }, batchSize, batchInterval, perFloatDelay);

  return floatTimer;
}

function scheduleBatch(spawnFn, batchSize, batchInterval, perFloatDelay) {
  const runBatch = () => {
    if (isPaused) return;
    for (let i = 0; i < batchSize; i++) {
      const t = setTimeout(() => {
        pendingTimers = pendingTimers.filter(id => id !== t);
        if (!isPaused) spawnFn();
      }, i * perFloatDelay);
      pendingTimers.push(t);
    }
  };

  floatTimer = setInterval(runBatch, batchInterval);
}

export function pauseFloatAnimation() {
  isPaused = true;
  const container = document.getElementById('float-container');
  if (container) container.classList.add('paused');
  pendingTimers.forEach(t => clearTimeout(t));
  pendingTimers = [];
}

export function resumeFloatAnimation() {
  isPaused = false;
  const container = document.getElementById('float-container');
  if (container) container.classList.remove('paused');
}

export function isFloatPaused() {
  return isPaused;
}

export function createFloatText(text, state, options = {}) {
  const container = options.container || document.getElementById('float-container');
  if (!container) return;

  const floatEl = document.createElement('div');
  floatEl.className = 'absolute whitespace-nowrap px-4 py-2 rounded-full shadow-lg';

  const animationConfig = ANIMATIONS.find(a => a.value === state.selectedAnimation) || ANIMATIONS[0];
  floatEl.classList.add(animationConfig.class);

  if (state.selectedColor === 'random') {
    const colorOptions = COLORS.filter(c => c.value !== 'random');
    const randomColor = colorOptions[Math.floor(Math.random() * colorOptions.length)];
    floatEl.classList.add(randomColor.value);
  } else {
    floatEl.classList.add(state.selectedColor);
  }

  const fontConfig = FONT_STYLES.find(f => f.value === state.selectedFont) || FONT_STYLES[0];
  floatEl.classList.add(fontConfig.className);

  floatEl.textContent = text;
  floatEl.style.left = `${Math.random() * 88 + 4}%`;
  floatEl.style.fontSize = `${Math.random() * 6 + 12}px`;
  floatEl.style.opacity = '0';
  floatEl.style.zIndex = '30';

  const xOffset = (Math.random() - 0.5) * 100;
  floatEl.style.setProperty('--x-offset', xOffset);

  const speedLevel = parseInt(state.duration, 10) || 4;
  const baseDuration = speedLevel * 1.5 + 2;
  const duration = options.duration || baseDuration + Math.random() * 2;
  floatEl.style.animationDuration = `${duration}s`;

  container.appendChild(floatEl);

  setTimeout(() => {
    if (floatEl.parentNode) {
      floatEl.style.opacity = '0';
      floatEl.style.transition = 'opacity 0.5s';
      setTimeout(() => floatEl.remove(), 500);
    }
  }, duration * 1000);
}

export function stopFloatAnimation() {
  if (floatTimer) {
    clearInterval(floatTimer);
    floatTimer = null;
  }
  pendingTimers.forEach(t => clearTimeout(t));
  pendingTimers = [];
  isPaused = false;
  if (window.carouselInterval) {
    clearInterval(window.carouselInterval);
    window.carouselInterval = null;
  }
}

let previewTimer = null;

export function startPreviewAnimation() {
  const previewBox = document.getElementById('preview-float-box');
  if (!previewBox) return;

  stopPreviewAnimation();
  const state = {
    selectedColor: stateManagerPreviewColor,
    selectedAnimation: stateManagerPreviewAnim,
    selectedFont: stateManagerPreviewFont,
    duration: 2
  };
  const samples = ['愿你被温柔以待', '今天也要开心呀', '你值得被爱'];

  const spawn = () => {
    const text = samples[Math.floor(Math.random() * samples.length)];
    createFloatText(text, state, { container: previewBox, duration: 3.5 });
  };

  for (let i = 0; i < 3; i++) {
    setTimeout(() => spawn(), i * 600);
  }
  previewTimer = setInterval(spawn, 1400);
}

let stateManagerPreviewColor = 'random';
let stateManagerPreviewAnim = 'float';
let stateManagerPreviewFont = 'round';

export function updatePreviewConfig(config) {
  if (config.selectedColor !== undefined) stateManagerPreviewColor = config.selectedColor;
  if (config.selectedAnimation !== undefined) stateManagerPreviewAnim = config.selectedAnimation;
  if (config.selectedFont !== undefined) stateManagerPreviewFont = config.selectedFont;
  startPreviewAnimation();
}

export function stopPreviewAnimation() {
  if (previewTimer) {
    clearInterval(previewTimer);
    previewTimer = null;
  }
  const previewBox = document.getElementById('preview-float-box');
  if (previewBox) previewBox.innerHTML = '';
}

export function createAutoPlayGuide(friendName) {
  const guide = document.createElement('div');
  guide.className = 'auto-play-guide';
  guide.innerHTML = `
    <div class="guide-card">
      <div class="guide-icon"><i class="fa fa-heart"></i></div>
      <h3 class="text-2xl mb-4">准备好了吗？</h3>
      <p class="mb-2">即将开始播放为 <strong>${escapeHtml(friendName)}</strong> 准备的祝福</p>
      <button class="auto-play-btn" id="start-shared-play">
        <i class="fa fa-play mr-2"></i>开始观看
      </button>
    </div>
  `;

  const playArea = document.getElementById('play-area');
  if (playArea) {
    playArea.appendChild(guide);
  }

  return new Promise(resolve => {
    document.getElementById('start-shared-play').addEventListener('click', () => {
      guide.remove();
      resolve();
    });
  });
}
