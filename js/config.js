export const BACKEND_CONFIG = {
  API_BASE: '/backend',
  MAX_RETRY: 3,
  TIMEOUT: 15000,
  COMPRESS_IMAGES: true
};

export const DEFAULT_CONFIG = {
  isFriend: false,
  friendName: '亲爱的',
  images: [],
  selectedColor: 'random',
  bubbleStyle: 'classic',
  selectedFont: 'round',
  selectedAnimation: 'float',
  duration: 4,
  floatTexts: [],
  density: 'medium',
  uploadedFileHashes: [],
  theme: '',
  music: null
};

export const BUBBLE_STYLES = [
  { name: '经典气泡', value: 'classic', desc: '纯色圆润胶囊，轻快直接' },
  { name: '信笺磨砂', value: 'letter', desc: '暖白磨砂纸笺，信纸细线' },
  { name: '水光果冻', value: 'jelly', desc: '透亮渐变高光，水润立体' },
  { name: '玻璃星河', value: 'starlit', desc: '暗色磨砂玻璃，微光星芒' },
  { name: '手账纸签', value: 'memo', desc: '便签纸配和纸胶带，手账感' }
];

export const COLORS = [
  { name: '樱花粉', value: 'pastel-pink', color: '#FFB7C5' },
  { name: '玫瑰红', value: 'rose-red', color: '#FF6B9D' },
  { name: '薄荷绿', value: 'pastel-green', color: '#98FB98' },
  { name: '天空蓝', value: 'pastel-blue', color: '#87CEEB' },
  { name: '薰衣草紫', value: 'pastel-purple', color: '#E6E6FA' },
  { name: '柠檬黄', value: 'pastel-yellow', color: '#FFFACD' },
  { name: '随机颜色', value: 'random', color: 'linear-gradient(45deg, #FFB7C5, #FF6B9D, #FF7F7F, #FFB347, #98FB98, #7CCD7C, #87CEEB, #DDA0DD, #E6E6FA, #FFFACD)' }
];

// 仅在「圣诞限定」入口内提供的配色（旧分享链接继续兼容）
export const CHRISTMAS_COLORS = [
  { name: '圣诞红', value: 'xmas-red', color: '#C9403A' },
  { name: '松针绿', value: 'xmas-green', color: '#2F7D5B' },
  { name: '香槟金', value: 'xmas-gold', color: '#F0D58C' },
  { name: '雪夜蓝', value: 'xmas-blue', color: '#6E97CC' }
];

// 仅在「元旦限定」入口内提供的配色
export const NEWYEAR_COLORS = [
  { name: '焰火红', value: 'ny-red', color: '#C9383F' },
  { name: '跨年金', value: 'ny-gold', color: '#F2C96B' },
  { name: '夜空蓝', value: 'ny-blue', color: '#3F5FA8' },
  { name: '星河紫', value: 'ny-purple', color: '#8B67C9' },
  { name: '暖灯白', value: 'ny-ivory', color: '#FFF1D6' }
];

export function getColorOptions(theme) {
  if (theme === 'christmas') {
    return [...CHRISTMAS_COLORS, ...COLORS];
  }
  if (theme === 'newyear') {
    return [...NEWYEAR_COLORS, ...COLORS];
  }
  return [...COLORS];
}

export function getBubblePalette(theme) {
  return getColorOptions(theme).filter(c => c.value !== 'random');
}

export function getBubbleStyle(value) {
  return BUBBLE_STYLES.find(style => style.value === value) || BUBBLE_STYLES[0];
}

export function hexToRgb(hex) {
  let value = String(hex || '').trim().replace('#', '');
  if (value.length === 3) value = value.split('').map(ch => ch + ch).join('');
  if (!/^[0-9a-fA-F]{6}$/.test(value)) return [255, 183, 197];
  return [
    parseInt(value.slice(0, 2), 16),
    parseInt(value.slice(2, 4), 16),
    parseInt(value.slice(4, 6), 16)
  ];
}

export function getBubbleColorVars(colorOrHex) {
  const hex = typeof colorOrHex === 'string'
    ? colorOrHex
    : (colorOrHex && colorOrHex.color) || '#FFB7C5';
  const rgb = hexToRgb(hex);
  const lum = (0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]) / 255;
  const factor = lum > 0.72 ? [0.72, 0.68, 0.62] : [1, 1, 1];
  const accent = rgb.map((v, i) => Math.round(v * factor[i]));
  return {
    color: `rgb(${rgb.join(', ')})`,
    rgb: rgb.join(', '),
    accentRgb: accent.join(', '),
    ink: lum < 0.55 ? '#FFF8EC' : '#3E2C39'
  };
}

export const ANIMATIONS = [
  { name: '飘升', value: 'float', class: 'float-animation' },
  { name: '飘落', value: 'fall', class: 'float-fall' }
];

export const FONT_STYLES = [
  { name: '清新圆体', value: 'round', className: 'font-round', preview: '圆润可爱 · 默认推荐' },
  { name: '优雅宋体', value: 'serif', className: 'font-serif', preview: '文艺气质 · 经典衬线' },
  { name: '现代黑体', value: 'sans', className: 'font-sans', preview: '简洁利落 · 清晰易读' },
  { name: '手写楷体', value: 'kai', className: 'font-kai', preview: '温情手书 · 真挚细腻' }
];

export const DENSITY_OPTIONS = [
  { name: '稀疏', value: 'low', batchSize: 2, interval: 1000 },
  { name: '适中', value: 'medium', batchSize: 5, interval: 500 },
  { name: '密集', value: 'high', batchSize: 8, interval: 300 }
];