import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveAce } from './public/ace.js';

test('ACE resolves theme, global and device layers with version and token fallbacks', () => {
  const theme = { version: 1, tokens: { typography: 'serif', corners: 'rounded', density: 'compact' } };
  const global = { version: 1, tokens: { corners: 'square', motion: 'reduced', textSize: 'large' } };
  const device = { version: 1, tokens: { typography: 'mono', corners: 'url(https://example.test)', density: 'constructor' } };
  assert.deepEqual(resolveAce(theme, global, device), {
    palette: 'default', typography: 'mono', textSize: 'large', corners: 'square', density: 'compact', motion: 'reduced',
    direction: 'system', iconStyle: 'outline', iconSet: 'standard', iconSize: 'standard', iconWeight: 'standard',
    iconColor: 'standard', avatarShape: 'system', presenceStyle: 'dot'
  });
  assert.deepEqual(resolveAce({ version: 2, tokens: global.tokens }), resolveAce());
  assert.deepEqual(resolveAce({ version: 1, tokens: Object.create(global.tokens) }), resolveAce());
});

test('ACE packages round-trip and reject corrupt data, unknown tokens and oversized files', async () => {
  const { acePackageLimit, exportAcePackage, importAcePackage } = await import('./public/ace-package.js');
  const tokens = { corners: 'square', typography: 'serif', motion: 'reduced' };
  const file = exportAcePackage('Моя тема', tokens);
  assert.deepEqual(await importAcePackage(file), { name: 'Моя тема', tokens });
  const tampered = new Uint8Array(await file.arrayBuffer());
  tampered[45] ^= 1;
  await assert.rejects(importAcePackage(new Blob([tampered])));
  await assert.rejects(importAcePackage(new Blob([new Uint8Array(acePackageLimit + 1)])));
  assert.throws(() => exportAcePackage('Тема', { typography: 'url(https://example.test)' }));
});


test('ACE packages validate the declared PNG background and preserve it on export', async () => {
  const { exportAcePackage, importAcePackage } = await import('./public/ace-package.js');
  const bytes = Uint8Array.from(Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRfkAAAAASUVORK5CYII=', 'base64'));
  const name = 'С фоном';
  const tokens = { palette: 'indigo' };
  const result = await importAcePackage(exportAcePackage(name, tokens, bytes));
  assert.deepEqual(result, { name, tokens, background: bytes });
  bytes[16] = 255;
  assert.throws(() => exportAcePackage(name, tokens, bytes), /2048/);
});

test('ACE packages round-trip independent wallpapers, action icons and release metadata', async () => {
  const { exportAcePackage, importAcePackage } = await import('./public/ace-package.js');
  const png = Uint8Array.from(Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRfkAAAAASUVORK5CYII=', 'base64'));
  const actionIcon = new TextEncoder().encode('<svg viewBox="0 0 24 24"><path d="M2 3L22 12L2 21Z"/></svg>');
  const name = 'С обоями';
  const tokens = { direction: 'rtl', iconSet: 'angular', avatarShape: 'round', presenceStyle: 'ring' };
  const metadata = { version: '2.1.0', license: 'OFL-1.1', platforms: ['web', 'desktop'] };
  const wallpapers = { light: png, dark: png, chat: png, chatLight: png, chatDark: png };
  const loaded = await importAcePackage(exportAcePackage(name, tokens, png, null, null, undefined, { wallpaperBlur: 6 },
    { metadata, wallpapers, preview: png, actionIcon }));
  assert.deepEqual(loaded, { name, tokens, metadata, wallpapers, preview: png, actionIcon, background: png, layout: { wallpaperBlur: 6 } });
  assert.throws(() => exportAcePackage(name, tokens, null, null, null, undefined, undefined,
    { metadata: { platforms: ['web', 'web'] } }));
});

test('ACE packages round-trip a WOFF2 resource and reject font collections and oversized decoded data', async () => {
  const { exportAcePackage, importAcePackage } = await import('./public/ace-package.js');
  const bytes = new Uint8Array(50);
  const header = new DataView(bytes.buffer);
  header.setUint32(0, 0x774f4632);
  header.setUint32(4, 0x00010000);
  header.setUint32(8, bytes.length);
  header.setUint16(12, 1);
  header.setUint32(16, 32);
  header.setUint32(20, 1);
  const fontPackage = exportAcePackage('Проверка', {}, null, bytes);
  assert.deepEqual((await importAcePackage(fontPackage)).font, bytes);
  header.setUint32(4, 0x74746366);
  assert.throws(() => exportAcePackage('Проверка', {}, null, bytes), /WOFF2/);
  header.setUint32(4, 0x00010000);
  header.setUint32(16, 3 * 1024 * 1024);
  assert.throws(() => exportAcePackage('Проверка', {}, null, bytes), /WOFF2/);
});

test('ACE packages preserve a navigation glyph and reject SVG with active or external content', async () => {
  const { exportAcePackage, importAcePackage } = await import('./public/ace-package.js');
  const { renderAceIcon } = await import('./public/ace-icon.js');
  const icon = new TextEncoder().encode('<svg viewBox="0 0 24 24"><path d="M4 4L20 20"/></svg>');
  const result = await importAcePackage(exportAcePackage('Значок', {}, null, null, icon));
  assert.deepEqual(result.icon, icon);
  assert.match(renderAceIcon(icon), /aria-hidden="true".*<path d="M4 4L20 20"/);

  for (const markup of [
    '<path d="M1 1L4 4" onclick="alert(1)"/>',
    '<image href="https://example.test/1"/>',
    '<foreignObject><p>Text</p></foreignObject>',
    '<path d="M1 1L4 4"/><style>*{display:none}</style>',
  ]) {
    const bytes = new TextEncoder().encode('<svg viewBox="0 0 24 24">' + markup + '</svg>');
    assert.throws(() => exportAcePackage('Значок', {}, null, null, bytes), /SVG/);
  }
});

test('ACE normalizes color notation, packages both modes and rejects unreadable or executable palettes', async () => {
  const { exportAcePackage, importAcePackage } = await import('./public/ace-package.js');
  const colors = {
    light: { bg: 'rgb(255,255,255)', secondary: 'hsl(240,100%,50%)' },
    dark: { backdrop: '#101010', line: '#333' }
  };
  const theme = await importAcePackage(exportAcePackage('Мои цвета', {}, null, null, null, colors));
  assert.deepEqual(theme.colors, {
    light: { bg: '#ffffff', secondary: '#0000ff' },
    dark: { backdrop: '#101010', line: '#333333' }
  });
  assert.throws(() => exportAcePackage('Низкий контраст', {}, null, null, null, { dark: { text: '#111111' } }), /контраст/);
  assert.throws(() => exportAcePackage('Код', {}, null, null, null, { dark: { bg: 'url(https://example.test/)' } }), /цвет/);
});

test('ACE layout transfers bounded geometry and effects without accepting raw CSS', async () => {
  const { exportAcePackage, importAcePackage } = await import('./public/ace-package.js');
  const layout = { sidebar: 224, avatar: 36, motionSpeed: 'slow', chatMotion: 'none', wallpaperPosition: 'top' };
  const imported = await importAcePackage(exportAcePackage('Геометрия', {}, null, null, null, undefined, layout));
  assert.deepEqual(imported.layout, layout);
  assert.throws(() => exportAcePackage('Большая панель', {}, null, null, null, undefined, { sidebar: 500 }));
  assert.throws(() => exportAcePackage('CSS', {}, null, null, null, undefined, { wallpaperPosition: 'url(https://example.test/)' }));
});

test('ACE packages preserve the detected font format and reject overlapping font tables', async () => {
  const { exportAcePackage, importAcePackage } = await import('./public/ace-package.js');
  const { fontAssetName, inspectFont } = await import('./public/ace-font.js');
  const makeSfnt = magic => {
    const bytes = new Uint8Array(32);
    const header = new DataView(bytes.buffer);
    header.setUint32(0, magic);
    header.setUint16(4, 1);
    header.setUint32(12, 0x6e616d65);
    header.setUint32(20, 28);
    header.setUint32(24, 4);
    return bytes;
  };
  const ttf = makeSfnt(0x00010000);
  const otf = makeSfnt(0x4f54544f);
  assert.equal(fontAssetName('interface', ttf), 'fonts/interface.ttf');
  assert.equal(fontAssetName('headings', otf), 'fonts/headings.otf');

  const woff = new Uint8Array(68);
  const header = new DataView(woff.buffer);
  header.setUint32(0, 0x774f4646);
  header.setUint32(4, 0x00010000);
  header.setUint32(8, woff.length);
  header.setUint16(12, 1);
  header.setUint32(16, 32);
  header.setUint32(44, 0x6e616d65);
  header.setUint32(48, 64);
  header.setUint32(52, 4);
  header.setUint32(56, 4);
  assert.equal(inspectFont(woff).format, 'woff');
  const imported = await importAcePackage(exportAcePackage('Мои шрифты', {}, null, ttf, null,
    undefined, undefined, { roleFonts: { headings: otf, messages: woff } }));
  assert.deepEqual(imported.font, ttf);
  assert.deepEqual(imported.roleFonts, { messages: woff, headings: otf });
  header.setUint32(48, 60);
  assert.throws(() => inspectFont(woff), /WOFF/);
});
