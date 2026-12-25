/**
 * 文字圣诞树（仅圣诞限定播放页）
 * 飘出的祝福文字被圣诞树吸引，沿光轨飞入，从树底到树顶一圈圈堆积成树；
 * 成树后缓慢自转，点击树或控制条上的树按钮可散成星河，再重新聚成树。
 */
import { FONT_STYLES } from './config.js?v=2026122521';

const XMAS_PALETTE = [
  { bg: '#C9403A', fg: '#FFF8EC', glow: 'rgba(201,64,58,0.6)' },
  { bg: '#2F7D5B', fg: '#FFF8EC', glow: 'rgba(47,125,91,0.6)' },
  { bg: '#F0D58C', fg: '#5A4210', glow: 'rgba(240,213,140,0.65)' },
  { bg: '#6E97CC', fg: '#FFFFFF', glow: 'rgba(110,151,204,0.6)' },
  { bg: '#FFF4DC', fg: '#8A4B2A', glow: 'rgba(255,244,220,0.6)' }
];

const LIGHT_COLORS = [
  { core: '#FFF7D6', halo: 'rgba(255,244,210,0.22)' },
  { core: '#F6D77E', halo: 'rgba(246,215,126,0.24)' },
  { core: '#FF9C86', halo: 'rgba(255,156,134,0.22)' },
  { core: '#A8E0BF', halo: 'rgba(168,224,191,0.22)' },
  { core: '#B7D3FA', halo: 'rgba(183,211,250,0.22)' }
];

const DUST_COLORS = ['#FFF3D0', '#F6D77E', '#FF9C86', '#A8E0BF', '#B7D3FA', '#FFD8A8'];

const FONT_FAMILIES = {
  round: '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans SC", sans-serif',
  serif: '"Songti SC", "SimSun", "Noto Serif CJK SC", Georgia, serif',
  sans: '"PingFang SC", "Microsoft YaHei", "Helvetica Neue", Arial, sans-serif',
  kai: '"Kaiti SC", "STKaiti", "KaiTi", "Noto Serif CJK SC", serif'
};

const ROT_SPEED = 0.24;
const GALAXY_Y_RATIO = 0.47;

let canvas = null;
let ctx = null;
let rafId = null;
let resizeHandler = null;

let W = 0;
let H = 0;
let dpr = 1;
let layout = null;

let nodes = [];
let lights = [];
let galaxyDust = [];
let sparkles = [];

const SPRITE_SCALE = 2;
const STAR_BASE_R = 16;
let pillSprites = new Map();
let starGlowSprite = null;
let baseBackdropSprite = null;
let treeAuraGradient = null;
let captionCache = new Map();
let galaxyWideGlow = null;
let galaxyCoreGlow = null;

let mode = 'idle'; // idle | growing | tree | galaxy
let vt = 0;
let lastTs = 0;
let paused = false;
let formed = false;
let filledCount = 0;

let fontFamily = FONT_FAMILIES.round;
let friendName = '亲爱的';
let stateRef = null;
let onCompleteCallback = null;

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

function sizeFactor() {
  if (!layout) return 1;
  return clamp(layout.R / 145, 0.7, 1.25);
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

function roundRect(x, y, w, h, r) {
  roundRectOn(ctx, x, y, w, h, r);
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

function resetRenderCaches() {
  pillSprites = new Map();
  starGlowSprite = null;
  treeAuraGradient = null;
  captionCache = new Map();
  baseBackdropSprite = buildBaseBackdropSprite();
}

function drawStarPath(c, r) {
  c.beginPath();
  for (let i = 0; i < 10; i++) {
    const rad = i % 2 === 0 ? r : r * 0.46;
    const a = -Math.PI / 2 + i * Math.PI / 5;
    const px = Math.cos(a) * rad;
    const py = Math.sin(a) * rad;
    if (i === 0) c.moveTo(px, py);
    else c.lineTo(px, py);
  }
  c.closePath();
}

function computeLayout() {
  const portrait = H > W * 1.2;
  const reserve = 132;
  const baseY = Math.max(H * 0.58, Math.min(H * (portrait ? 0.8 : 0.805), H - reserve));
  const Ht = Math.max(140, Math.min(baseY - 94, W * 1.05, 540));
  const R = Math.max(52, Math.min(Ht * 0.37, W * 0.31));
  layout = {
    cx: W / 2,
    baseY,
    Ht,
    R,
    topY: baseY - Ht,
    portrait
  };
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
  buildLights();
  buildGalaxyDust();
  if (nodes.length) prewarmPillSprites();
  if (mode !== 'idle') draw();
}

function prewarmPillSprites() {
  for (const node of nodes) getPillSprite(node);
}

function getPillSprite(node) {
  const key = `${node.text}|${node.paletteIndex}`;
  let sprite = pillSprites.get(key);
  if (sprite) return sprite;

  const sf = sizeFactor();
  const pal = XMAS_PALETTE[node.paletteIndex % XMAS_PALETTE.length];
  const fontPxBase = Math.max(8.5, 10.5 * sf);
  const padXBase = 5.6 * sf;
  const pillHBase = Math.max(12, 18.5 * sf);
  const textWBase = Math.min(node.textWidthRatio * fontPxBase, 90 * sf);
  const pillWBase = textWBase + padXBase * 2;
  const blur = 8 * sf;
  const margin = Math.ceil(blur * 1.8 + 4);
  const w = pillWBase + margin * 2;
  const h = pillHBase + margin * 2;

  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.ceil(w * SPRITE_SCALE));
  c.height = Math.max(1, Math.ceil(h * SPRITE_SCALE));
  const s = c.getContext('2d');
  if (!s) return { canvas: c, w, h, margin };

  s.setTransform(SPRITE_SCALE, 0, 0, SPRITE_SCALE, 0, 0);
  s.save();
  s.shadowColor = pal.glow;
  s.shadowBlur = blur;
  s.fillStyle = pal.bg;
  roundRectOn(s, margin, margin, pillWBase, pillHBase, pillHBase / 2);
  s.fill();
  s.shadowBlur = 0;
  s.shadowColor = 'transparent';
  s.strokeStyle = 'rgba(255,255,255,0.3)';
  s.lineWidth = Math.max(0.6, 0.8 * sf);
  s.stroke();
  s.fillStyle = pal.fg;
  s.font = `600 ${fontPxBase}px ${fontFamily}`;
  s.textAlign = 'center';
  s.textBaseline = 'middle';
  s.fillText(node.text, margin + pillWBase / 2, margin + pillHBase / 2 + 0.6, textWBase);
  s.restore();

  sprite = { canvas: c, w, h, margin };
  pillSprites.set(key, sprite);
  return sprite;
}

function buildLights() {
  const total = 76;
  lights = [];
  for (let i = 0; i < total; i++) {
    const t = (i + 0.5) / total;
    const color = LIGHT_COLORS[i % LIGHT_COLORS.length];
    lights.push({
      t,
      angle: t * Math.PI * 2 * 4.6 + Math.sin(i * 1.7) * 0.45,
      radFrac: Math.max(0.03, Math.pow(1 - t, 0.92)) * 1.03,
      size: 0.85 + (i % 3) * 0.16,
      color: color.core,
      halo: color.halo,
      phase: i * 1.37
    });
  }
}

function buildGalaxyDust() {
  galaxyDust = [];
  for (let i = 0; i < 130; i++) {
    const rFrac = 0.1 + Math.pow(Math.random(), 0.72) * 0.9;
    galaxyDust.push({
      angle: Math.random() * Math.PI * 2,
      rFrac,
      speed: 0.22 + (1 - rFrac) * 0.42 + Math.random() * 0.16,
      size: 0.7 + Math.random() * 1.9,
      color: DUST_COLORS[i % DUST_COLORS.length],
      alpha: 0.3 + Math.random() * 0.6,
      phase: Math.random() * Math.PI * 2
    });
  }
}

function formatTexts(state) {
  const name = state.friendName || '亲爱的';
  let list = Array.isArray(state.floatTexts) && state.floatTexts.length
    ? state.floatTexts
    : ['愿你被这个世界温柔以待'];
  list = list
    .map(text => String(text).replace(/{name}/g, name).replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  if (!list.length) list = [`${name}，Merry Christmas`];
  return list;
}

function buildSlots(texts, state) {
  const density = state.density || 'medium';
  const total = density === 'low' ? 70 : density === 'high' ? 104 : 88;
  const layerCount = 15;
  const weights = [];
  for (let j = 0; j < layerCount; j++) {
    const t = (j + 0.5) / layerCount;
    weights.push(0.36 + 0.64 * (1 - t));
  }
  const weightSum = weights.reduce((a, b) => a + b, 0);
  const counts = weights.map(w => Math.max(2, Math.round(total * w / weightSum)));
  let sum = counts.reduce((a, b) => a + b, 0);
  let cursor = 0;
  while (sum < total) {
    counts[cursor % layerCount]++;
    sum++;
    cursor++;
  }
  while (sum > total) {
    const idx = counts.findIndex((c, i) => c > 3 && i % 2 === (cursor % 2));
    if (idx < 0) break;
    counts[idx]--;
    sum--;
    cursor++;
  }

  const densitySpacing = density === 'low' ? 0.13 : density === 'high' ? 0.105 : 0.12;
  const startPalette = {
    'xmas-red': 0,
    'xmas-green': 1,
    'xmas-gold': 2,
    'xmas-blue': 3
  }[state.selectedColor];
  let paletteCursor = Number.isInteger(startPalette) ? startPalette : 0;
  let textCursor = 0;

  const measure = document.createElement('canvas').getContext('2d');
  if (measure) measure.font = `600 100px ${fontFamily}`;
  const widths = texts.map(text => {
    if (!measure) return text.length * 100;
    return measure.measureText(text).width;
  });

  const result = [];
  for (let j = 0; j < layerCount; j++) {
    const count = counts[j];
    const t = (j + 0.55) / layerCount;
    const layerOffset = j * 0.68 + (j % 2 ? Math.PI / count : 0);
    for (let k = 0; k < count; k++) {
      const textIndex = textCursor % texts.length;
      const angle = layerOffset + (k / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.24;
      const radial = 0.8 + Math.random() * 0.2;
      const originAngle = Math.random() * Math.PI * 2;
      const originRadius = 0.36 + Math.random() * 0.34;
      result.push({
        text: texts[textIndex],
        textWidthRatio: widths[textIndex] / 100,
        t,
        angle,
        radFrac: Math.max(0.025, Math.pow(1 - t, 0.92)) * radial,
        paletteIndex: paletteCursor % XMAS_PALETTE.length,
        size: 0.84 + Math.random() * 0.26,
        originAngle,
        originRadius,
        bend: (Math.random() < 0.5 ? -1 : 1) * (28 + Math.random() * 72),
        spawnAt: 0.9 + result.length * densitySpacing,
        flyDur: 0.88 + Math.random() * 0.16,
        state: 'waiting',
        arrivedAt: null,
        fromGalaxy: false,
        burstFrom: null,
        burstAt: 0,
        galaxy: null
      });
      textCursor++;
      paletteCursor++;
    }
  }
  return result;
}

function projectTarget(node, rot) {
  const angle = node.angle + rot;
  const depth = Math.sin(angle);
  const rad = layout.R * node.radFrac;
  return {
    x: layout.cx + Math.cos(angle) * rad,
    y: layout.baseY - 4 - layout.Ht * node.t + depth * layout.R * 0.035,
    depth,
    scale: (0.74 + 0.26 * (depth + 1) / 2) * node.size,
    alpha: 0.52 + 0.48 * (depth + 1) / 2
  };
}

function galaxyCenterY() {
  return layout.baseY - layout.Ht * GALAXY_Y_RATIO;
}

function galaxyMaxRadius() {
  return Math.min(layout.R * 2.15, W * 0.44);
}

function galaxyPosition(node, atTime) {
  const cfg = node.galaxy;
  const maxR = galaxyMaxRadius();
  const rx = maxR * cfg.rFrac;
  const ang = cfg.angle + atTime * cfg.speed;
  const depth = Math.sin(ang);
  return {
    x: layout.cx + Math.cos(ang) * rx,
    y: galaxyCenterY() + Math.sin(ang) * rx * 0.46 + Math.sin(ang * 2 + cfg.phase) * 4 * sizeFactor(),
    depth,
    scale: (0.76 + 0.24 * (depth + 1) / 2) * node.size,
    alpha: 0.55 + 0.45 * (depth + 1) / 2
  };
}

function getOrigin(node) {
  if (node.origin && node.origin.w === W && node.origin.h === H) return node.origin;
  const cx = layout.cx;
  const cy = layout.baseY - layout.Ht * 0.45;
  const dist = Math.max(W, H) * node.originRadius;
  const x = cx + Math.cos(node.originAngle) * dist;
  const y = cy + Math.sin(node.originAngle) * dist * 0.8;
  node.origin = {
    x: clamp(x, -40, W + 40),
    y: clamp(y, -40, H + 40),
    w: W,
    h: H
  };
  return node.origin;
}

function flightPoint(node, origin, target, u) {
  const dx = target.x - origin.x;
  const dy = target.y - origin.y;
  const len = Math.hypot(dx, dy) || 1;
  const bend = node.bend * (layout.R / 145);
  const ctrlX = (origin.x + target.x) / 2 - (dy / len) * bend;
  const ctrlY = (origin.y + target.y) / 2 + (dx / len) * bend;
  const inv = 1 - u;
  return {
    x: inv * inv * origin.x + 2 * inv * u * ctrlX + u * u * target.x,
    y: inv * inv * origin.y + 2 * inv * u * ctrlY + u * u * target.y
  };
}

function getFlyingRender(node, rot) {
  const elapsed = vt - node.spawnAt;
  const raw = clamp(elapsed / node.flyDur, 0, 1);
  const u = easeOutCubic(raw);
  let origin;
  if (node.fromGalaxy) {
    const gp = galaxyPosition(node, node.spawnAt);
    origin = { x: gp.x, y: gp.y };
  } else {
    origin = getOrigin(node);
  }
  const target = projectTarget(node, rot);
  const point = flightPoint(node, origin, target, u);
  return {
    x: point.x,
    y: point.y,
    u,
    origin,
    target,
    scale: lerp(0.52, target.scale, u),
    alpha: Math.min(1, raw * 2.6) * lerp(0.85, target.alpha, u)
  };
}

function spawnSparkles(x, y, count, strength = 1, colors = DUST_COLORS, spread = 1) {
  if (!layout) return;
  const sf = sizeFactor();
  const baseSpeed = 55 * strength * (layout.R / 145);
  for (let i = 0; i < count; i++) {
    const ang = Math.random() * Math.PI * 2;
    const speed = baseSpeed * (0.35 + Math.random() * 0.9) * spread;
    const life = 0.4 + Math.random() * 0.5;
    sparkles.push({
      x,
      y,
      vx: Math.cos(ang) * speed,
      vy: Math.sin(ang) * speed - 18 * strength,
      gravity: 32 * strength,
      life,
      maxLife: life,
      size: (1 + Math.random() * 2.1) * sf,
      color: colors[Math.floor(Math.random() * colors.length)]
    });
  }
}

function spawnBurstSparkles() {
  const colors = ['#FFF3D0', '#F6D77E', '#FF9C86', '#A8E0BF', '#B7D3FA'];
  for (let i = 0; i < 95; i++) {
    const t = Math.random();
    const ang = Math.random() * Math.PI * 2;
    const radius = layout.R * (1 - t) * (0.4 + Math.random() * 0.7);
    const x = layout.cx + Math.cos(ang) * radius;
    const y = layout.baseY - layout.Ht * t;
    const dx = x - layout.cx;
    const dy = y - galaxyCenterY();
    const len = Math.hypot(dx, dy) || 1;
    const speed = 60 + Math.random() * 150;
    const life = 0.55 + Math.random() * 0.6;
    sparkles.push({
      x,
      y,
      vx: (dx / len) * speed + (Math.random() - 0.5) * 40,
      vy: (dy / len) * speed + (Math.random() - 0.5) * 40,
      gravity: 18,
      life,
      maxLife: life,
      size: 1.1 + Math.random() * 2.2,
      color: colors[Math.floor(Math.random() * colors.length)]
    });
  }
}

function spawnCompletionSparkles() {
  const colors = ['#FFF6D8', '#F6D77E', '#FFD28A', '#FFF3D0'];
  const sf = sizeFactor();
  for (let i = 0; i < 85; i++) {
    const t = Math.random();
    const ang = Math.random() * Math.PI * 2;
    const radius = layout.R * (1 - t) * 0.95;
    const x = layout.cx + Math.cos(ang) * radius;
    const y = layout.baseY - layout.Ht * t;
    const life = 0.7 + Math.random() * 0.8;
    sparkles.push({
      x,
      y,
      vx: (Math.random() - 0.5) * 34 * sf,
      vy: -(30 + Math.random() * 80) * sf,
      gravity: -8,
      life,
      maxLife: life,
      size: (1 + Math.random() * 2.4) * sf,
      color: colors[Math.floor(Math.random() * colors.length)]
    });
  }
}

function completeTree() {
  formed = true;
  mode = 'tree';
  filledCount = nodes.length;
  spawnCompletionSparkles();
  syncToggleButton();
  if (typeof onCompleteCallback === 'function') {
    const cb = onCompleteCallback;
    onCompleteCallback = null;
    cb();
  }
}

function triggerBurst() {
  if (mode !== 'growing' && mode !== 'tree') return;
  const rot = vt * ROT_SPEED;
  const sf = sizeFactor();
  const center = { x: layout.cx, y: galaxyCenterY() };

  nodes.forEach((node, i) => {
    let from;
    if (node.state === 'docked') {
      const p = projectTarget(node, rot);
      from = { x: p.x, y: p.y, scale: p.scale, alpha: p.alpha };
    } else if (node.state === 'flying' && vt >= node.spawnAt) {
      const f = getFlyingRender(node, rot);
      from = { x: f.x, y: f.y, scale: f.scale, alpha: f.alpha };
    } else {
      from = { x: center.x + (Math.random() - 0.5) * layout.R * 0.5, y: center.y, scale: 0.45, alpha: 0 };
    }
    node.state = 'burst';
    node.burstFrom = from;
    node.burstAt = vt + Math.random() * 0.16;
    node.galaxy = {
      angle: (i / Math.max(1, nodes.length)) * Math.PI * 2 + (Math.random() - 0.5) * 0.7,
      rFrac: 0.42 + Math.random() * 0.58,
      speed: 0.36 + Math.random() * 0.36,
      phase: Math.random() * Math.PI * 2
    };
  });

  mode = 'galaxy';
  formed = false;
  filledCount = 0;
  spawnBurstSparkles();
  syncToggleButton();
}

function triggerRegrow() {
  if (mode !== 'galaxy') return;
  mode = 'growing';
  formed = false;
  filledCount = 0;
  const spacingRegrow = 0.085;
  nodes.forEach((node, i) => {
    node.fromGalaxy = true;
    node.state = 'flying';
    node.spawnAt = vt + 0.12 + i * spacingRegrow;
    node.flyDur = 0.82 + Math.random() * 0.12;
    node.arrivedAt = null;
    node.burstFrom = null;
    node.bend = (Math.random() < 0.5 ? -1 : 1) * (22 + Math.random() * 58);
  });
  syncToggleButton();
}

function update(dt) {
  if (mode === 'growing') {
    const rot = vt * ROT_SPEED;
    let docked = 0;
    for (const node of nodes) {
      if (node.state === 'waiting' && vt >= node.spawnAt) {
        node.state = 'flying';
        if (!node.fromGalaxy) {
          const origin = getOrigin(node);
          spawnSparkles(origin.x, origin.y, 3, 0.35, ['#FFF3D0', '#F6D77E'], 0.6);
        }
      }
      if (node.state === 'flying' && vt >= node.spawnAt + node.flyDur) {
        node.state = 'docked';
        node.arrivedAt = vt;
        const target = projectTarget(node, rot);
        const pal = XMAS_PALETTE[node.paletteIndex % XMAS_PALETTE.length];
        spawnSparkles(target.x, target.y, 5, 0.4, [pal.bg, '#FFF3D0', '#F6D77E'], 0.65);
      }
      if (node.state === 'docked') docked++;
    }
    filledCount = docked;
    if (!formed && docked >= nodes.length) completeTree();
  }
}

function updateSparkles(dt) {
  if (!sparkles.length) return;
  for (const s of sparkles) {
    s.life -= dt;
    s.x += s.vx * dt;
    s.y += s.vy * dt;
    s.vy += s.gravity * dt;
    s.vx *= Math.max(0, 1 - 1.1 * dt);
  }
  sparkles = sparkles.filter(s => s.life > 0);
}

function drawPill(node, x, y, scale, alpha, depth = 0.5) {
  if (alpha <= 0.015 || scale <= 0.05) return;
  const sprite = getPillSprite(node);
  ctx.globalAlpha = clamp(alpha * (depth < -0.15 ? 0.86 : 1), 0, 1);
  const dw = sprite.w * scale;
  const dh = sprite.h * scale;
  ctx.drawImage(sprite.canvas, x - dw / 2, y - dh / 2, dw, dh);
  ctx.globalAlpha = 1;
}

function drawFlightTrail(node, origin, target, u) {
  if (u <= 0.03) return;
  const pal = XMAS_PALETTE[node.paletteIndex % XMAS_PALETTE.length];
  const sf = sizeFactor();
  const steps = 7;
  ctx.save();
  for (let i = 1; i <= steps; i++) {
    const uu = u - i * 0.045;
    if (uu <= 0) break;
    const p = flightPoint(node, origin, target, uu);
    const fade = (1 - i / (steps + 1)) * 0.55;
    ctx.globalAlpha = fade;
    ctx.fillStyle = pal.glow;
    ctx.beginPath();
    ctx.arc(p.x, p.y, Math.max(1.2, (2.6 - i * 0.26) * sf), 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#FFF6DC';
    ctx.beginPath();
    ctx.arc(p.x, p.y, Math.max(0.6, (1 - i * 0.1) * sf), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function getStarGlowSprite() {
  if (starGlowSprite) return starGlowSprite;
  const extent = STAR_BASE_R * 6;
  const size = extent * 2;
  const c = document.createElement('canvas');
  c.width = Math.ceil(size * SPRITE_SCALE);
  c.height = Math.ceil(size * SPRITE_SCALE);
  const s = c.getContext('2d');
  if (!s) return null;
  s.setTransform(SPRITE_SCALE, 0, 0, SPRITE_SCALE, 0, 0);

  const glow = s.createRadialGradient(extent, extent, 0, extent, extent, extent);
  glow.addColorStop(0, 'rgba(255,240,186,0.82)');
  glow.addColorStop(0.28, 'rgba(255,214,130,0.36)');
  glow.addColorStop(1, 'rgba(255,214,130,0)');
  s.fillStyle = glow;
  s.beginPath();
  s.arc(extent, extent, extent, 0, Math.PI * 2);
  s.fill();

  s.save();
  s.translate(extent, extent);
  s.shadowColor = 'rgba(255,218,130,1)';
  s.shadowBlur = 24 * (STAR_BASE_R / 12.5);
  s.fillStyle = 'rgba(255,217,120,0.92)';
  drawStarPath(s, STAR_BASE_R);
  s.fill();
  s.restore();

  starGlowSprite = { canvas: c, size };
  return starGlowSprite;
}

function drawStar(x, y, radius, alpha, shine = 1) {
  if (alpha <= 0.01) return;
  const r = radius * (1 + 0.06 * Math.sin(vt * 2.4)) * shine;
  const sprite = getStarGlowSprite();

  ctx.save();
  ctx.translate(x, y);

  if (sprite) {
    const scale = r / STAR_BASE_R;
    const size = sprite.size * scale;
    ctx.globalAlpha = alpha;
    ctx.drawImage(sprite.canvas, -size / 2, -size / 2, size, size);
    ctx.globalAlpha = 1;
  }

  // 十字星芒
  ctx.save();
  ctx.rotate(vt * 0.22);
  ctx.fillStyle = `rgba(255,244,205,${0.85 * alpha})`;
  for (let i = 0; i < 2; i++) {
    ctx.beginPath();
    ctx.moveTo(0, -r * 5.8);
    ctx.lineTo(r * 0.46, 0);
    ctx.lineTo(0, r * 5.8);
    ctx.lineTo(-r * 0.46, 0);
    ctx.closePath();
    ctx.fill();
    ctx.rotate(Math.PI / 2);
  }
  ctx.restore();

  // 五角星
  drawStarPath(ctx, r);
  ctx.globalAlpha = alpha;
  ctx.fillStyle = '#FFD978';
  ctx.fill();

  ctx.beginPath();
  ctx.arc(0, 0, r * 0.34, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255,253,240,0.98)';
  ctx.fill();
  ctx.restore();
}

function buildBaseBackdropSprite() {
  if (!ctx || !layout) return null;
  const sf = sizeFactor();
  const R = layout.R;
  const w = R * 2.2;
  const h = R * 0.84;
  const yCenter = layout.baseY + 4;
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.ceil(w * SPRITE_SCALE));
  c.height = Math.max(1, Math.ceil(h * SPRITE_SCALE));
  const s = c.getContext('2d');
  if (!s) return null;
  s.setTransform(SPRITE_SCALE, 0, 0, SPRITE_SCALE, 0, 0);

  s.save();
  s.translate(w / 2, h / 2);
  s.scale(1, 0.3);
  const glow = s.createRadialGradient(0, 0, 0, 0, 0, R * 0.95);
  glow.addColorStop(0, 'rgba(255,226,162,0.20)');
  glow.addColorStop(1, 'rgba(255,226,162,0)');
  s.fillStyle = glow;
  s.beginPath();
  s.arc(0, 0, R * 0.95, 0, Math.PI * 2);
  s.fill();
  s.restore();

  const trunkW = Math.max(8, 10 * sf);
  const trunkH = Math.max(12, 17 * sf);
  const tx = w / 2 - trunkW / 2;
  const ty = layout.baseY - trunkH * 0.55 - (yCenter - h / 2);
  const trunkGrad = s.createLinearGradient(tx, 0, tx + trunkW, 0);
  trunkGrad.addColorStop(0, '#6B4226');
  trunkGrad.addColorStop(0.5, '#9A6B40');
  trunkGrad.addColorStop(1, '#5A361E');
  s.fillStyle = trunkGrad;
  roundRectOn(s, tx, ty, trunkW, trunkH, 3.5 * sf);
  s.fill();
  s.strokeStyle = 'rgba(240,213,140,0.6)';
  s.lineWidth = Math.max(0.7, 1 * sf);
  s.beginPath();
  s.moveTo(tx + trunkW * 0.32, ty + 2);
  s.lineTo(tx + trunkW * 0.32, ty + trunkH - 2);
  s.stroke();

  return { canvas: c, x: layout.cx - w / 2, y: yCenter - h / 2, w, h };
}

function drawBaseBackdrop() {
  if (!baseBackdropSprite) baseBackdropSprite = buildBaseBackdropSprite();
  if (!baseBackdropSprite) return;
  ctx.drawImage(baseBackdropSprite.canvas, baseBackdropSprite.x, baseBackdropSprite.y, baseBackdropSprite.w, baseBackdropSprite.h);
}

function drawLights(fillRatio, rot) {
  const sf = sizeFactor();
  const limit = fillRatio + 0.02;
  for (const light of lights) {
    if (light.t > limit) continue;
    const a = light.angle + rot;
    const depth = Math.sin(a);
    const x = layout.cx + Math.cos(a) * layout.R * light.radFrac;
    const y = layout.baseY - layout.Ht * light.t + depth * layout.R * 0.035;
    const twinkle = 0.45 + 0.55 * (0.5 + 0.5 * Math.sin(vt * 3.1 + light.phase));
    const scale = (0.78 + 0.22 * (depth + 1) / 2) * light.size * sf;
    ctx.globalAlpha = (0.38 + 0.62 * (depth + 1) / 2) * twinkle;
    ctx.fillStyle = light.halo;
    ctx.beginPath();
    ctx.arc(x, y, 5 * scale, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = light.color;
    ctx.beginPath();
    ctx.arc(x, y, 1.55 * scale, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function drawGalaxyBackdrop() {
  const sf = sizeFactor();
  const maxR = galaxyMaxRadius();
  const cy = galaxyCenterY();

  if (!galaxyWideGlow) {
    galaxyWideGlow = makeRadialGlow([
      [0, 'rgba(255,236,184,0.34)'],
      [0.36, 'rgba(255,214,150,0.13)'],
      [1, 'rgba(255,214,150,0)']
    ]);
  }
  if (!galaxyCoreGlow) {
    galaxyCoreGlow = makeRadialGlow([
      [0, 'rgba(255,248,224,0.85)'],
      [0.35, 'rgba(246,215,126,0.35)'],
      [1, 'rgba(246,215,126,0)']
    ]);
  }

  ctx.save();
  ctx.translate(layout.cx, cy);
  ctx.scale(1, 0.46);
  ctx.drawImage(galaxyWideGlow, -maxR * 1.2, -maxR * 1.2, maxR * 2.4, maxR * 2.4);
  ctx.restore();

  // 两圈淡淡的星河轨道
  ctx.save();
  ctx.strokeStyle = 'rgba(246,215,126,0.10)';
  ctx.lineWidth = 1;
  for (let i = 1; i <= 2; i++) {
    ctx.beginPath();
    ctx.ellipse(layout.cx, cy, maxR * i * 0.42, maxR * i * 0.42 * 0.46, 0, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();

  for (const d of galaxyDust) {
    const ang = d.angle + vt * d.speed;
    const r = maxR * d.rFrac;
    const x = layout.cx + Math.cos(ang) * r;
    const y = cy + Math.sin(ang) * r * 0.46 + Math.sin(ang * 2 + d.phase) * 4 * sf;
    const twinkle = 0.4 + 0.6 * (0.5 + 0.5 * Math.sin(vt * 2.7 + d.phase));
    ctx.globalAlpha = d.alpha * twinkle;
    ctx.fillStyle = d.color;
    ctx.beginPath();
    ctx.arc(x, y, d.size * sf, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  const coreR = 46 * sf;
  ctx.drawImage(galaxyCoreGlow, layout.cx - coreR, cy - coreR, coreR * 2, coreR * 2);
}

function drawSparkles() {
  if (!sparkles.length) return;
  for (const s of sparkles) {
    const a = clamp(s.life / s.maxLife, 0, 1);
    ctx.globalAlpha = a * 0.28;
    ctx.fillStyle = s.color;
    ctx.beginPath();
    ctx.arc(s.x, s.y, s.size * 2.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = a;
    ctx.beginPath();
    ctx.arc(s.x, s.y, s.size, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function getCaptionSprite() {
  const sf = sizeFactor();
  const narrow = W < 430;
  let text;
  if (mode === 'galaxy') {
    text = narrow ? '点一下 · 重新聚成圣诞树' : '星河散开 · 点一下重新聚成圣诞树';
  } else if (mode === 'tree') {
    text = narrow ? `${friendName}，圣诞快乐` : `${friendName}，Merry Christmas · 点树散成星河`;
  } else {
    text = narrow ? '祝福正在长成圣诞树' : `${friendName} 的祝福，正慢慢长成圣诞树`;
  }

  const key = `${mode}|${W}|${sf}|${fontFamily}|${text}`;
  if (captionCache.has(key)) return captionCache.get(key);
  if (captionCache.size > 8) captionCache.clear();

  const fontSize = Math.max(10.5, 12.5 * sf);
  ctx.save();
  ctx.font = `600 ${fontSize}px ${FONT_FAMILIES.serif}`;
  let textW = ctx.measureText(text).width;
  ctx.restore();
  const maxTextW = W - 56;
  let finalFont = fontSize;
  if (textW > maxTextW) {
    finalFont = Math.max(9.5, fontSize * maxTextW / textW);
    textW = maxTextW;
  }
  const padX = 13 * sf;
  const pillH = Math.max(22, 26 * sf);
  const pillW = textW + padX * 2;
  const margin = Math.ceil(12 * sf + 6);
  const w = pillW + margin * 2;
  const h = pillH + margin * 2;

  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.ceil(w * SPRITE_SCALE));
  c.height = Math.max(1, Math.ceil(h * SPRITE_SCALE));
  const s = c.getContext('2d');
  if (!s) return null;
  s.setTransform(SPRITE_SCALE, 0, 0, SPRITE_SCALE, 0, 0);
  s.save();
  s.fillStyle = 'rgba(24, 35, 29, 0.72)';
  s.shadowColor = 'rgba(0,0,0,0.22)';
  s.shadowBlur = 12 * sf;
  roundRectOn(s, margin, margin, pillW, pillH, pillH / 2);
  s.fill();
  s.shadowBlur = 0;
  s.strokeStyle = 'rgba(240,213,140,0.62)';
  s.lineWidth = Math.max(0.8, 1 * sf);
  s.stroke();
  s.fillStyle = '#FFF6DE';
  s.font = `600 ${finalFont}px ${FONT_FAMILIES.serif}`;
  s.textAlign = 'center';
  s.textBaseline = 'middle';
  s.fillText(text, margin + pillW / 2, margin + pillH / 2 + 0.5, textW);
  s.restore();

  const sprite = { canvas: c, w, h, margin, pillW, pillH };
  captionCache.set(key, sprite);
  return sprite;
}

function drawCaption() {
  if (!layout) return;
  const sf = sizeFactor();
  const sprite = getCaptionSprite();
  if (!sprite) return;
  const cy = layout.baseY + 14 * sf + sprite.pillH / 2;
  const x0 = layout.cx - sprite.pillW / 2;
  const appear = clamp((vt + 0.35) / 0.55, 0, 1);

  ctx.save();
  ctx.globalAlpha = appear;
  ctx.drawImage(sprite.canvas, x0 - sprite.margin, cy - sprite.pillH / 2 - sprite.margin, sprite.w, sprite.h);
  ctx.restore();
}

function drawTreeAura(fillRatio) {
  const reveal = clamp(fillRatio * 1.12, 0, 1);
  if (reveal <= 0.01) return;
  const { cx, baseY, Ht, R, topY } = layout;
  ctx.save();
  ctx.beginPath();
  ctx.rect(cx - R * 1.4, baseY - Ht * reveal - 10, R * 2.8, Ht * reveal + 32);
  ctx.clip();
  if (!treeAuraGradient) {
    treeAuraGradient = ctx.createLinearGradient(0, topY, 0, baseY + 6);
    treeAuraGradient.addColorStop(0, 'rgba(42,104,78,0)');
    treeAuraGradient.addColorStop(0.22, 'rgba(32,90,66,0.12)');
    treeAuraGradient.addColorStop(1, 'rgba(18,64,47,0.30)');
  }
  ctx.fillStyle = treeAuraGradient;
  ctx.beginPath();
  ctx.moveTo(cx, topY + 8);
  ctx.quadraticCurveTo(cx + R * 0.46, baseY - Ht * 0.36, cx + R * 1.03, baseY + 2);
  ctx.quadraticCurveTo(cx, baseY + 19, cx - R * 1.03, baseY + 2);
  ctx.quadraticCurveTo(cx - R * 0.46, baseY - Ht * 0.36, cx, topY + 8);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawTreeScene(rot) {
  const fillRatio = nodes.length ? filledCount / nodes.length : 0;
  drawBaseBackdrop();
  drawTreeAura(fillRatio);
  drawLights(fillRatio, rot);

  const docked = [];
  const flying = [];
  for (const node of nodes) {
    if (node.state === 'docked') {
      const p = projectTarget(node, rot);
      docked.push({ node, p });
    } else if (node.state === 'flying') {
      flying.push(node);
    }
  }
  docked.sort((a, b) => a.p.depth - b.p.depth);

  const sf = sizeFactor();
  const starAlpha = mode === 'tree' ? 1 : clamp(0.22 + Math.pow(fillRatio, 1.5) * 0.9, 0, 1);
  const starRadius = Math.max(9, 12.5 * sf);
  drawStar(layout.cx, layout.topY - 22 * sf, starRadius, starAlpha, 1);

  for (const item of docked) {
    const { node, p } = item;
    const age = node.arrivedAt == null ? 1 : Math.max(0, vt - node.arrivedAt);
    const pop = age < 0.32 ? 1 + 0.36 * Math.sin((age / 0.32) * Math.PI) : 1;
    drawPill(node, p.x, p.y, p.scale * pop, p.alpha, p.depth);
  }

  for (const node of flying) {
    if (vt < node.spawnAt) {
      if (node.fromGalaxy) {
        const gp = galaxyPosition(node, vt);
        drawPill(node, gp.x, gp.y, gp.scale, gp.alpha, gp.depth);
      }
      continue;
    }
    const f = getFlyingRender(node, rot);
    drawFlightTrail(node, f.origin, f.target, f.u);
    drawPill(node, f.x, f.y, f.scale, f.alpha, 0.6);
  }

  drawSparkles();
  drawCaption();
}

function drawGalaxyScene() {
  drawGalaxyBackdrop();
  const items = [];
  for (const node of nodes) {
    if (node.state !== 'burst' || !node.galaxy) continue;
    const gp = galaxyPosition(node, vt);
    const t = clamp((vt - node.burstAt) / 0.7, 0, 1);
    const e = easeOutCubic(t);
    const from = node.burstFrom || gp;
    const sf = sizeFactor();
    items.push({
      node,
      x: lerp(from.x, gp.x, e),
      y: lerp(from.y, gp.y, e) - Math.sin(e * Math.PI) * 26 * sf,
      depth: gp.depth,
      scale: lerp(from.scale, gp.scale, e),
      alpha: lerp(from.alpha, gp.alpha, e)
    });
  }
  items.sort((a, b) => a.depth - b.depth);
  for (const item of items) {
    if (item.alpha <= 0.02) continue;
    drawPill(item.node, item.x, item.y, item.scale, item.alpha, item.depth);
  }
  drawSparkles();
  drawCaption();
}

function draw() {
  if (!ctx || !layout) return;
  ctx.clearRect(0, 0, W, H);
  if (mode === 'galaxy') {
    drawGalaxyScene();
  } else if (mode === 'growing' || mode === 'tree') {
    drawTreeScene(vt * ROT_SPEED);
  }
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
  updateSparkles(dt);
  draw();
}

function syncToggleButton() {
  if (canvas) canvas.dataset.mode = mode;
  const btn = document.getElementById('play-tree-toggle');
  if (!btn) return;
  const inGalaxy = mode === 'galaxy';
  const active = mode === 'growing' || mode === 'tree' || inGalaxy;
  btn.classList.toggle('active', inGalaxy);
  btn.disabled = !active;
  const label = inGalaxy ? '重新聚成文字圣诞树' : '把圣诞树散成星河';
  btn.title = label;
  btn.setAttribute('aria-label', label);
  btn.innerHTML = `<i class="fa ${inGalaxy ? 'fa-star' : 'fa-tree'}"></i><span class="play-ctrl-label">${inGalaxy ? '聚成树' : '散星河'}</span>`;
}

export function startTextTree(state, options = {}) {
  stopTextTree();
  canvas = document.getElementById('text-tree-canvas');
  if (!canvas) return;
  ctx = canvas.getContext('2d');
  if (!ctx) return;

  stateRef = state || {};
  friendName = stateRef.friendName || '亲爱的';
  fontFamily = (FONT_STYLES.find(f => f.value === stateRef.selectedFont) || FONT_STYLES[0]).value;
  fontFamily = FONT_FAMILIES[fontFamily] || FONT_FAMILIES.round;
  onCompleteCallback = options.onComplete || null;

  mode = 'growing';
  vt = 0;
  lastTs = 0;
  paused = false;
  formed = false;
  filledCount = 0;
  sparkles = [];

  resizeCanvas();
  resizeHandler = () => resizeCanvas();
  window.addEventListener('resize', resizeHandler);

  const texts = formatTexts(stateRef);
  nodes = buildSlots(texts, stateRef);
  prewarmPillSprites();

  syncToggleButton();
  rafId = requestAnimationFrame(frame);
}

export function stopTextTree() {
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
  lights = [];
  galaxyDust = [];
  sparkles = [];
  pillSprites = new Map();
  starGlowSprite = null;
  baseBackdropSprite = null;
  treeAuraGradient = null;
  captionCache = new Map();
  mode = 'idle';
  vt = 0;
  lastTs = 0;
  paused = false;
  formed = false;
  filledCount = 0;
  onCompleteCallback = null;
  stateRef = null;
  if (canvas) canvas.dataset.mode = 'idle';
  const btn = document.getElementById('play-tree-toggle');
  if (btn) {
    btn.classList.remove('active');
    btn.disabled = false;
    btn.title = '把圣诞树散成星河';
    btn.setAttribute('aria-label', '把圣诞树散成星河');
    btn.innerHTML = '<i class="fa fa-tree"></i><span class="play-ctrl-label">散星河</span>';
  }
}

export function pauseTextTree() {
  if (mode !== 'idle') {
    paused = true;
    lastTs = 0;
  }
}

export function resumeTextTree() {
  if (mode !== 'idle') {
    paused = false;
    lastTs = 0;
  }
}

export function toggleTextTree() {
  if (mode === 'galaxy') {
    triggerRegrow();
  } else if (mode === 'growing' || mode === 'tree') {
    triggerBurst();
  }
}

export function hitTestTextTree(clientX, clientY) {
  if (mode === 'idle' || !layout) return false;
  if (mode === 'galaxy') {
    const cy = galaxyCenterY();
    const rx = Math.min(layout.R * 2.15, W * 0.44) * 1.02;
    const ry = rx * 0.46 + 26;
    const dx = (clientX - layout.cx) / rx;
    const dy = (clientY - cy) / ry;
    return dx * dx + dy * dy <= 1;
  }
  return (
    clientX >= layout.cx - layout.R * 1.22 &&
    clientX <= layout.cx + layout.R * 1.22 &&
    clientY >= layout.topY - 46 &&
    clientY <= layout.baseY + 50
  );
}

export function getTextTreeMode() {
  return mode;
}