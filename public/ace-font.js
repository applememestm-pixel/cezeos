export const fontLimit = 192 * 1024;
const family = 'CeZeOs ACE Custom';

const maxSfntSize = 2 * 1024 * 1024;
const sfntFlavors = [0x00010000, 0x4f54544f];
export const fontFormats = Object.freeze(['woff2', 'woff', 'ttf', 'otf']);

function invalid() {
  return new Error('Для оформления нужен отдельный файл WOFF2, WOFF, TTF или OTF размером до 192 КиБ.');
}

function tableRanges(header, size, start, count, entrySize, compressed) {
  const end = start + count * entrySize;
  if (count < 1 || count > 64 || end > size) throw invalid();
  const ranges = [];
  const tags = new Set();
  let plain = 12 + count * 16;
  for (let cursor = start; cursor < end; cursor += entrySize) {
    const tag = header.getUint32(cursor);
    const offset = header.getUint32(cursor + (compressed ? 4 : 8));
    const length = header.getUint32(cursor + 12);
    const packed = compressed ? header.getUint32(cursor + 8) : length;
    if (tags.has(tag) || packed > length || offset < end || offset % 4 !== 0 ||
        offset > size || packed > size - offset) throw invalid();
    tags.add(tag);
    if (packed) ranges.push([offset, offset + packed]);
    plain += Math.ceil(length / 4) * 4;
    if (plain > maxSfntSize) throw invalid();
  }
  ranges.sort(([a], [b]) => a - b);
  for (let i = 1; i < ranges.length; i++) {
    if (ranges[i][0] < ranges[i - 1][1]) throw invalid();
  }
  return plain;
}

export function inspectFont(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 12 || bytes.length > fontLimit) throw invalid();
  const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = header.getUint32(0);
  if (sfntFlavors.includes(magic)) {
    const tables = header.getUint16(4);
    const decoded = tableRanges(header, bytes.length, 12, tables, 16, false);
    return { format: magic === sfntFlavors[0] ? 'ttf' : 'otf', tables, size: bytes.length, decoded };
  }
  const format = magic === 0x774f4632 ? 'woff2' : magic === 0x774f4646 ? 'woff' : null;
  if (!format || bytes.length < (format === 'woff2' ? 48 : 44)) throw invalid();
  const tables = header.getUint16(12);
  const decoded = header.getUint32(16);
  if (!sfntFlavors.includes(header.getUint32(4)) || header.getUint32(8) !== bytes.length ||
      tables < 1 || tables > 64 || header.getUint16(14) !== 0 ||
      decoded < 12 + 16 * tables || decoded > maxSfntSize) throw invalid();
  if (format === 'woff') {
    if (tableRanges(header, bytes.length, 44, tables, 20, true) !== decoded) throw invalid();
  } else {
    const packed = header.getUint32(20);
    if (packed < 1 || packed > bytes.length - 48) throw invalid();
  }
  return { format, tables, size: bytes.length, decoded };
}

export function checkFont(bytes) {
  inspectFont(bytes);
  return bytes;
}

export function fontAssetName(role, bytes) {
  return 'fonts/' + role + '.' + inspectFont(bytes).format;
}

export function readFontAsset(entries, role) {
  const candidates = fontFormats.flatMap(ext => {
    const filename = 'fonts/' + role + '.' + ext;
    const bytes = entries.get(filename);
    return bytes ? [[filename, bytes]] : [];
  });
  if (candidates.length > 1) throw invalid();
  if (!candidates.length) return undefined;
  const [filename, bytes] = candidates[0];
  if (fontAssetName(role, bytes) !== filename) throw invalid();
  return bytes;
}

async function loadFont(bytes) {
  checkFont(bytes);
  try {
    return await new FontFace(family, bytes).load();
  } catch {
    throw new Error('Браузер не смог открыть этот шрифт.');
  }
}

export async function readFont(file) {
  if (file.size > fontLimit) throw new Error('Размер файла шрифта превышает 192 КиБ.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  await loadFont(bytes);
  return bytes;
}

export function decodeFont(encoded) {
  if (typeof encoded !== 'string' || encoded.length > Math.ceil(fontLimit / 3) * 4) return null;
  try {
    return checkFont(Uint8Array.from(atob(encoded), character => character.charCodeAt(0)));
  } catch {
    return null;
  }
}

export function encodeFont(bytes) {
  if (!bytes) return null;
  checkFont(bytes);
  let binary = '';
  for (let index = 0; index < bytes.length; index += 8192) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 8192));
  }
  return btoa(binary);
}

let current;
let generation = 0;
export async function showFont(bytes) {
  const request = ++generation;
  const root = document.documentElement;
  const face = bytes ? await loadFont(bytes).catch(() => null) : null;
  if (request !== generation) return;
  if (current) document.fonts.delete(current);
  current = face;
  if (face) document.fonts.add(face);
  root.toggleAttribute('data-ace-font', Boolean(face));
}
