import { DEFAULT_CONFIG } from './config.js?v=2026122403';

function createDefaultState() {
  return {
    ...DEFAULT_CONFIG,
    images: [...DEFAULT_CONFIG.images],
    floatTexts: [...DEFAULT_CONFIG.floatTexts],
    uploadedFileHashes: [...DEFAULT_CONFIG.uploadedFileHashes],
    music: DEFAULT_CONFIG.music ? { ...DEFAULT_CONFIG.music } : null,
    currentStep: 1,
    shareId: '',
    isSharedPlay: false,
    isPlaying: false
  };
}

export class StateManager {
  constructor() {
    this.state = createDefaultState();
    this.listeners = [];
  }

  set(key, value) {
    this.state[key] = value;
    this.notifyListeners();
  }

  get(key) {
    return this.state[key];
  }

  getAll() {
    return { ...this.state };
  }

  reset() {
    this.state = createDefaultState();
    this.notifyListeners();
  }

  addListener(listener) {
    this.listeners.push(listener);
  }

  removeListener(listener) {
    this.listeners = this.listeners.filter(l => l !== listener);
  }

  notifyListeners() {
    this.listeners.forEach(listener => listener({ ...this.state }));
  }
}

export const stateManager = new StateManager();