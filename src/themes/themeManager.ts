import { ThemeAppearance, WorkbenchThemeConfig } from '../types/workbench';

export const THEME_PRESETS: WorkbenchThemeConfig[] = [
  {
    id: 'midnight',
    name: 'Midnight Charcoal',
    appearance: 'dark',
    bg: '#13161c',
    surface: '#1a1e26',
    elevated: '#212630',
    border: '#2d3340',
    text: '#e6edf3',
    muted: '#8b949e',
    accent: '#3b82f6',
    radius: 'balanced',
    density: 'comfortable',
    editorFontSize: 13,
  },
  {
    id: 'paper',
    name: 'Crisp Paper',
    appearance: 'light',
    bg: '#f5f6f8',
    surface: '#ffffff',
    elevated: '#eceff4',
    border: '#dfe3ea',
    text: '#181c23',
    muted: '#64748b',
    accent: '#2563eb',
    radius: 'balanced',
    density: 'comfortable',
    editorFontSize: 13,
  },
  {
    id: 'nord',
    name: 'Nordic Slate',
    appearance: 'dark',
    bg: '#242933',
    surface: '#2e3440',
    elevated: '#363d4c',
    border: '#434c5e',
    text: '#eceff4',
    muted: '#a0abbf',
    accent: '#88c0d0',
    radius: 'balanced',
    density: 'comfortable',
    editorFontSize: 13,
  },
  {
    id: 'tokyo',
    name: 'Tokyo Ink',
    appearance: 'dark',
    bg: '#15161f',
    surface: '#1b1d29',
    elevated: '#232636',
    border: '#2f344a',
    text: '#c8d3f5',
    muted: '#7f88ad',
    accent: '#7aa2f7',
    radius: 'balanced',
    density: 'comfortable',
    editorFontSize: 13,
  },
  {
    id: 'espresso',
    name: 'Warm Espresso',
    appearance: 'dark',
    bg: '#161412',
    surface: '#1f1c19',
    elevated: '#292420',
    border: '#3a332c',
    text: '#ede8e1',
    muted: '#9d9285',
    accent: '#f59e0b',
    radius: 'balanced',
    density: 'comfortable',
    editorFontSize: 13,
  },
  {
    id: 'sage',
    name: 'Soft Sage',
    appearance: 'light',
    bg: '#f2f5f3',
    surface: '#ffffff',
    elevated: '#e7ede9',
    border: '#d4dfd8',
    text: '#16211c',
    muted: '#5d7066',
    accent: '#059669',
    radius: 'rounded',
    density: 'comfortable',
    editorFontSize: 13,
  },
];

export const DEFAULT_THEME_CONFIG = THEME_PRESETS[0];

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '').trim();
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.padEnd(6, '0').slice(0, 6);
  const num = parseInt(full, 16);
  if (Number.isNaN(num)) return [59, 130, 246];
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function contrastForeground(hex: string): string {
  const [r, g, b] = hexToRgb(hex);
  // Relative sRGB luminance check for crisp readable text inside accent buttons
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return lum > 0.62 ? '#0f172a' : '#ffffff';
}

export function normalizeThemeConfig(raw: unknown): WorkbenchThemeConfig {
  if (raw === 'light') return { ...THEME_PRESETS[1] };
  if (raw === 'dark' || !raw || typeof raw !== 'object') return { ...DEFAULT_THEME_CONFIG };

  const obj = raw as Partial<WorkbenchThemeConfig>;
  const appearance: ThemeAppearance = obj.appearance === 'light' ? 'light' : 'dark';
  const base = appearance === 'light' ? THEME_PRESETS[1] : THEME_PRESETS[0];

  return {
    id: typeof obj.id === 'string' ? obj.id : 'custom',
    name: typeof obj.name === 'string' ? obj.name : 'Custom Theme',
    appearance,
    bg: obj.bg || base.bg,
    surface: obj.surface || base.surface,
    elevated: obj.elevated || base.elevated,
    border: obj.border || base.border,
    text: obj.text || base.text,
    muted: obj.muted || base.muted,
    accent: obj.accent || base.accent,
    radius: obj.radius === 'sharp' || obj.radius === 'rounded' ? obj.radius : 'balanced',
    density: obj.density === 'compact' ? 'compact' : 'comfortable',
    editorFontSize:
      typeof obj.editorFontSize === 'number' && obj.editorFontSize >= 11 && obj.editorFontSize <= 18
        ? obj.editorFontSize
        : 13,
  };
}

export function applyThemeToDocument(cfg: WorkbenchThemeConfig): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const [ar, ag, ab] = hexToRgb(cfg.accent);
  const radiusPx = cfg.radius === 'sharp' ? '4px' : cfg.radius === 'rounded' ? '12px' : '8px';
  const radiusSmPx = cfg.radius === 'sharp' ? '3px' : cfg.radius === 'rounded' ? '8px' : '6px';

  root.classList.toggle('dark', cfg.appearance === 'dark');
  root.style.colorScheme = cfg.appearance;

  root.style.setProperty('--tp-bg', cfg.bg);
  root.style.setProperty('--tp-surface', cfg.surface);
  root.style.setProperty('--tp-elevated', cfg.elevated);
  root.style.setProperty('--tp-border', cfg.border);
  root.style.setProperty('--tp-text', cfg.text);
  root.style.setProperty('--tp-muted', cfg.muted);
  root.style.setProperty('--tp-accent', cfg.accent);
  root.style.setProperty('--tp-accent-soft', `rgba(${ar}, ${ag}, ${ab}, 0.14)`);
  root.style.setProperty('--tp-accent-border', `rgba(${ar}, ${ag}, ${ab}, 0.38)`);
  root.style.setProperty('--tp-accent-fg', contrastForeground(cfg.accent));
  root.style.setProperty('--tp-radius', radiusPx);
  root.style.setProperty('--tp-radius-sm', radiusSmPx);
  root.style.setProperty('--tp-row-py', cfg.density === 'compact' ? '4px' : '8px');
  root.style.setProperty('--tp-editor-size', `${cfg.editorFontSize}px`);
}
