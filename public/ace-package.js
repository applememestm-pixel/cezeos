import { checkExtraFont, extraFontLimit, extraFontRoles, validateAceType } from './ace-type.js';
import { validateAceLayout } from './ace-layout.js';
import { validateAceColors } from './ace-palette.js';
import { actionIconPath, iconLimit, navigationIconPath, parseAceIcon } from './ace-icon.js';
import { aceOptions } from './ace.js';
import { checkFont, fontLimit, fontFormats, fontAssetName, readFontAsset } from './ace-font.js';
import { backgroundLimit } from './ace-background.js';
import { checkWallpaperBudget, mainWallpaperPath, unpackWallpapers, wallpaperFiles, wallpaperNames } from './ace-wallpapers.js';
import { checkThemePreview, previewLimit, previewName } from './ace-preview.js';
import { makeThemeManifest, readThemeManifest } from './ace-manifest.js';

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });
const maxEntry = 8192;
export const acePackageLimit = 32768 + backgroundLimit + fontLimit + 2 * iconLimit + extraFontRoles.length * extraFontLimit + previewLimit;
const assets = new Map([...wallpaperNames.map(name => [name, backgroundLimit]), [navigationIconPath, iconLimit],
  [actionIconPath, iconLimit], [previewName, previewLimit],
  ...['interface', ...extraFontRoles].flatMap(role => fontFormats.map(ext =>
    ['fonts/' + role + '.' + ext, role === 'interface' ? fontLimit : extraFontLimit]))]);
const names = ['manifest.json', 'theme.json', ...assets.keys()];

function invalid() {
  return new Error('Пакет .aqtheme повреждён или использует неподдерживаемый формат.');
}

function checksum(bytes) {
  let crc = -1;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ -1) >>> 0;
}

function record(size) {
  const bytes = new Uint8Array(size);
  const view = new DataView(bytes.buffer);
  return { bytes, word: (offset, value) => view.setUint16(offset, value, true),
    long: (offset, value) => view.setUint32(offset, value, true) };
}

function validate(manifest, theme, backgrounds, font, icon, roleFonts, preview, actionIcon) {
  const resources = [...backgrounds.map(([name]) => name), font && fontAssetName('interface', font),
    icon && navigationIconPath, actionIcon && actionIconPath, preview && previewName,
    ...extraFontRoles.map(role => roleFonts[role] && fontAssetName(role, roleFonts[role]))].filter(Boolean);
  const keys = value => value && typeof value === 'object' && !Array.isArray(value);
  const metadata = readThemeManifest(manifest, resources);
  if (!keys(theme) || theme.version !== 1 || !keys(theme.tokens) ||
      Object.keys(theme).some(key => key !== 'version' && key !== 'tokens' && key !== 'colors' && key !== 'layout' && key !== 'typography')) throw invalid();
  validateAceColors(theme.colors);
  validateAceLayout(theme.layout);
  validateAceType(theme.typography);
  if (font) checkFont(font);
  if (icon) parseAceIcon(icon);
  if (actionIcon) parseAceIcon(actionIcon);
  if (preview) checkThemePreview(preview);
  for (const bytes of Object.values(roleFonts)) checkExtraFont(bytes);
  for (const [key, value] of Object.entries(theme.tokens)) {
    if (!Object.hasOwn(aceOptions, key) || typeof value !== 'string' ||
        !Object.hasOwn(aceOptions[key], value)) throw invalid();
  }
  return metadata;
}

export function exportAcePackage(name, tokens, background = null, font = null, icon = null, colors, layout, { typography, roleFonts = {}, preview, metadata, wallpapers, actionIcon } = {}) {
  const backgrounds = wallpaperFiles(background, wallpapers);
  const resources = [...backgrounds.map(([name]) => name), font && fontAssetName('interface', font),
    icon && navigationIconPath, actionIcon && actionIconPath, preview && previewName,
    ...extraFontRoles.map(role => roleFonts[role] && fontAssetName(role, roleFonts[role]))].filter(Boolean);
  const manifest = makeThemeManifest(name, resources, metadata);
  const portableTokens = { ...tokens };
  const palette = validateAceColors(colors);
  const appearance = validateAceLayout(layout);
  const type = validateAceType(typography);
  const theme = { version: 1, tokens: portableTokens, ...(Object.keys(palette).length && { colors: palette }),
    ...(Object.keys(appearance).length && { layout: appearance }),
    ...(Object.keys(type).length && { typography: type }) };
  validate(manifest, theme, backgrounds, font, icon, roleFonts, preview, actionIcon);
  const entries = [manifest, theme].map(value => encoder.encode(JSON.stringify(value)));
  const filenames = names.slice(0, 2).concat(manifest.resources);
  entries.push(...backgrounds.map(([, bytes]) => bytes));
  if (font) entries.push(font);
  if (icon) entries.push(icon);
  if (actionIcon) entries.push(actionIcon);
  if (preview) entries.push(preview);
  for (const role of extraFontRoles) if (roleFonts[role]) entries.push(roleFonts[role]);
  const locals = [];
  const directory = [];
  let offset = 0;
  let directorySize = 0;
  for (const [i, body] of entries.entries()) {
    const filename = encoder.encode(filenames[i]);
    const crc = checksum(body);
    const local = record(30 + filename.length);
    local.long(0, 0x04034b50);
    local.word(4, 20);
    local.long(14, crc);
    local.long(18, body.length);
    local.long(22, body.length);
    local.word(26, filename.length);
    local.bytes.set(filename, 30);
    locals.push(local.bytes, body);
    const entry = record(46 + filename.length);
    entry.long(0, 0x02014b50);
    entry.word(4, 20);
    entry.word(6, 20);
    entry.long(16, crc);
    entry.long(20, body.length);
    entry.long(24, body.length);
    entry.word(28, filename.length);
    entry.long(42, offset);
    entry.bytes.set(filename, 46);
    directory.push(entry.bytes);
    offset += local.bytes.length + body.length;
    directorySize += entry.bytes.length;
  }
  const end = record(22);
  end.long(0, 0x06054b50);
  end.word(8, entries.length);
  end.word(10, entries.length);
  end.long(12, directorySize);
  end.long(16, offset);
  return new Blob([...locals, ...directory, end.bytes], { type: 'application/zip' });
}

async function unpack(data, method, size) {
  if (method === 0) return data;
  if (method !== 8) throw invalid();
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  const reader = stream.getReader();
  const output = new Uint8Array(size);
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return output.subarray(0, length);
      if (length + value.length > size) throw invalid();
      output.set(value, length);
      length += value.length;
    }
  } finally {
    await reader.cancel();
  }
}

export async function importAcePackage(file) {
  if (file.size < 22 || file.size > acePackageLimit) throw invalid();
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const view = new DataView(bytes.buffer);
    const word = at => view.getUint16(at, true);
    const long = at => view.getUint32(at, true);
    const end = bytes.length - 22;
    const start = long(end + 16);
    const count = word(end + 10);
    if (long(end) !== 0x06054b50 || long(end + 4) !== 0 || word(end + 8) !== count ||
        (count < 2 || count > 6 + wallpaperNames.length + extraFontRoles.length) ||
        word(end + 20) !== 0 || start + long(end + 12) !== end) throw invalid();
    const entries = new Map();
    const ranges = [];
    let cursor = start;
    let wallpaperSize = 0;
    for (let i = 0; i < count; i++) {
      if (long(cursor) !== 0x02014b50 || word(cursor + 34) !== 0) throw invalid();
      const flags = word(cursor + 8);
      const method = word(cursor + 10);
      const crc = long(cursor + 16);
      const packed = long(cursor + 20);
      const size = long(cursor + 24);
      const nameLength = word(cursor + 28);
      const name = decoder.decode(bytes.subarray(cursor + 46, cursor + 46 + nameLength));
      const local = long(cursor + 42);
      cursor += 46 + nameLength + word(cursor + 30) + word(cursor + 32);
      if (!names.includes(name) || entries.has(name) || flags & ~0x800 || size > (assets.get(name) ?? maxEntry) ||
          local + 30 > start || long(local) !== 0x04034b50 || word(local + 6) !== flags ||
          word(local + 8) !== method || long(local + 14) !== crc || long(local + 18) !== packed ||
          long(local + 22) !== size || word(local + 26) !== nameLength ||
          decoder.decode(bytes.subarray(local + 30, local + 30 + nameLength)) !== name) throw invalid();
      const begin = local + 30 + nameLength + word(local + 28);
      if (begin + packed > start) throw invalid();
      if (wallpaperNames.includes(name)) checkWallpaperBudget(wallpaperSize += size);
      const content = await unpack(bytes.subarray(begin, begin + packed), method, size);
      if (content.length !== size || checksum(content) !== crc) throw invalid();
      ranges.push([local, begin + packed]);
      entries.set(name, assets.has(name) ? content : JSON.parse(decoder.decode(content)));
    }
    ranges.sort(([a], [b]) => a - b);
    let expected = 0;
    for (const [from, to] of ranges) {
      if (from !== expected) throw invalid();
      expected = to;
    }
    if (cursor !== end || expected !== start) throw invalid();
    const manifest = entries.get('manifest.json');
    const theme = entries.get('theme.json');
    const background = entries.get(mainWallpaperPath);
    const wallpapers = unpackWallpapers(entries);
    const font = readFontAsset(entries, 'interface');
    const icon = entries.get(navigationIconPath);
    const actionIcon = entries.get(actionIconPath);
    const preview = entries.get(previewName);
    const roleFonts = Object.fromEntries(extraFontRoles.flatMap(role => {
      const content = readFontAsset(entries, role);
      return content ? [[role, content]] : [];
    }));
    const metadata = validate(manifest, theme, wallpaperFiles(background, wallpapers), font, icon, roleFonts, preview, actionIcon);
    const colors = validateAceColors(theme.colors);
    const layout = validateAceLayout(theme.layout);
    const typography = validateAceType(theme.typography);
    return { name: manifest.name, tokens: theme.tokens, ...(Object.keys(metadata).length && { metadata }),
      ...(Object.keys(wallpapers).length && { wallpapers }), ...(actionIcon && { actionIcon }),
      ...(Object.keys(colors).length && { colors }), ...(Object.keys(layout).length && { layout }),
      ...(Object.keys(typography).length && { typography }), ...(Object.keys(roleFonts).length && { roleFonts }), ...(background && { background }), ...(font && { font }), ...(icon && { icon }), ...(preview && { preview }) };
  } catch {
    throw invalid();
  }
}
