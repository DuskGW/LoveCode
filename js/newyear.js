/**
 * 元旦限定播放页：祝福文字慢慢聚成「2027」，夜空里有烟花和金色光点；
 * 聚成后点数字或「散烟花」按钮会散成旋转的烟花星河，再点一下重新聚成数字。
 */
import { FONT_STYLES } from './config.js?v=2026122803';

const NY_PALETTE = [
  { bg: '#C9383F', fg: '#FFF6E4', glow: 'rgba(231,83,90,0.6)' },
  { bg: '#F2C96B', fg: '#4A2E0C', glow: 'rgba(246,205,111,0.62)' },
  { bg: '#3F5FA8', fg: '#F8FAFF', glow: 'rgba(89,125,215,0.56)' },
  { bg: '#8B67C9', fg: '#FFF8FF', glow: 'rgba(160,120,232,0.56)' },
  { bg: '#FFF1D6', fg: '#8A2E2A', glow: 'rgba(255,236,198,0.6)' }
];

const FIREWORK_COLORS = ['#FFD36E', '#FF7B7B', '#FFA95C', '#8FB4FF', '#C59BFF', '#FFF3D0', '#7EE0C3'];
const EMBER_COLORS = ['#FFE2A3', '#F8C36A', '#FF9B8A', '#9DB9FF', '#D7B2FF'];

const DIGIT_SEGMENTS = {
  '0': ['a', 'b', 'c', 'd', 'e', 'f'],
  '1': ['b', 'c'],
  '2': ['a', 'b', 'g', 'e', 'd'],
  '3': ['a', 'b', 'g', 'c', 'd'],
  '4': ['f', 'g', 'b', 'c'],
  '5': ['a', 'f', 'g', 'c', 'd'],
  '6': ['a', 'f', 'g', 'e', 'c', 'd'],
  '7': ['a', 'b', 'c'],
  '8': ['a', 'b', 'c', 'd', 'e', 'f', 'g'],
  '9': ['a', 'b', 'c', 'd', 'f', 'g']
};

const FONT_FAMILIES = {
  round: '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans SC", sans-serif',
  serif: '"Songti SC", "SimSun", "Noto Serif CJK SC", Georgia, serif',
  sans: '"PingFang SC", "Microsoft YaHei", "Helvetica Neue", Arial, sans-serif',
  kai: '"Kaiti SC", "STKaiti", "KaiTi", "Noto Serif CJK SC", serif'
};

const SPRITE_SCALE = 2;

let canvas = null;
let ctx = null;
let rafId = null;
let resizeHandler = null;
let measureCanvas = null;
let measureCtx = null;

let W = 0;
let H = 0;
let dpr = 1;
let layout = null;

let nodes = [];
let embers = [];
let sparkles = [];
let fireworks = [];

let pillSprites = new Map();
let captionCache = new Map();
let glowSprite = null;

let mode = 'idle'; // idle | growing | formed | firework
let vt = 0;
let lastTs = 0;
let paused = false;
let formed = false;
let filledCount = 0;
let ambientTimer = 0;

let fontFamily = FONT_FAMILIES.round;
let friendName = '亲爱的';
let stateRef = null;
let onCompleteCallback = null;
let yearTarget = 2027;

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function easeOutCubic(t) {
  return 1 - Math.pow(1 - t, 3);
}

function easeInOutCubic(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function pick(list) {
  return list[Math.floor(Math.random() * list.length)];
}

export function getNewYearYear(now = new Date()) {
  return now.getMonth() === 0 ? now.getFullYear() : now.getFullYear() + 1;
}

export function getNewYearCountdownInfo(now = new Date()) {
  const year = getNewYearYear(now);
  const target = new Date(year, 0, 1, 0, 0, 0);
  const diff = target.getTime() - now.getTime();
  if (diff <= 0) return { year, days: 0, text: `${year} 新年快乐` };
  const days = Math.ceil(diff / 86400000);
  return { year, days, text: days <= 1 ? `距离 ${year} 还有不到 1 天` : `距离 ${year} 还有 ${days} 天` };
}

function roundRectOn(c, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  c.beginPath();
  c.moveTo(x + rr, y);
  c.arcTo(x + w, y, x + w, y + h, rr);
  c.arcTo(x + w, y + h, x, y + h, rr);
  c.arcTo(x, y + h, x, y, rr);
  c.arcTo(x, y, x + w, y, rr);
  c.closePath();
}

function makeRadialGlow(stops) {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const s = c.getContext('2d');
  const g = s.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  stops.forEach(([offset, color]) => g.addColorStop(offset, color));
  s.fillStyle = g;
  s.beginPath();
  s.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2);
  s.fill();
  return c;
}

function drawDiamond(c, x, y, r) {
  c.beginPath();
  c.moveTo(x, y - r);
  c.lineTo(x + r, y);
  c.lineTo(x, y + r);
  c.lineTo(x - r, y);
  c.closePath();
  c.fill();
}

function measureTextWidth(font, text) {
  if (!measureCtx) {
    measureCanvas = document.createElement('canvas');
    measureCtx = measureCanvas.getContext('2d');
  }
  measureCtx.font = font;
  return measureCtx.measureText(text).width;
}

function sizeFactor() {
  if (!layout) return 1;
  return clamp(layout.digitH / 200, 0.8, 1.18);
}

function computeLayout() {
  const portrait = H > W * 1.2;
  const year = String(yearTarget);
  const digits = year.length;
  const maxW = W * (portrait ? 0.86 : 0.64);
  const digitHByW = maxW / (digits * 0.56 + (digits - 1) * 0.08);
  const digitH = clamp(Math.min(digitHByW, H * (portrait ? 0.25 : 0.36), 332), 108, 332);
  const digitW = digitH * 0.56;
  const gap = digitH * 0.08;
  const totalW = digits * digitW + (digits - 1) * gap;
  const reserve = 150;
  const cy = clamp(H * (portrait ? 0.43 : 0.44), digitH / 2 + 82, Math.max(digitH / 2 + 82, H - reserve - digitH / 2));
  layout = {
    portrait,
    digits,
    digitH,
    digitW,
    gap,
    totalW,
    cx: W / 2,
    cy,
    top: cy - digitH / 2,
    bottom: cy + digitH / 2,
    captionY: cy + digitH / 2 + (portrait ? 58 : 66)
  };
}

function resetRenderCaches() {
  pillSprites = new Map();
  captionCache = new Map();
  glowSprite = makeRadialGlow([
    [0, 'rgba(255,226,164,0.55)'],
    [0.42, 'rgba(255,170,110,0.2)'],
    [1, 'rgba(255,170,110,0)']
  ]);
}

function buildEmbers() {
  const count = W < 600 ? 34 : 52;
  embers = [];
  for (let i = 0; i < count; i++) {
    embers.push({
      x: Math.random() * W,
      y: Math.random() * H,
      r: 1 + Math.random() * 2.1,
      speed: 8 + Math.random() * 18,
      drift: 6 + Math.random() * 16,
      phase: Math.random() * Math.PI * 2,
      color: pick(EMBER_COLORS)
    });
  }
}

function getDensityCounts() {
  const density = (stateRef && stateRef.density) || 'medium';
  if (density === 'low') return 3;
  if (density === 'high') return 5;
  return 4;
}

function getSpawnSpacing() {
  const density = (stateRef && stateRef.density) || 'medium';
  if (density === 'low') return 0.105;
  if (density === 'high') return 0.058;
  return 0.078;
}

function buildSlots() {
  if (!layout) return [];
  const slots = [];
  const year = String(yearTarget);
  const count = getDensityCounts();
  const totalW = layout.totalW;
  const startX = layout.cx - totalW / 2;
  const digitW = layout.digitW;
  const digitH = layout.digitH;

  for (let d = 0; d < year.length; d++) {
    const segs = DIGIT_SEGMENTS[year[d]] || DIGIT_SEGMENTS['0'];
    const x0 = startX + d * (digitW + layout.gap);
    const x1 = x0 + digitW;
    const yTop = layout.top + digitH * 0.035;
    const yMid = layout.top + digitH * 0.5;
    const yBottom = layout.bottom - digitH * 0.035;
    const insetX = digitW * 0.15;
    const insetY = digitH * 0.13;

    for (const seg of segs) {
      if (seg === 'a' || seg === 'd' || seg === 'g') {
        const y = seg === 'a' ? yTop : seg === 'd' ? yBottom : yMid;
        for (let i = 0; i < count; i++) {
          const t = count === 1 ? 0.5 : i / (count - 1);
          slots.push({ x: lerp(x0 + insetX, x1 - insetX, t), y, rot: 0 });
        }
      } else {
        const isRight = seg === 'b' || seg === 'c';
        const isTop = seg === 'b' || seg === 'f';
        const x = isRight ? x1 - digitW * 0.045 : x0 + digitW * 0.045;
        const ya = isTop ? layout.top + insetY : yMid + insetY * 0.35;
        const yb = isTop ? yMid - insetY * 0.35 : layout.bottom - insetY;
        for (let i = 0; i < count; i++) {
          const t = count === 1 ? 0.5 : i / (count - 1);
          slots.push({ x, y: lerp(ya, yb, t), rot: Math.PI / 2 });
        }
      }
    }
  }
  return slots;
}

function resizeCanvas() {
  if (!canvas || !ctx) return;
  dpr = Math.min(window.devicePixelRatio || 1, 1.5);
  W = window.innerWidth;
  H = window.innerHeight;
  canvas.width = Math.floor(W * dpr);
  canvas.height = Math.floor(H * dpr);
  canvas.style.width = `${W}px`;
  canvas.style.height = `${H}px`;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  computeLayout();
  resetRenderCaches();
  buildEmbers();
  if (nodes.length) {
    const slots = buildSlots();
    nodes.forEach((node, index) => {
      if (slots[index]) node.target = slots[index];
    });
  }
  if (mode !== 'idle') draw();
}

function formatTexts(state) {
  const raw = Array.isArray(state.floatTexts) && state.floatTexts.length
    ? state.floatTexts
    : ['元旦快乐', '新年快乐', '2027 请多指教'];
  const name = String(state.friendName || '').trim();
  const cleaned = raw.map(text => {
    let value = String(text || '').replace(/\s+/g, ' ').trim();
    if (name && value.startsWith(name)) {
      const rest = value.slice(name.length).replace(/^[\s,，:：、·-]+/, '').trim();
      if (rest) value = rest;
    }
    return value;
  }).filter(Boolean);
  return cleaned.length ? cleaned : ['元旦快乐'];
}

function buildNodes(texts) {
  const slots = buildSlots();
  const spacing = getSpawnSpacing();
  const startDelay = 0.65;
  return slots.map((slot, index) => {
    const angle = Math.random() * Math.PI * 2;
    const fromCenter = Math.random() < 0.3;
    const ox = fromCenter
      ? layout.cx + Math.cos(angle) * layout.digitW * 2.1
      : (Math.random() < 0.5 ? -70 : W + 70);
    const oy = fromCenter
      ? layout.cy + Math.sin(angle) * layout.digitH * 1.3
      : lerp(H * 0.16, H * 0.84, Math.random());
    const dx = slot.x - ox;
    const dy = slot.y - oy;
    const dist = Math.hypot(dx, dy) || 1;
    const bend = (Math.sin(index * 12.9898) * 0.55 + Math.sin(index * 4.1414) * 0.45) * Math.min(dist * 0.22, 120);
    return {
      id: index,
      text: texts[index % texts.length],
      colorIdx: (index * 2 + Math.floor(index / 3)) % NY_PALETTE.length,
      target: slot,
      originX: ox,
      originY: oy,
      ctrlX: (ox + slot.x) / 2 - (dy / dist) * bend,
      ctrlY: (oy + slot.y) / 2 + (dx / dist) * bend,
      spawnAt: startDelay + index * spacing,
      flyDur: 0.9 + Math.random() * 0.25,
      scaleBase: 0.95 + Math.random() * 0.07,
      phase: Math.random() * Math.PI * 2,
      arrived: false,
      arriveAt: 0,
      pop: 0,
      scatterAngle: Math.random() * Math.PI * 2,
      scatterR: 0.36 + Math.random() * 0.62,
      scatterSpeed: (Math.random() < 0.5 ? -1 : 1) * (0.24 + Math.random() * 0.34),
      scatterPhase: Math.random() * Math.PI * 2,
      scatterAt: 0,
      burstFrom: null
    };
  });
}

function getPillSprite(node) {
  const sf = sizeFactor();
  const key = `${node.text}|${node.colorIdx}|${fontFamily}|${sf.toFixed(3)}`;
  if (pillSprites.has(key)) return pillSprites.get(key);

  const pal = NY_PALETTE[node.colorIdx % NY_PALETTE.length];
  const fontSize = 10.6 * sf;
  const font = `600 ${fontSize}px ${fontFamily}`;
  const maxTextW = 47 * sf;
  let text = node.text;
  let textW = measureTextWidth(font, text);
  if (textW > maxTextW) {
    let lo = 1;
    let hi = text.length;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (measureTextWidth(font, `${text.slice(0, mid)}…`) <= maxTextW) lo = mid;
      else hi = mid - 1;
    }
    text = `${text.slice(0, Math.max(1, lo))}…`;
    textW = measureTextWidth(font, text);
  }

  const padX = 5.4 * sf;
  const w = textW + padX * 2;
  const h = 19.5 * sf;
  const pad = 9 * sf;
  const sprite = document.createElement('canvas');
  sprite.width = Math.ceil((w + pad * 2) * SPRITE_SCALE);
  sprite.height = Math.ceil((h + pad * 2) * SPRITE_SCALE);
  const s = sprite.getContext('2d');
  s.scale(SPRITE_SCALE, SPRITE_SCALE);

  s.save();
  s.shadowColor = pal.glow;
  s.shadowBlur = 10 * sf;
  roundRectOn(s, pad, pad, w, h, h / 2);
  s.fillStyle = pal.bg;
  s.fill();
  s.restore();

  s.save();
  roundRectOn(s, pad, pad, w, h, h / 2);
  s.clip();
  const gloss = s.createLinearGradient(0, pad, 0, pad + h);
  gloss.addColorStop(0, 'rgba(255,255,255,0.3)');
  gloss.addColorStop(0.55, 'rgba(255,255,255,0)');
  gloss.addColorStop(1, 'rgba(0,0,0,0.12)');
  s.fillStyle = gloss;
  s.fillRect(pad, pad, w, h);
  s.restore();

  roundRectOn(s, pad + 0.5, pad + 0.5, w - 1, h - 1, (h - 1) / 2);
  s.strokeStyle = 'rgba(255,255,255,0.34)';
  s.lineWidth = Math.max(0.7, 0.85 * sf);
  s.stroke();

  s.font = font;
  s.textAlign = 'center';
  s.textBaseline = 'middle';
  s.fillStyle = pal.fg;
  s.fillText(text, pad + w / 2, pad + h / 2 + 0.6 * sf);

  const result = { canvas: sprite, w, h, pad };
  pillSprites.set(key, result);
  return result;
}

function prewarmPillSprites() {
  for (const node of nodes) getPillSprite(node);
}

function drawNodePill(node, x, y, scale, alpha, rot) {
  if (alpha <= 0.01) return;
  const sp = getPillSprite(node);
  const destW = (sp.w + sp.pad * 2) * scale;
  const destH = (sp.h + sp.pad * 2) * scale;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.globalAlpha = alpha;
  ctx.drawImage(sp.canvas, -destW / 2, -destH / 2, destW, destH);
  ctx.restore();
}

function getDockPose(node) {
  return {
    x: node.target.x + Math.sin(vt * 1.2 + node.phase) * 0.9,
    y: node.target.y + Math.cos(vt * 1.1 + node.phase) * 1.0,
    rot: node.target.rot + Math.sin(vt * 1.4 + node.phase) * 0.014,
    scale: sizeFactor() * node.scaleBase,
    alpha: 0.98
  };
}

function getFlightPose(node, progress) {
  const e = easeInOutCubic(progress);
  const u = 1 - e;
  return {
    x: u * u * node.originX + 2 * u * e * node.ctrlX + e * e * node.target.x,
    y: u * u * node.originY + 2 * u * e * node.ctrlY + e * e * node.target.y,
    rot: lerp(0, node.target.rot, easeOutCubic(progress)) + Math.sin(progress * Math.PI * 2 + node.phase) * 0.18 * (1 - progress),
    scale: sizeFactor() * node.scaleBase * lerp(0.5, 1, easeOutCubic(progress)),
    alpha: Math.min(1, progress * 3)
  };
}

function getScatterPos(node, atTime) {
  const maxR = Math.min(W * 0.43, layout.digitH * 2.05);
  const rx = maxR * node.scatterR;
  const ry = rx * 0.62;
  const ang = node.scatterAngle + atTime * node.scatterSpeed;
  return {
    x: layout.cx + Math.cos(ang) * rx,
    y: layout.cy + Math.sin(ang) * ry + Math.sin(ang * 2 + node.scatterPhase) * 8,
    rot: node.target.rot + Math.sin(ang * 1.4 + node.scatterPhase) * 0.5,
    scale: sizeFactor() * node.scaleBase * (0.9 + 0.08 * Math.sin(ang * 2.2 + node.phase)),
    alpha: 0.96
  };
}

function captureCurrentPose(node) {
  if (mode === 'firework') return getScatterPos(node, vt);
  if (mode === 'growing') {
    if (!node.arrived) {
      if (vt < node.spawnAt) {
        return { x: node.originX, y: node.originY, rot: 0, scale: sizeFactor() * node.scaleBase * 0.5, alpha: 0 };
      }
      const progress = clamp((vt - node.spawnAt) / node.flyDur, 0, 1);
      return getFlightPose(node, progress);
    }
  }
  return getDockPose(node);
}

function drawFlightTrail(node, progress) {
  const pal = NY_PALETTE[node.colorIdx % NY_PALETTE.length];
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.fillStyle = pal.glow;
  for (let k = 1; k <= 3; k++) {
    const p = clamp(progress - k * 0.035, 0, 1);
    if (p <= 0) continue;
    const pose = getFlightPose(node, p);
    ctx.globalAlpha = 0.18 * (1 - k / 4) * Math.min(1, progress * 2);
    ctx.beginPath();
    ctx.arc(pose.x, pose.y, 2.2 * sizeFactor(), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function spawnFirework(x, y, opts = {}) {
  if (!layout) return;
  const count = opts.count || 28;
  const colors = opts.colors && opts.colors.length ? opts.colors : [pick(FIREWORK_COLORS), pick(FIREWORK_COLORS)];
  const radius = opts.radius || layout.digitH * 0.55;
  const sparks = [];
  for (let i = 0; i < count; i++) {
    const angle = (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.24;
    const speed = radius * (0.62 + Math.random() * 0.52);
    const life = 0.95 + Math.random() * 0.55;
    sparks.push({
      angle,
      speed,
      life,
      size: 1.5 + Math.random() * 1.7,
      color: colors[i % colors.length],
      gravity: 24 + Math.random() * 24,
      delay: Math.random() * 0.08,
      seed: Math.random() * 10
    });
  }
  fireworks.push({ x, y, radius, age: 0, life: 1.55, color: colors[0], sparks });
  if (fireworks.length > 14) fireworks.shift();
}

function spawnGrandBurst(scale = 1) {
  if (!layout) return;
  const cols = [pick(FIREWORK_COLORS), '#FFD36E', pick(FIREWORK_COLORS)];
  const rx = layout.totalW / 2;
  const top = layout.top;
  const bottom = layout.bottom;
  const cx = layout.cx;
  const pts = [
    [cx - rx * 0.72, top + layout.digitH * 0.12],
    [cx + rx * 0.72, top + layout.digitH * 0.16],
    [cx - rx * 0.35, bottom - layout.digitH * 0.02],
    [cx + rx * 0.3, bottom - layout.digitH * 0.02],
    [cx, top + layout.digitH * 0.25]
  ];
  pts.forEach(([px, py], index) => {
    if (index === 4 && scale < 0.95) return;
    spawnFirework(clamp(px, 30, W - 30), clamp(py, 40, H - 140), {
      colors: [cols[index % cols.length], cols[(index + 1) % cols.length]],
      radius: layout.digitH * (0.38 + Math.random() * 0.2) * scale,
      count: Math.round(26 * Math.min(1.25, scale))
    });
  });
}

function scheduleAmbientFirework() {
  if (!layout) return;
  if (mode === 'firework') {
    spawnFirework(lerp(W * 0.12, W * 0.88, Math.random()), lerp(H * 0.12, H * 0.42, Math.random()), {
      radius: layout.digitH * (0.42 + Math.random() * 0.35),
      count: 24 + Math.floor(Math.random() * 8)
    });
    ambientTimer = 0.45 + Math.random() * 0.55;
  } else {
    spawnFirework(lerp(W * 0.12, W * 0.88, Math.random()), lerp(H * 0.1, H * 0.36, Math.random()), {
      radius: layout.digitH * (0.4 + Math.random() * 0.35),
      count: 24 + Math.floor(Math.random() * 8)
    });
    ambientTimer = 0.95 + Math.random() * 1.0;
  }
}

function spawnArrivalSpark(node) {
  for (let i = 0; i < 3; i++) {
    const angle = Math.random() * Math.PI * 2;
    const speed = 12 + Math.random() * 26;
    sparkles.push({
      x: node.target.x,
      y: node.target.y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - 8,
      life: 0.5 + Math.random() * 0.3,
      maxLife: 0.8,
      size: 1 + Math.random() * 1.4,
      color: Math.random() < 0.5 ? '#FFE3A0' : '#FFB08A'
    });
  }
  if (sparkles.length > 140) sparkles.splice(0, sparkles.length - 140);
}

function updateSparkles(dt) {
  if (!sparkles.length) return;
  for (const sp of sparkles) {
    sp.life -= dt;
    sp.x += sp.vx * dt;
    sp.y += sp.vy * dt;
    sp.vy += 34 * dt;
    sp.vx *= Math.max(0, 1 - 1.6 * dt);
    sp.vy *= Math.max(0, 1 - 0.7 * dt);
  }
  sparkles = sparkles.filter(sp => sp.life > 0);
}

function updateEmbers(dt) {
  for (const e of embers) {
    e.y -= e.speed * dt;
    e.x += Math.sin(vt * 0.7 + e.phase) * e.drift * dt;
    if (e.y < -12) {
      e.y = H + 12;
      e.x = Math.random() * W;
    }
  }
}

function drawAura() {
  if (!glowSprite) return;
  const progress = mode === 'firework' || mode === 'formed'
    ? 1
    : clamp(filledCount / Math.max(1, nodes.length), 0, 1);
  const pulse = 0.92 + 0.08 * Math.sin(vt * 1.6);
  const gw = layout.totalW * 1.45;
  const gh = layout.digitH * 2.4;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.globalAlpha = (0.38 + 0.34 * progress) * pulse;
  ctx.drawImage(glowSprite, layout.cx - gw / 2, layout.cy - gh / 2, gw, gh);
  ctx.restore();
}

function drawEmbers() {
  if (!embers.length) return;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (const e of embers) {
    const alpha = 0.22 + 0.32 * (0.5 + 0.5 * Math.sin(vt * 1.7 + e.phase));
    ctx.globalAlpha = alpha;
    ctx.fillStyle = e.color;
    ctx.beginPath();
    ctx.arc(e.x, e.y, e.r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawFireworks() {
  if (!fireworks.length) return;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.lineCap = 'round';
  for (const fw of fireworks) {
    if (fw.age > fw.life) continue;
    if (fw.age < 0.3 && glowSprite) {
      const a = Math.pow(1 - fw.age / 0.3, 2) * 0.85;
      const size = fw.radius * 1.25 * (0.5 + fw.age / 0.3);
      ctx.globalAlpha = a;
      ctx.drawImage(glowSprite, fw.x - size / 2, fw.y - size / 2, size, size);
    }
    for (const sp of fw.sparks) {
      const t = fw.age - sp.delay;
      if (t <= 0 || t >= sp.life) continue;
      const spread = 1 - Math.pow(1 - Math.min(1, t / sp.life), 2.2);
      const dist = sp.speed * spread;
      const x = fw.x + Math.cos(sp.angle) * dist;
      const y = fw.y + Math.sin(sp.angle) * dist + sp.gravity * t * t;
      const tPrev = Math.max(0, t - 0.035);
      const spreadPrev = 1 - Math.pow(1 - Math.min(1, tPrev / sp.life), 2.2);
      const px = fw.x + Math.cos(sp.angle) * sp.speed * spreadPrev;
      const py = fw.y + Math.sin(sp.angle) * sp.speed * spreadPrev + sp.gravity * tPrev * tPrev;
      const alpha = Math.pow(1 - t / sp.life, 1.35) * (0.78 + 0.22 * Math.sin(t * 38 + sp.seed));
      const a = Math.max(0, Math.min(1, alpha));
      ctx.strokeStyle = sp.color;
      ctx.globalAlpha = a * 0.28;
      ctx.lineWidth = sp.size * 3;
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(x, y);
      ctx.stroke();
      ctx.globalAlpha = a;
      ctx.lineWidth = sp.size;
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(x, y);
      ctx.stroke();
      ctx.fillStyle = '#FFF9E8';
      ctx.globalAlpha = a;
      ctx.beginPath();
      ctx.arc(x, y, sp.size * 0.65, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

function drawGrowingScene() {
  const flying = [];
  for (const node of nodes) {
    if (vt < node.spawnAt) continue;
    if (node.arrived) {
      const pose = getDockPose(node);
      const pop = node.pop > 0 ? 1 + Math.sin(node.pop * Math.PI) * 0.12 : 1;
      const scale = pose.scale * pop * (1 + 0.014 * Math.sin(vt * 1.9 + node.phase));
      drawNodePill(node, pose.x, pose.y, scale, pose.alpha, pose.rot);
    } else {
      flying.push(node);
    }
  }
  for (const node of flying) {
    const progress = clamp((vt - node.spawnAt) / node.flyDur, 0, 1);
    const pose = getFlightPose(node, progress);
    drawFlightTrail(node, progress);
    drawNodePill(node, pose.x, pose.y, pose.scale, pose.alpha, pose.rot);
  }
}

function drawFireworkScene() {
  for (const node of nodes) {
    const target = getScatterPos(node, vt);
    const progress = clamp((vt - node.scatterAt) / 0.78, 0, 1);
    const e = easeOutCubic(progress);
    const from = node.burstFrom || target;
    const x = lerp(from.x, target.x, e);
    const y = lerp(from.y, target.y, e) - Math.sin(e * Math.PI) * 24 * sizeFactor();
    const scale = lerp(from.scale, target.scale, e) * (1 + 0.018 * Math.sin(vt * 1.8 + node.phase));
    const rot = lerp(from.rot, target.rot, e);
    const alpha = lerp(from.alpha, target.alpha, e);
    drawNodePill(node, x, y, scale, alpha, rot);
  }
}

function drawSparkles() {
  if (!sparkles.length) return;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (const sp of sparkles) {
    const alpha = clamp(sp.life / sp.maxLife, 0, 1);
    ctx.globalAlpha = alpha;
    ctx.fillStyle = sp.color;
    ctx.beginPath();
    ctx.arc(sp.x, sp.y, sp.size * (0.5 + alpha * 0.6), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function getCaptionText() {
  const name = String(friendName || '亲爱的').trim() || '亲爱的';
  const narrow = W < 620;
  if (mode === 'firework') {
    return narrow ? `点一下 · 重新聚成 ${yearTarget}` : `烟花散开 · 点一下重新聚成 ${yearTarget}`;
  }
  if (mode === 'formed') {
    return narrow ? `${name}，元旦快乐` : `${name}，元旦快乐 · 点一下散成烟花`;
  }
  return narrow ? `祝福正慢慢聚成 ${yearTarget}` : `${name} 的祝福，正慢慢聚成 ${yearTarget}`;
}

function getCaptionSprite(text) {
  const key = `${text}|${W < 560 ? 'n' : 'w'}|${sizeFactor().toFixed(2)}`;
  if (captionCache.has(key)) return captionCache.get(key);

  const narrow = W < 560;
  const sf = clamp(sizeFactor(), 0.86, 1.06);
  const fontSize = (narrow ? 11.5 : 13.5) * sf;
  const font = `600 ${fontSize}px ${fontFamily}`;
  const textW = measureTextWidth(font, text);
  const padX = 18 * sf;
  const w = textW + padX * 2;
  const h = fontSize + 16 * sf;
  const pad = 10 * sf;

  const sprite = document.createElement('canvas');
  sprite.width = Math.ceil((w + pad * 2) * SPRITE_SCALE);
  sprite.height = Math.ceil((h + pad * 2) * SPRITE_SCALE);
  const s = sprite.getContext('2d');
  s.scale(SPRITE_SCALE, SPRITE_SCALE);

  s.save();
  s.shadowColor = 'rgba(0,0,0,0.4)';
  s.shadowBlur = 10 * sf;
  s.shadowOffsetY = 3 * sf;
  roundRectOn(s, pad, pad, w, h, h / 2);
  s.fillStyle = 'rgba(14,17,36,0.76)';
  s.fill();
  s.restore();

  roundRectOn(s, pad + 0.6, pad + 0.6, w - 1.2, h - 1.2, (h - 1.2) / 2);
  s.strokeStyle = 'rgba(246,210,140,0.72)';
  s.lineWidth = 1;
  s.stroke();

  s.fillStyle = '#F6D28C';
  drawDiamond(s, pad + 8.5 * sf, pad + h / 2, 1.9 * sf);
  drawDiamond(s, pad + w - 8.5 * sf, pad + h / 2, 1.9 * sf);

  s.font = font;
  s.textAlign = 'center';
  s.textBaseline = 'middle';
  s.fillStyle = '#FFF4DB';
  s.fillText(text, pad + w / 2, pad + h / 2 + 0.5);

  const result = { canvas: sprite, w, h, pad };
  captionCache.set(key, result);
  return result;
}

function drawCaption() {
  const sp = getCaptionSprite(getCaptionText());
  const fade = mode === 'growing' ? clamp((vt - 0.8) / 0.9, 0, 1) : clamp((vt - 0.35) / 0.55, 0, 1);
  if (fade <= 0.01) return;
  const y = layout.captionY + Math.sin(vt * 1.2) * 2;
  const destW = sp.w + sp.pad * 2;
  const destH = sp.h + sp.pad * 2;
  ctx.save();
  ctx.globalAlpha = fade * 0.96;
  ctx.drawImage(sp.canvas, layout.cx - destW / 2, y - destH / 2, destW, destH);
  ctx.restore();
}

function draw() {
  if (!ctx || !layout) return;
  ctx.clearRect(0, 0, W, H);
  if (mode === 'idle') return;
  drawAura();
  drawEmbers();
  drawFireworks();
  if (mode === 'firework') drawFireworkScene();
  else if (mode === 'growing' || mode === 'formed') drawGrowingScene();
  drawSparkles();
  drawCaption();
}

function update(dt) {
  updateEmbers(dt);

  for (const fw of fireworks) fw.age += dt;
  fireworks = fireworks.filter(fw => fw.age <= fw.life);

  ambientTimer -= dt;
  if (ambientTimer <= 0) scheduleAmbientFirework();

  for (const node of nodes) {
    if (node.pop > 0) node.pop = Math.max(0, node.pop - dt * 2.4);
  }

  if (mode === 'growing') {
    let newlyArrived = false;
    for (const node of nodes) {
      if (!node.arrived && vt >= node.spawnAt + node.flyDur) {
        node.arrived = true;
        node.arriveAt = vt;
        node.pop = 1;
        filledCount++;
        spawnArrivalSpark(node);
        newlyArrived = true;
      }
    }
    if (newlyArrived && nodes.length && filledCount >= nodes.length) {
      mode = 'formed';
      formed = true;
      syncToggleButton();
      spawnGrandBurst(1);
      if (typeof onCompleteCallback === 'function') {
        try { onCompleteCallback(); } catch (e) { console.warn(e); }
      }
    }
  }

  updateSparkles(dt);
}

function frame(ts) {
  if (mode === 'idle') return;
  rafId = requestAnimationFrame(frame);
  if (paused) {
    lastTs = 0;
    return;
  }
  if (!lastTs) lastTs = ts;
  const dt = Math.min((ts - lastTs) / 1000, 0.05);
  lastTs = ts;
  vt += dt;
  update(dt);
  draw();
}

function syncToggleButton() {
  if (canvas) canvas.dataset.mode = mode;
  const btn = document.getElementById('play-tree-toggle');
  if (!btn) return;
  const inFirework = mode === 'firework';
  const active = mode === 'growing' || mode === 'formed' || inFirework;
  btn.classList.toggle('active', inFirework);
  btn.disabled = !active;
  const label = inFirework ? `重新聚成 ${yearTarget}` : `把 ${yearTarget} 散成烟花`;
  btn.title = label;
  btn.setAttribute('aria-label', label);
  btn.innerHTML = `<i class="fa ${inFirework ? 'fa-magic' : 'fa-fire'}"></i><span class="play-ctrl-label">${inFirework ? '聚成字' : '散烟花'}</span>`;
}

function triggerBurst() {
  if (mode !== 'growing' && mode !== 'formed') return;
  const captured = nodes.map(node => captureCurrentPose(node));
  mode = 'firework';
  for (let i = 0; i < nodes.length; i++) {
    nodes[i].burstFrom = captured[i];
    nodes[i].scatterAt = vt;
  }
  spawnGrandBurst(0.82);
  ambientTimer = 0.15;
  syncToggleButton();
}

function triggerRegrow() {
  if (mode !== 'firework') return;
  const spacing = getSpawnSpacing();
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    const from = getScatterPos(node, vt);
    const dx = node.target.x - from.x;
    const dy = node.target.y - from.y;
    const dist = Math.hypot(dx, dy) || 1;
    const bend = Math.sin(node.id * 12.9898 + vt * 0.8) * Math.min(dist * 0.2, 110);
    node.originX = from.x;
    node.originY = from.y;
    node.ctrlX = (from.x + node.target.x) / 2 - (dy / dist) * bend;
    node.ctrlY = (from.y + node.target.y) / 2 + (dx / dist) * bend;
    node.spawnAt = 0.2 + i * spacing * 0.68;
    node.flyDur = 0.88 + Math.random() * 0.22;
    node.arrived = false;
    node.pop = 0;
    node.arriveAt = 0;
  }
  filledCount = 0;
  formed = false;
  mode = 'growing';
  vt = 0;
  lastTs = 0;
  sparkles = [];
  fireworks = [];
  ambientTimer = 0.3;
  syncToggleButton();
}

export function startNewYearScene(state, options = {}) {
  stopNewYearScene();
  canvas = document.getElementById('newyear-canvas');
  if (!canvas) return;
  ctx = canvas.getContext('2d');
  if (!ctx) return;

  stateRef = state || {};
  friendName = stateRef.friendName || '亲爱的';
  const fontKey = (FONT_STYLES.find(f => f.value === stateRef.selectedFont) || FONT_STYLES[0]).value;
  fontFamily = FONT_FAMILIES[fontKey] || FONT_FAMILIES.round;
  onCompleteCallback = options.onComplete || null;
  yearTarget = getNewYearYear();

  mode = 'growing';
  vt = 0;
  lastTs = 0;
  paused = false;
  formed = false;
  filledCount = 0;
  sparkles = [];
  fireworks = [];
  embers = [];
  ambientTimer = 0.3;

  resizeCanvas();
  resizeHandler = () => resizeCanvas();
  window.addEventListener('resize', resizeHandler);

  const texts = formatTexts(stateRef);
  nodes = buildNodes(texts);
  prewarmPillSprites();

  syncToggleButton();
  rafId = requestAnimationFrame(frame);
}

export function stopNewYearScene() {
  if (rafId) {
    cancelAnimationFrame(rafId);
    rafId = null;
  }
  if (resizeHandler) {
    window.removeEventListener('resize', resizeHandler);
    resizeHandler = null;
  }
  if (ctx && canvas) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
  }
  nodes = [];
  embers = [];
  sparkles = [];
  fireworks = [];
  pillSprites = new Map();
  captionCache = new Map();
  glowSprite = null;
  mode = 'idle';
  vt = 0;
  lastTs = 0;
  paused = false;
  formed = false;
  filledCount = 0;
  ambientTimer = 0;
  onCompleteCallback = null;
  stateRef = null;
  if (canvas) canvas.dataset.mode = 'idle';
  const btn = document.getElementById('play-tree-toggle');
  if (btn) {
    btn.classList.remove('active');
    btn.disabled = false;
    btn.title = '把新年祝福散成烟花';
    btn.setAttribute('aria-label', '把新年祝福散成烟花');
    btn.innerHTML = '<i class="fa fa-fire"></i><span class="play-ctrl-label">散烟花</span>';
  }
}

export function pauseNewYearScene() {
  if (mode !== 'idle') {
    paused = true;
    lastTs = 0;
  }
}

export function resumeNewYearScene() {
  if (mode !== 'idle') {
    paused = false;
    lastTs = 0;
  }
}

export function toggleNewYearScene() {
  if (mode === 'firework') triggerRegrow();
  else if (mode === 'growing' || mode === 'formed') triggerBurst();
}

export function hitTestNewYear(clientX, clientY) {
  if (mode === 'idle' || !layout) return false;
  if (mode === 'firework') {
    const maxR = Math.min(W * 0.43, layout.digitH * 2.05);
    const rx = maxR * 1.02;
    const ry = maxR * 0.62 + 30;
    const dx = (clientX - layout.cx) / rx;
    const dy = (clientY - layout.cy) / ry;
    return dx * dx + dy * dy <= 1;
  }
  return (
    clientX >= layout.cx - layout.totalW / 2 - 36 &&
    clientX <= layout.cx + layout.totalW / 2 + 36 &&
    clientY >= layout.top - 44 &&
    clientY <= layout.bottom + 48
  );
}

export function getNewYearSceneMode() {
  return mode;
}