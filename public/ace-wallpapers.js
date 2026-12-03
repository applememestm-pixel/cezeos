import { backgroundLimit, checkBackground, decodeBackground, encodeBackground, readBackground } from './ace-background.js';

export const wallpaperPaths = Object.freeze({
  main: 'backgrounds/main.png',
  light: 'backgrounds/light.png',
  dark: 'backgrounds/dark.png',
  chat: 'backgrounds/chat.png',
  chatLight: 'backgrounds/chat-light.png',
  chatDark: 'backgrounds/chat-dark.png',
});
export const mainWallpaperPath = wallpaperPaths.main;
export const wallpaperNames = Object.values(wallpaperPaths);
export const wallpaperVariants = /** @type {const} */ (['light', 'dark', 'chat', 'chatLight', 'chatDark']);

/** @typedef {Partial<Record<typeof wallpaperVariants[number], Uint8Array>>} ThemeWallpapers */
/** @typedef {Partial<Record<typeof wallpaperVariants[number], string>>} StoredWallpapers */

export function checkWallpaperBudget(size) {
  if (size > backgroundLimit) throw new RangeError('Все изображения фона в теме должны занимать до 512 КиБ.');
}

/**
 * @param {Uint8Array | null | undefined} background
 * @param {ThemeWallpapers} wallpapers
 */
export function wallpaperFiles(background, wallpapers = {}) {
  const sources = { ...wallpapers, main: background };
  const files = [];
  let size = 0;
  for (const [key, path] of Object.entries(wallpaperPaths)) {
    const bytes = sources[key];
    if (!bytes) continue;
    checkBackground(bytes);
    size += bytes.length;
    checkWallpaperBudget(size);
    files.push([path, bytes]);
  }
  return files;
}

/** @returns {ThemeWallpapers} */
export function unpackWallpapers(entries) {
  return Object.fromEntries(wallpaperVariants.flatMap(key => {
    const bytes = entries.get(wallpaperPaths[key]);
    return bytes ? [[key, bytes]] : [];
  }));
}

/**
 * @param {ThemeWallpapers | undefined} wallpapers
 * @returns {Promise<ThemeWallpapers>}
 */
export async function readThemeWallpapers(wallpapers) {
  const validated = {};
  for (const role of wallpaperVariants) {
    const bytes = wallpapers?.[role];
    if (bytes) validated[role] = await readBackground(new Blob([new Uint8Array(bytes).buffer], { type: 'image/png' }));
  }
  return validated;
}

/**
 * @param {ThemeWallpapers | undefined} wallpapers
 * @returns {StoredWallpapers}
 */
export function encodeWallpapers(wallpapers) {
  return Object.fromEntries(wallpaperVariants.flatMap(key => {
    const encoded = encodeBackground(wallpapers?.[key]);
    return encoded ? [[key, encoded]] : [];
  }));
}

/**
 * @param {StoredWallpapers | undefined} wallpapers
 * @returns {ThemeWallpapers}
 */
export function decodeWallpapers(wallpapers) {
  return Object.fromEntries(wallpaperVariants.flatMap(key => {
    const bytes = decodeBackground(wallpapers?.[key]);
    return bytes ? [[key, bytes]] : [];
  }));
}
