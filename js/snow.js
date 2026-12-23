/**
 * 圣诞飘雪：全局轻量 canvas 雪花层（z-index 15，位于背景之上、UI 之下）
 * - 普通圆点雪花 + 少量六角结晶雪花 + 少量香槟金雪点
 * - 尊重系统「减少动态效果」设置：仅绘制静态雪景
 */
export function initSnow() {
  const canvas = document.getElementById('snow-canvas');
  if (!canvas || canvas.dataset.ready === '1') return;

  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  canvas.dataset.ready = '1';

  const reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const rand = (min, max) => min + Math.random() * (max - min);

  let width = 0;
  let height = 0;
  let flakes = [];
  let rafId = null;
  let lastTime = 0;

  function makeFlake() {
    const crystal = Math.random() < 0.18;
    const colorRoll = Math.random();
    const rgb = colorRoll < 0.12
      ? 'rgb(218, 186, 116)'    // 香槟金
      : (colorRoll < 0.55 ? 'rgb(150, 178, 212)' : 'rgb(180, 202, 228)');

    return {
      x: Math.random() * width,
      y: Math.random() * height,
      r: crystal ? rand(4, 6.5) : rand(1, 3.2),
      speed: crystal ? rand(14, 24) : rand(18, 46),
      drift: rand(-8, 8),
      sway: rand(8, 22),
      phase: Math.random() * Math.PI * 2,
      swaySpeed: rand(0.3, 0.9),
      alpha: crystal ? rand(0.35, 0.6) : rand(0.4, 0.85),
      crystal,
      rgb
    };
  }

  function drawFlake(f, time) {
    const flicker = 0.75 + 0.25 * Math.sin(time * 0.002 + f.phase);
    const alpha = f.alpha * flicker;

    if (!f.crystal) {
      ctx.globalAlpha = alpha;
      ctx.fillStyle = f.rgb;
      ctx.beginPath();
      ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
      return;
    }

    ctx.save();
    ctx.translate(f.x, f.y);
    ctx.rotate(f.phase * 0.6);
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = f.rgb;
    ctx.lineWidth = 1.1;
    ctx.lineCap = 'round';
    const r = f.r;
    for (let i = 0; i < 3; i++) {
      ctx.beginPath();
      ctx.moveTo(-r, 0);
      ctx.lineTo(r, 0);
      ctx.moveTo(r * 0.55, 0);
      ctx.lineTo(r * 0.3, -r * 0.35);
      ctx.moveTo(r * 0.55, 0);
      ctx.lineTo(r * 0.3, r * 0.35);
      ctx.moveTo(-r * 0.55, 0);
      ctx.lineTo(-r * 0.3, -r * 0.35);
      ctx.moveTo(-r * 0.55, 0);
      ctx.lineTo(-r * 0.3, r * 0.35);
      ctx.stroke();
      ctx.rotate(Math.PI / 3);
    }
    ctx.restore();
  }

  function resize() {
    width = window.innerWidth;
    height = window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const count = Math.min(64, Math.max(26, Math.round((width * height) / 22000)));
    flakes = Array.from({ length: count }, makeFlake);

    if (reduceMotion) drawStatic();
  }

  function drawStatic() {
    ctx.clearRect(0, 0, width, height);
    flakes.forEach(f => drawFlake(f, f.phase * 1000));
  }

  function tick(time) {
    if (!lastTime) lastTime = time;
    const dt = Math.min((time - lastTime) / 1000, 0.05);
    lastTime = time;

    ctx.clearRect(0, 0, width, height);

    for (const f of flakes) {
      f.y += f.speed * dt;
      f.phase += f.swaySpeed * dt;
      f.x += (f.drift + Math.sin(f.phase) * f.sway) * dt;

      if (f.y > height + 14) {
        f.y = -12;
        f.x = Math.random() * width;
      }
      if (f.x < -16) f.x = width + 12;
      else if (f.x > width + 16) f.x = -12;

      drawFlake(f, time);
    }

    rafId = requestAnimationFrame(tick);
  }

  resize();
  window.addEventListener('resize', resize);

  if (!reduceMotion) {
    rafId = requestAnimationFrame(tick);
  }

  return () => {
    if (rafId) cancelAnimationFrame(rafId);
    rafId = null;
    window.removeEventListener('resize', resize);
    ctx.clearRect(0, 0, width, height);
    flakes = [];
    canvas.dataset.ready = '';
  };
}