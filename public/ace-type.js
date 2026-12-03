import { checkFont, decodeFont, encodeFont, readFont } from './ace-font.js';

export const aceTypeRoles = Object.freeze(['interface', 'messages', 'headings', 'usernames', 'communities', 'code', 'metadata', 'emoji']);
export const extraFontRoles = Object.freeze(['messages', 'headings']);
export const extraFontLimit = 128 * 1024;
export const typeFamilies = Object.freeze(['sans', 'serif', 'mono', 'portable']);
export const typeFallbacks = Object.freeze(['system', 'sans', 'serif', 'mono', 'emoji']);
export const typeMeasures = Object.freeze({
  scale: [85, 145], weight: [300, 800], lineHeight: [115, 190], tracking: [-2, 8]
});
const states = new Map();

export function validateAceType(input) {
  if (input === undefined || input === null) return {};
  if (typeof input !== 'object' || Array.isArray(input)) throw new Error('Некорректная типографика ACE.');
  const result = {};
  for (const [role, styles] of Object.entries(input)) {
    if (!aceTypeRoles.includes(role) || !styles || typeof styles !== 'object' || Array.isArray(styles)) {
      throw new Error('Неизвестная роль шрифта.');
    }
    const clean = {};
    for (const [key, value] of Object.entries(styles)) {
      if (key === 'family' && typeFamilies.includes(value) ||
          key === 'fallback' && typeFallbacks.includes(value) ||
          key === 'italic' && typeof value === 'boolean') clean[key] = value;
      else if (Object.hasOwn(typeMeasures, key) && Number.isInteger(value) &&
          value >= typeMeasures[key][0] && value <= typeMeasures[key][1]) clean[key] = value;
      else throw new Error('Недопустимый параметр шрифта.');
    }
    if (Object.keys(clean).length) result[role] = clean;
  }
  return result;
}

export function checkExtraFont(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length > extraFontLimit) {
    throw new Error('Размер дополнительного шрифта не должен превышать 128 КиБ.');
  }
  return checkFont(bytes);
}

export async function readExtraFont(file) {
  if (file.size > extraFontLimit) throw new Error('Размер дополнительного шрифта превышает 128 КиБ.');
  return checkExtraFont(await readFont(file));
}

export function encodeRoleFonts(fonts) {
  return Object.fromEntries(extraFontRoles.flatMap(role => {
    const bytes = fonts?.[role];
    return bytes ? [[role, encodeFont(checkExtraFont(bytes))]] : [];
  }));
}

export function decodeRoleFonts(fonts) {
  return Object.fromEntries(extraFontRoles.flatMap(role => {
    const bytes = decodeFont(fonts?.[role]);
    return bytes && bytes.length <= extraFontLimit ? [[role, bytes]] : [];
  }));
}

const faces = { sans: 'var(--font-medeo-sans)', serif: 'var(--font-medeo-serif)', mono: 'var(--font-medeo-mono)' };
const fallback = { system: 'system-ui', sans: 'sans-serif', serif: 'serif', mono: 'monospace',
  emoji: '"Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif' };
const familyName = role => 'ACE Portable ' + role;
const variables = { scale: 'scale', weight: 'weight', lineHeight: 'line', tracking: 'tracking' };

export function paintAceType(root, typography, encoded, defaultFont) {
  const fonts = decodeRoleFonts(encoded);
  for (const role of extraFontRoles) {
    const current = states.get(role);
    const data = fonts[role] ? encoded[role] : null;
    if (current?.data === data) continue;
    if (current?.face) document.fonts.delete(current.face);
    const next = { data, face: null };
    states.set(role, next);
    if (!data || !('FontFace' in globalThis)) continue;
    try {
      void new FontFace(familyName(role), fonts[role]).load().then(face => {
        if (states.get(role) !== next) return;
        next.face = face;
        document.fonts.add(face);
      }).catch(() => {});
    } catch { /* The browser may not support the stored font. */ }
  }
  const applied = [];
  for (const role of aceTypeRoles) {
    const style = typography[role] ?? {};
    const prefix = '--ace-type-' + role + '-';
    const portable = role === 'interface' ? defaultFont : fonts[role] ? '"' + familyName(role) + '"' : null;
    const platform = role === 'interface' ? 'var(--font)' : role === 'code' ? faces.mono : 'inherit';
    const selected = style.family === 'portable' || !style.family && portable ? portable : faces[style.family];
    const secondary = style.fallback ? fallback[style.fallback] : null;
    const families = [selected, secondary].filter(Boolean);
    if (families.length) {
      root.style.setProperty(prefix+'font', [...families, platform === 'inherit' ? 'var(--font)' : platform].join(','));
      applied.push(role+'-font');
    }
    else root.style.removeProperty(prefix+'font');
    if (style.italic === undefined) root.style.removeProperty(prefix+'style');
    else {
      root.style.setProperty(prefix+'style', style.italic ? 'italic' : 'normal');
      applied.push(role+'-style');
    }
    for (const [key, name] of Object.entries(variables)) {
      if (style[key] === undefined) root.style.removeProperty(prefix+name);
      else {
        root.style.setProperty(prefix+name, key === 'tracking' ? style[key] / 100 + 'em' :
          key === 'lineHeight' ? String(style[key] / 100) : key === 'scale' ? style[key] + '%' : String(style[key]));
        applied.push(role+'-'+name);
      }
    }
  }
  root.dataset.aceType = applied.join(' ');
}
