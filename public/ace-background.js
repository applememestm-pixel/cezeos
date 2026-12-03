export const backgroundLimit = 512 * 1024;
const signature = [137, 80, 78, 71, 13, 10, 26, 10];

export function checkBackground(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 33 || bytes.length > backgroundLimit ||
      signature.some((byte, index) => byte !== bytes[index])) {
    throw new Error('Для фона нужен PNG размером до 512 КиБ.');
  }
  const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = header.getUint32(16);
  const height = header.getUint32(20);
  if (header.getUint32(8) !== 13 || header.getUint32(12) !== 0x49484452 ||
      width < 1 || height < 1 || width > 2048 || height > 2048) {
    throw new Error('Размер изображения должен быть не больше 2048 × 2048 пикселей.');
  }
  let offset = 8;
  while (offset + 12 <= bytes.length) {
    const length = header.getUint32(offset);
    const type = header.getUint32(offset + 4);
    offset += 12 + length;
    if (offset > bytes.length || type === 0x6163544c) break; // acTL marks animated PNG.
    if (type === 0x49454e44 && length === 0 && offset === bytes.length) return bytes;
  }
  throw new Error('Для фона нужен корректный PNG без анимации.');
}

export async function readBackground(file) {
  if (file.size > backgroundLimit) throw new Error('Для фона нужен PNG размером до 512 КиБ.');
  const bytes = checkBackground(new Uint8Array(await file.arrayBuffer()));
  const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
  image.close();
  return bytes;
}

export function decodeBackground(encoded) {
  if (typeof encoded !== 'string' || encoded.length > Math.ceil(backgroundLimit / 3) * 4) return null;
  try {
    return checkBackground(Uint8Array.from(atob(encoded), character => character.charCodeAt(0)));
  } catch {
    return null;
  }
}

export function encodeBackground(bytes) {
  if (!bytes) return null;
  checkBackground(bytes);
  let binary = '';
  for (let index = 0; index < bytes.length; index += 8192) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 8192));
  }
  return btoa(binary);
}

let displayed;
let objectUrl;
export function showBackground(bytes) {
  if (bytes === displayed) return;
  const root = document.documentElement;
  if (objectUrl) URL.revokeObjectURL(objectUrl);
  displayed = bytes;
  objectUrl = bytes ? URL.createObjectURL(new Blob([bytes], { type: 'image/png' })) : null;
  root.toggleAttribute('data-ace-background', Boolean(objectUrl));
  if (objectUrl) root.style.setProperty('--ace-background', 'url("' + objectUrl + '")');
  else root.style.removeProperty('--ace-background');
}
