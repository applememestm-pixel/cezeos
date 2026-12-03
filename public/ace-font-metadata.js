import { inspectFont } from './ace-font.js';

const metadataTags = new Set(['name', 'OS/2', 'cmap']);
const woff2Tags = { 0: 'cmap', 5: 'name', 6: 'OS/2' };
const unicodeLimit = 0x110000;
const utf16 = new TextDecoder('utf-16be');

function view(bytes) {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

async function unpack(bytes, format, limit) {
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream(format)).getReader();
  const result = new Uint8Array(limit);
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return result.subarray(0, length);
      if (length + value.length > limit) throw new RangeError('Font data exceeds its declared size');
      result.set(value, length);
      length += value.length;
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}

function base128(header, cursor) {
  let value = 0;
  for (let count = 0; count < 5; count++) {
    const byte = header.getUint8(cursor.offset++);
    value = value * 128 + (byte & 127);
    if (value > 0xffffffff) break;
    if (byte < 128) return value;
  }
  throw new RangeError('Invalid WOFF2 table length');
}

async function woff2Tables(bytes, header, info) {
  const cursor = { offset: 48 };
  const lookup = new Map();
  let length = 0;
  for (let index = 0; index < info.tables; index++) {
    const flags = header.getUint8(cursor.offset++);
    const id = flags & 63;
    let tag = woff2Tags[id];
    if (id === 63) {
      tag = String.fromCharCode(...bytes.subarray(cursor.offset, cursor.offset + 4));
      cursor.offset += 4;
    }
    const original = base128(header, cursor);
    const version = flags >> 6;
    const transformed = id === 10 || id === 11 ? version !== 3 : version !== 0;
    const size = transformed ? base128(header, cursor) : original;
    if (metadataTags.has(tag) && !transformed) lookup.set(tag, [length, size]);
    length += size;
    if (length > info.decoded) throw new RangeError('Invalid WOFF2 table size');
  }
  const packedEnd = cursor.offset + header.getUint32(20);
  if (packedEnd > bytes.length) throw new RangeError('Invalid WOFF2 data size');
  const tables = await unpack(bytes.subarray(cursor.offset, packedEnd), 'brotli', length);
  if (tables.length !== length) throw new RangeError('Incomplete WOFF2 data');
  return new Map([...lookup].map(([tag, [offset, size]]) => [tag, view(tables.subarray(offset, offset + size))]));
}

async function readTables(bytes, info) {
  const header = view(bytes);
  if (info.format === 'woff2') return woff2Tables(bytes, header, info);
  const woff = info.format === 'woff';
  const tables = new Map();
  for (let index = 0; index < info.tables; index++) {
    const start = woff ? 44 + 20 * index : 12 + 16 * index;
    const tag = String.fromCharCode(...bytes.subarray(start, start + 4));
    if (!metadataTags.has(tag)) continue;
    const offset = header.getUint32(start + (woff ? 4 : 8));
    const size = header.getUint32(start + 12);
    const packed = woff ? header.getUint32(start + 8) : size;
    const content = bytes.subarray(offset, offset + packed);
    tables.set(tag, view(packed < size ? await unpack(content, 'deflate', size) : content));
  }
  return tables;
}

function readNames(table) {
  const names = new Map();
  if (!table || table.byteLength < 6) return names;
  const count = table.getUint16(2);
  const storage = table.getUint16(4);
  for (let index = 0; index < count; index++) {
    const start = 6 + index * 12;
    if (start + 12 > table.byteLength) break;
    const platform = table.getUint16(start);
    const language = table.getUint16(start + 4);
    const id = table.getUint16(start + 6);
    if (![1, 2, 4, 13, 14, 16, 17].includes(id)) continue;
    const length = table.getUint16(start + 8);
    const offset = storage + table.getUint16(start + 10);
    if (offset + length > table.byteLength || ![0, 1, 3].includes(platform)) continue;
    const priority = platform === 3 && language === 0x409 ? 3 : platform === 1 ? 1 : 2;
    if ((names.get(id)?.priority ?? 0) >= priority) continue;
    const content = new Uint8Array(table.buffer, table.byteOffset + offset, Math.min(length, 8192));
    const value = (platform === 1 ? new TextDecoder('macintosh') : utf16).decode(content)
      .replace(/[\x00-\x1f\x7f]/g, ' ').trim();
    if (value) names.set(id, { priority, value });
  }
  return names;
}

function markCharacters(table, start, format, covered) {
  const long = format >= 10;
  const size = long ? table.getUint32(start + 4) : table.getUint16(start + 2);
  if (size > table.byteLength - start) return;
  const cmap = new DataView(table.buffer, table.byteOffset + start, size);
  if (format === 4 && size >= 16) {
    const segments = cmap.getUint16(6) / 2;
    if (!Number.isInteger(segments) || 16 + segments * 8 > size) return;
    let previousEnd = -1;
    for (let index = 0; index < segments; index++) {
      const end = cmap.getUint16(14 + index * 2);
      const first = cmap.getUint16(16 + segments * 2 + index * 2);
      if (first <= previousEnd || first > end) continue;
      previousEnd = end;
      const delta = cmap.getInt16(16 + segments * 4 + index * 2);
      const field = 16 + segments * 6 + index * 2;
      const offset = cmap.getUint16(field);
      for (let point = first; point <= end && point < 0xffff; point++) {
        const glyphIndex = field + offset + (point - first) * 2;
        const glyph = offset === 0 ? point : glyphIndex + 2 <= size ? cmap.getUint16(glyphIndex) : 0;
        if ((offset === 0 || glyph) && ((glyph + delta) & 0xffff)) covered[point] = 1;
      }
    }
  } else if ((format === 12 || format === 13) && size >= 16) {
    const groups = Math.min(cmap.getUint32(12), Math.floor((size - 16) / 12));
    let previousEnd = -1;
    for (let index = 0; index < groups; index++) {
      const field = 16 + index * 12;
      const start = cmap.getUint32(field);
      const end = Math.min(unicodeLimit - 1, cmap.getUint32(field + 4));
      const glyph = cmap.getUint32(field + 8);
      if (start <= previousEnd || start > end) continue;
      if (glyph || format === 12) covered.fill(1, start + Number(glyph === 0), end + 1);
      previousEnd = end;
    }
  } else if (format === 0 && size >= 262) {
    for (let point = 0; point < 256; point++) if (cmap.getUint8(6 + point)) covered[point] = 1;
  } else if ((format === 6 && size >= 10) || (format === 10 && size >= 20)) {
    const first = long ? cmap.getUint32(12) : cmap.getUint16(6);
    const offset = long ? 20 : 10;
    const count = Math.min(long ? cmap.getUint32(16) : cmap.getUint16(8), (size - offset) / 2, unicodeLimit - first);
    for (let index = 0; index < count; index++) if (cmap.getUint16(offset + index * 2)) covered[first + index] = 1;
  }
}

function readCharacters(table) {
  if (!table || table.byteLength < 4) return [];
  const covered = new Uint8Array(unicodeLimit);
  const seen = new Set();
  for (let index = 0; index < Math.min(64, table.getUint16(2)); index++) {
    const field = 4 + index * 8;
    if (field + 8 > table.byteLength) break;
    const platform = table.getUint16(field);
    const encoding = table.getUint16(field + 2);
    const offset = table.getUint32(field + 4);
    if ((platform !== 0 && !(platform === 3 && (encoding === 1 || encoding === 10))) ||
      offset + 8 > table.byteLength || seen.has(offset)) continue;
    seen.add(offset);
    markCharacters(table, offset, table.getUint16(offset), covered);
  }
  covered.fill(0, 0xd800, 0xe000);
  const ranges = [];
  for (let start = covered.indexOf(1); start !== -1; ) {
    const next = covered.indexOf(0, start);
    ranges.push([start, (next === -1 ? covered.length : next) - 1]);
    if (next === -1) break;
    start = covered.indexOf(1, next);
  }
  return ranges;
}

export async function readFontMetadata(bytes) {
  const { format, size, ...details } = inspectFont(bytes);
  const tables = await readTables(bytes, { format, size, ...details }).catch(() => new Map());
  const names = readNames(tables.get('name'));
  const name = id => names.get(id)?.value;
  const os2 = tables.get('OS/2');
  const weight = os2?.byteLength >= 6 ? os2.getUint16(4) : undefined;
  return { format, size, name: name(4), family: name(16) ?? name(1), style: name(17) ?? name(2),
    weight, license: name(13), licenseUrl: name(14), characters: readCharacters(tables.get('cmap')) };
}

export function unicodeRange([start, end]) {
  const hex = point => point.toString(16).toUpperCase().padStart(4, '0');
  return start === end ? 'U+' + hex(start) : 'U+' + hex(start) + '–' + hex(end);
}
