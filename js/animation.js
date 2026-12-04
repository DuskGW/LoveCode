import { COLORS, ANIMATIONS, DENSITY_OPTIONS, FONT_STYLES } from './config.js?v=20261205';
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

export function createAutoPlayGuide(config = {}) {
  const name = escapeHtml(config.friendName || '亲爱的');
  const isFriend = config.isFriend !== false;
  const texts = Array.isArray(config.floatTexts) ? config.floatTexts : [];
  const images = Array.isArray(config.images) ? config.images : [];
  const font = FONT_STYLES.find(f => f.value === config.selectedFont);
  const anim = ANIMATIONS.find(a => a.value === config.selectedAnimation);
  const density = DENSITY_OPTIONS.find(d => d.value === config.density);

  const title = isFriend ? `给 ${name} 的一封信` : '写给自己的一封信';
  const subtitle = isFriend
    ? '有人把想说的话，写成了漫天星光'
    : '把今天的心情，认真写下来';

  const quotes = texts.slice(0, 2).map(t => `<p>“${escapeHtml(String(t))}”</p>`).join('');
  const quoteBlock = quotes
    ? `<div class="guide-quote">${quotes}</div>`
    : '<div class="guide-quote"><p>“有些话，想慢慢说给你听。”</p></div>';

  const thumbs = images.slice(0, 3).map(src =>
    `<span class="guide-thumb"><img src="${escapeHtml(src)}" alt=""></span>`
  ).join('');

  const meta = [
    font ? `<span class="guide-meta-tag"><i class="fa fa-font"></i>${escapeHtml(font.name)}</span>` : '',
    anim ? `<span class="guide-meta-tag"><i class="fa fa-cloud"></i>${escapeHtml(anim.name)}</span>` : '',
    density ? `<span class="guide-meta-tag"><i class="fa fa-ellipsis-h"></i>${escapeHtml(density.name)}</span>` : '',
    `<span class="guide-meta-tag"><i class="fa fa-comment-o"></i>${texts.length} 句祝福</span>`
  ].filter(Boolean).join('');

  const guide = document.createElement('div');
  guide.className = 'auto-play-guide';
  guide.innerHTML = `
    <div class="guide-card">
      <div class="guide-topbar">
        <span class="guide-stamp"><i class="fa fa-heart"></i></span>
        <span class="guide-brand">LOVECODE · 专属祝福</span>
      </div>
      <div class="guide-divider"></div>
      <h3 class="guide-title">${title}</h3>
      <p class="guide-subtitle">${subtitle}</p>
      ${quoteBlock}
      ${thumbs ? `<div class="guide-thumbs">${thumbs}</div>` : ''}
      <div class="guide-meta">${meta}</div>
      <p class="guide-sound"><i class="fa fa-volume-up"></i> 建议开启声音，效果更佳</p>
      <button class="auto-play-btn" id="start-shared-play">
        <i class="fa fa-play mr-2"></i>开始观看
      </button>
      <div class="guide-footer">LoveCode · 把心意写成字，让字飘起来</div>
    </div>
  `;

  const playArea = document.getElementById('play-area');
  if (playArea) {
    playArea.appendChild(guide);
  }

  return new Promise(resolve => {
    const btn = document.getElementById('start-shared-play');
    if (!btn) { guide.remove(); resolve(); return; }
    btn.addEventListener('click', () => {
      guide.remove();
      resolve();
    });
  });
}
