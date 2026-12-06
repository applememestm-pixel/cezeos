import { checkBackground } from './ace-background.js';
import { defaultColors } from './ace-palette.js';

export const previewName = 'preview.png';
export const previewLimit = 32 * 1024;

export function checkThemePreview(bytes) {
  if (bytes.length > previewLimit) throw new RangeError('ACE preview is too large');
  checkBackground(bytes);
  const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (header.getUint32(16) > 400 || header.getUint32(20) > 240) {
    throw new RangeError('ACE preview exceeds 400 × 240 pixels');
  }
  return bytes;
}

export async function makeThemePreview(colors, preset) {
  const canvas = document.createElement('canvas');
  canvas.width = 400;
  canvas.height = 200;
  const context = canvas.getContext('2d');
  if (!context) return undefined;
  for (const [index, mode] of ['light', 'dark'].entries()) {
    const palette = { ...defaultColors(mode,preset), ...colors?.[mode] };
    const x = index * 200;
    const rect = (color, dx, dy, width, height) => {
      context.fillStyle = color;
      context.fillRect(x + dx, dy, width, height);
    };
    rect(palette.bg, 0, 0, 200, 200);
    rect(palette.surface, 12, 12, 176, 176);
    rect(palette.text, 24, 28, 72, 10);
    rect(palette.accent, 24, 53, 152, 4);
    rect(palette.raised, 24, 71, 152, 66);
    rect(palette.text, 36, 84, 107, 6);
    rect(palette.muted, 36, 101, 85, 6);
    rect(palette.accent, 24, 152, 56, 23);
  }
  const image = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
  return image ? checkThemePreview(new Uint8Array(await image.arrayBuffer())) : undefined;
}
