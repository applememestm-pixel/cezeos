import { acePresets } from './ace-presets.js';

export const colorRoles = Object.freeze({
  bg: 'Фон страницы', bar: 'Навигация', surface: 'Карточки', raised: 'Приподнятые поверхности',
  text: 'Основной текст', muted: 'Приглушённый текст', accent: 'Ссылки и акцент',
  secondary: 'Дополнительный акцент', button: 'Цвет кнопок', buttonText: 'Текст кнопок',
  hover: 'Наведение на кнопку', active: 'Выбранный элемент', line: 'Разделитель',
  lineStrong: 'Граница элемента', backdrop: 'Конечный цвет градиента'
});

const defaults = {
  light: {
    bg: '#f3f5f0', bar: '#fbfcf9', surface: '#ffffff', raised: '#eef2ec',
    text: '#1b231d', muted: '#5a665d', accent: '#1c7a45', secondary: '#8a6a14', button: '#1b6b3e',
    buttonText: '#f6f0e6', hover: '#217a48', active: '#e0f0e5', line: '#dce2d8', lineStrong: '#c1cabe',
    backdrop: '#f3f5f0'
  },
  dark: {
    bg: '#0c0f0d', bar: '#0f1310', surface: '#151a16', raised: '#1a1f1b',
    text: '#ece8dd', muted: '#aaa89f', accent: '#72bf8c', secondary: '#c8a75b', button: '#1b6b3e',
    buttonText: '#f6f0e6', hover: '#217a48', active: '#172c1e', line: '#29312b', lineStrong: '#39463c',
    backdrop: '#0c0f0d'
  }
};
export const defaultColors = (mode, palette) => ({ ...defaults[mode], ...presetColors(mode,palette) });

const hexByte = value => Math.round(value).toString(16).padStart(2, '0');

export function parseAceColor(value) {
  if (typeof value !== 'string' || value.length > 64) return;
  const text = value.trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(text)) return text;
  if (/^#[0-9a-f]{3}$/.test(text)) return '#' + [...text.slice(1)].map(ch => ch.repeat(2)).join('');
  const number = '(\\d{1,3}(?:\\.\\d{1,3})?)';
  const rgb = new RegExp('^rgb\\(\\s*'+number+'[, ]+\\s*'+number+'[, ]+\\s*'+number+'\\s*\\)$').exec(text);
  if (rgb) {
    const channels = rgb.slice(1).map(Number);
    if (channels.every(value => value <= 255)) return '#' + channels.map(hexByte).join('');
  }
  const hsl = new RegExp('^hsl\\(\\s*'+number+'(?:deg)?[, ]+\\s*'+number+'%[, ]+\\s*'+number+'%\\s*\\)$').exec(text);
  if (!hsl) return;
  const [hue, saturation, light] = hsl.slice(1).map(Number);
  if (hue > 360 || saturation > 100 || light > 100) return;
  const s = saturation / 100, l = light / 100;
  const a = s * Math.min(l, 1 - l);
  const channel = n => {
    const k = (n + hue / 30) % 12;
    return hexByte(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  };
  return '#' + [channel(0), channel(8), channel(4)].join('');
}

function luminance(hex) {
  const values = [1, 3, 5].map(offset => parseInt(hex.slice(offset, offset + 2), 16) / 255)
    .map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
  return values[0] * 0.2126 + values[1] * 0.7152 + values[2] * 0.0722;
}

export function aceContrast(first, second) {
  const a = luminance(first), b = luminance(second);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}
function blend(first, second, ratio) {
  const channel=offset=>hexByte(parseInt(first.slice(offset,offset+2),16)*(1-ratio)+parseInt(second.slice(offset,offset+2),16)*ratio);
  return '#'+[1,3,5].map(channel).join('');
}
function readable(color, background, fallback) {
  for(let weight=0;weight<=10;weight++){
    const candidate=blend(color,fallback,weight/10);
    if(background.every(fill=>aceContrast(candidate,fill)>=4.5)) return candidate;
  }
  return fallback;
}
function presetColors(mode,id) {
  const preset=acePresets.find(theme=>theme.id===id);
  if(!preset||!defaults[mode]) return {};
  const matched=preset.mode===mode;
  const base=defaults[mode];
  const bg=matched?preset.shell:base.bg, bar=matched?preset.list:base.bar;
  const surface=matched?preset.input:base.surface, raised=matched?preset.bubble:base.raised;
  const fallback=mode==='light'?'#000000':'#ffffff';
  const active=blend(surface,preset.accent,.1);
  const fills=[bg,bar,surface,raised,active];
  const button=preset.accent.toLowerCase(), hover=blend(button,base.text,.1);
  const buttonText=aceContrast('#000000',button)>=aceContrast('#ffffff',button)?'#000000':'#ffffff';
  return {bg,bar,surface,raised,text:readable(matched?preset.foreground:base.text,fills,fallback),
    muted:readable(matched?preset.muted:base.muted,fills,fallback),
    accent:readable(preset.accent,fills,fallback),secondary:preset.secondary,button,buttonText,
    hover:aceContrast(buttonText,hover)>=4.5?hover:button,active,
    line:blend(surface,fallback,.12),lineStrong:blend(surface,fallback,.24)};
}

function paletteError(message) {
  throw new Error(message || 'Некорректная палитра ACE.');
}

export function validateAceColors(input) {
  if (input === undefined || input === null) return {};
  if (typeof input !== 'object' || Array.isArray(input) ||
      Object.keys(input).some(mode => !Object.hasOwn(defaults, mode))) paletteError();
  const result = {};
  for (const [mode, palette] of Object.entries(input)) {
    if (!palette || typeof palette !== 'object' || Array.isArray(palette)) paletteError();
    const clean = {};
    for (const [key, raw] of Object.entries(palette)) {
      if (!Object.hasOwn(colorRoles, key)) paletteError();
      const value = parseAceColor(raw);
      if (!value) paletteError('Некорректный цвет: '+colorRoles[key]+'.');
      clean[key] = value;
    }
    const colors = { ...defaultColors(mode), ...clean };
    for (const foreground of ['text', 'muted', 'accent']) {
      for (const background of ['bg', 'surface', 'raised', 'bar', 'active', 'backdrop']) {
        if (!(foreground in clean || background in clean)) continue;
        if (aceContrast(colors[foreground], colors[background]) < 4.5) {
          paletteError('Недостаточный контраст: '+colorRoles[foreground]+' / '+colorRoles[background]+'.');
        }
      }
    }
    for (const background of ['bg', 'surface', 'raised', 'bar']) {
      const warning = mode === 'light' ? '#b3342f' : '#f09b9b';
      if (background in clean && aceContrast(warning, colors[background]) < 4.5) {
        paletteError('Предупреждения должны оставаться читаемыми на фоне «'+colorRoles[background]+'».');
      }
    }
    for (const background of ['button', 'hover']) {
      if (('buttonText' in clean || background in clean) && aceContrast(colors.buttonText, colors[background]) < 4.5) {
        paletteError('Текст кнопки должен контрастировать с её фоном.');
      }
    }
    if (Object.keys(clean).length) result[mode] = clean;
  }
  return result;
}

const variables = {
  bg: '--bg', bar: '--bar', surface: '--surface', raised: '--raised', text: '--text', muted: '--muted',
  accent: '--accent', secondary: '--ace-secondary', button: '--accent-fill', buttonText: '--ace-button-text',
  hover: '--accent-hover', active: '--active', line: '--line', lineStrong: '--line-strong', backdrop: '--ace-backdrop'
};

export function paintAceColors(element, mode, colors, palette = element.dataset.acePalette) {
  const preset = presetColors(mode,palette);
  const values = colors[mode] ? { ...defaultColors(mode,palette), ...colors[mode] } : preset;
  for (const [key, name] of Object.entries(variables)) {
    if (values[key]) element.style.setProperty(name, values[key]);
    else element.style.removeProperty(name);
  }
  element.toggleAttribute('data-ace-gradient', Boolean(colors[mode]?.backdrop));
}

let preview = {};
export function applyAceColors(colors) {
  preview = validateAceColors(colors);
  refreshAceColors();
}
export function refreshAceColors() {
  const root = document.documentElement;
  paintAceColors(root, root.dataset.theme, preview);
}

if (typeof window !== 'undefined') {
  window.addEventListener('cezeos-theme-mode', refreshAceColors);
}
