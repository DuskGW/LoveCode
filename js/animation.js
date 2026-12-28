import { ANIMATIONS, DENSITY_OPTIONS, FONT_STYLES, getBubblePalette, getBubbleColorVars, getBubbleStyle } from './config.js?v=2026122805';
import { escapeHtml } from './utils.js';

let floatTimer = null;
let pendingTimers = [];
let isPaused = false;
let carouselTimer = null;

export function createImageCarousel(images, duration) {
  const carouselContainer = document.querySelector('.carousel-container');
  if (!carouselContainer) return;

  stopImageCarousel();
  carouselContainer.innerHTML = '';

  images.forEach((src, index) => {
    const item = document.createElement('div');
    item.className = `carousel-item ${index === 0 ? 'active' : ''}`;
    item.style.backgroundImage = `url(${src})`;
    carouselContainer.appendChild(item);
  });

  if (images.length > 1) {
    let currentIndex = 0;
    const items = carouselContainer.querySelectorAll('.carousel-item');
    const interval = 5000;

    carouselTimer = setInterval(() => {
      if (!carouselContainer.isConnected) {
        stopImageCarousel();
        return;
      }
      items[currentIndex].classList.remove('active');
      currentIndex = (currentIndex + 1) % items.length;
      items[currentIndex].classList.add('active');
    }, interval);
  }
}

export function stopImageCarousel() {
  if (carouselTimer) {
    clearInterval(carouselTimer);
    carouselTimer = null;
  }
  if (window.carouselInterval) {
    clearInterval(window.carouselInterval);
    window.carouselInterval = null;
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
  const isFestive = state.theme === 'christmas' || state.theme === 'newyear';
  const isNewYear = state.theme === 'newyear';
  // 限定主题：飘字少一些，把视觉主角让给文字圣诞树 / 聚成 2027 的文字
  const festiveDensity = {
    low: { batchSize: 1, interval: 1500 },
    medium: { batchSize: 2, interval: 900 },
    high: { batchSize: 4, interval: 520 }
  }[state.density] || { batchSize: 2, interval: 900 };
  const newYearDensity = {
    low: { batchSize: 1, interval: 2000 },
    medium: { batchSize: 1, interval: 1250 },
    high: { batchSize: 2, interval: 850 }
  }[state.density] || { batchSize: 1, interval: 1250 };
  const activeDensity = isNewYear ? newYearDensity : festiveDensity;
  const batchSize = isFestive ? activeDensity.batchSize : densityConfig.batchSize;
  const batchInterval = isFestive ? activeDensity.interval : densityConfig.interval;
  const perFloatDelay = 100;
  const initialCount = isNewYear ? 4 : isFestive ? 6 : 10;

  for (let i = 0; i < initialCount; i++) {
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
  if (container) {
    container.classList.add('paused');
    for (const el of container.children) {
      if (el._removeTimer) {
        clearTimeout(el._removeTimer);
        el._removeTimer = null;
        el._remaining = Math.max(1000, (el._removeAt || Date.now()) - Date.now());
      }
    }
  }
  pendingTimers.forEach(t => clearTimeout(t));
  pendingTimers = [];
}

export function resumeFloatAnimation() {
  isPaused = false;
  const container = document.getElementById('float-container');
  if (container) {
    container.classList.remove('paused');
    for (const el of container.children) {
      if (el._remaining) {
        const remain = el._remaining;
        el._remaining = null;
        el._removeAt = Date.now() + remain;
        scheduleFloatRemove(el, remain);
      }
    }
  }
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

  const bubbleStyle = getBubbleStyle(state.bubbleStyle);
  floatEl.classList.add(`bubble-${bubbleStyle.value}`);

  const palette = getBubblePalette(state.theme);
  let colorConfig = null;
  if (state.selectedColor && state.selectedColor !== 'random') {
    colorConfig = palette.find(c => c.value === state.selectedColor) || null;
  }
  if (!colorConfig) {
    colorConfig = palette[Math.floor(Math.random() * palette.length)] || { color: '#FFB7C5' };
  }
  floatEl.classList.add(colorConfig.value);
  const colorVars = getBubbleColorVars(colorConfig);
  floatEl.style.setProperty('--bubble-color', colorVars.color);
  floatEl.style.setProperty('--bubble-rgb', colorVars.rgb);
  floatEl.style.setProperty('--bubble-accent-rgb', colorVars.accentRgb);
  floatEl.style.setProperty('--bubble-ink', colorVars.ink);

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

  floatEl._removeAt = Date.now() + duration * 1000;
  scheduleFloatRemove(floatEl, duration * 1000);
}

function scheduleFloatRemove(floatEl, delay) {
  floatEl._removeTimer = setTimeout(() => {
    if (!floatEl.parentNode) return;
    floatEl.style.opacity = '0';
    floatEl.style.transition = 'opacity 0.5s';
    setTimeout(() => floatEl.remove(), 500);
  }, delay);
}

export function stopFloatAnimation() {
  if (floatTimer) {
    clearInterval(floatTimer);
    floatTimer = null;
  }
  pendingTimers.forEach(t => clearTimeout(t));
  pendingTimers = [];
  isPaused = false;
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
