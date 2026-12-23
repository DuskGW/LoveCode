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
  selectedFont: 'round',
  selectedAnimation: 'float',
  duration: 4,
  floatTexts: [],
  density: 'medium',
  uploadedFileHashes: [],
  theme: '',
  music: null
};

export const COLORS = [
  { name: '樱花粉', value: 'pastel-pink', color: '#FFB7C5' },
  { name: '玫瑰红', value: 'rose-red', color: '#FF6B9D' },
  { name: '薄荷绿', value: 'pastel-green', color: '#98FB98' },
  { name: '天空蓝', value: 'pastel-blue', color: '#87CEEB' },
  { name: '薰衣草紫', value: 'pastel-purple', color: '#E6E6FA' },
  { name: '柠檬黄', value: 'pastel-yellow', color: '#FFFACD' },
  { name: '随机颜色', value: 'random', color: 'linear-gradient(45deg, #FFB7C5, #FF6B9D, #FF7F7F, #FFB347, #98FB98, #7CCD7C, #87CEEB, #DDA0DD, #E6E6FA, #FFFACD)' }
];

// 仅在「圣诞限定」入口内提供的配色
export const CHRISTMAS_COLORS = [
  { name: '圣诞红', value: 'xmas-red', color: '#C9403A' },
  { name: '松针绿', value: 'xmas-green', color: '#2F7D5B' },
  { name: '香槟金', value: 'xmas-gold', color: '#F0D58C' },
  { name: '雪夜蓝', value: 'xmas-blue', color: '#6E97CC' }
];

export function getColorOptions(theme) {
  if (theme === 'christmas') {
    return [...CHRISTMAS_COLORS, ...COLORS];
  }
  return [...COLORS];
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