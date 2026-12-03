import { decodeRoleFonts, encodeRoleFonts, paintAceType, validateAceType } from './ace-type.js';
import { paintAceLayout, validateAceLayout } from './ace-layout.js';
import { applyAceColors, refreshAceColors, validateAceColors } from './ace-palette.js';
import { encodeAceIcon, readAceIcon } from './ace-icon.js';
import { decodeFont, encodeFont, showFont } from './ace-font.js';
import { decodeBackground, encodeBackground, showBackground } from './ace-background.js';
import { decodeWallpapers, encodeWallpapers, wallpaperFiles } from './ace-wallpapers.js';
import { themeMetadata } from './ace-manifest.js';
import { acePresets } from './ace-presets.js';

const key = 'cezeos-ace-v1';

export const aceOptions = Object.freeze({
  palette: Object.freeze({ default: 'По системе', ...Object.fromEntries(acePresets.map(theme => [theme.id, theme.name])),
    indigo: 'Индиго', amber: 'Янтарная' }),
  typography: Object.freeze({ system: 'Medeo Sans', serif: 'Medeo Serif', mono: 'Medeo Mono' }),
  textSize: Object.freeze({ standard: 'Обычный', large: 'Крупный' }),
  corners: Object.freeze({ standard: 'Обычные', square: 'Прямые', rounded: 'Мягкие' }),
  density: Object.freeze({ standard: 'Обычная', compact: 'Компактная' }),
  direction: Object.freeze({ system: 'Как на устройстве', ltr: 'Слева направо', rtl: 'Справа налево' }),
  iconStyle: Object.freeze({ outline: 'Контур', fill: 'Заливка' }),
  iconSet: Object.freeze({ standard: 'Обычный', angular: 'Угловатый' }),
  iconSize: Object.freeze({ standard: 'Обычная', large: 'Крупная' }),
  iconWeight: Object.freeze({ standard: 'Обычная', heavy: 'Толстая' }),
  iconColor: Object.freeze({ standard: 'Как текст', accent: 'Акцент темы' }),
  avatarShape: Object.freeze({ system: 'Как в интерфейсе', round: 'Круглая', rounded: 'Скруглённая' }),
  presenceStyle: Object.freeze({ dot: 'Точка', ring: 'Кольцо' }),
  motion: Object.freeze({ system: 'Системная', reduced: 'Меньше движения' })
});

export function resolveAce(...layers) {
  const tokens = { palette: 'default', typography: 'system', textSize: 'standard', corners: 'standard', density: 'standard', motion: 'system', direction: 'system',
    iconStyle: 'outline', iconSet: 'standard', iconSize: 'standard', iconWeight: 'standard', iconColor: 'standard',
    avatarShape: 'system', presenceStyle: 'dot' };
  for (const layer of layers) {
    if (layer?.version !== 1 || typeof layer.tokens !== 'object' || !layer.tokens) continue;
    for (const [name, options] of Object.entries(aceOptions)) {
      if (!Object.hasOwn(layer.tokens, name)) continue;
      const value = layer.tokens[name];
      if (typeof value === 'string' && Object.hasOwn(options, value)) tokens[name] = value;
    }
  }
  return tokens;
}

function storedLayer() {
  try {
    return JSON.parse(localStorage.getItem(key));
  } catch {
    return null;
  }
}

export function safeMode() {
  return new URL(location.href).searchParams.get('ace') === 'safe';
}

export function savedAce() {
  return resolveAce(safeMode() ? null : storedLayer());
}

export function savedBackground() {
  return safeMode() ? null : decodeBackground(storedLayer()?.background);
}
export function savedWallpapers() {
  return safeMode() ? {} : decodeWallpapers(storedLayer()?.wallpapers);
}

export function applyAceBackground(background, wallpapers) {
  const mode = document.documentElement.dataset.theme;
  showBackground(wallpapers?.[mode] ?? background);
}

export function savedFont() {
  return safeMode() ? null : decodeFont(storedLayer()?.font);
}

export function savedIcon() {
  return safeMode() ? null : readAceIcon(storedLayer()?.icon);
}
export function savedActionIcon() {
  return safeMode() ? null : readAceIcon(storedLayer()?.actionIcon);
}

function storedColors(layer) {
  try { return validateAceColors(layer?.colors); } catch { return {}; }
}

export function savedColors() {
  return safeMode() ? {} : storedColors(storedLayer());
}

function storedLayout(layer) {
  try { return validateAceLayout(layer?.layout); } catch { return {}; }
}

export function savedLayout() {
  return safeMode() ? {} : storedLayout(storedLayer());
}

export function applyAceLayout(layout) {
  paintAceLayout(document.documentElement, validateAceLayout(layout));
}

function storedType(layer) {
  try { return validateAceType(layer?.typography); } catch { return {}; }
}

export function savedType() {
  const layer = safeMode() ? null : storedLayer();
  return { typography: storedType(layer), roleFonts: decodeRoleFonts(layer?.roleFonts) };
}

export function applyAceType(typography, roleFonts, interfaceFont) {
  paintAceType(document.documentElement, validateAceType(typography), encodeRoleFonts(roleFonts), interfaceFont ? '"CeZeOs ACE Custom"' : null);
}

export function applySavedAce() {
  previewAce(savedAce());
  applyAceColors(savedColors());
  applyAceLayout(savedLayout());
  applyAceBackground(savedBackground(), savedWallpapers());
  const font = savedFont();
  void showFont(font);
  const { typography, roleFonts } = savedType();
  applyAceType(typography, roleFonts, font);
}

export function canRestoreAce() {
  return storedLayer()?.previous?.version === 1;
}

export function restoreAce() {
  const stored = storedLayer();
  const previous = stored?.previous;
  if (previous?.version === 1) {
    writeLayer(snapshotLayer(previous), previous.baseId === stored.baseId ? stored.base : previous, stored);
  }
}

export function canResetAceEdits() {
  return storedLayer()?.base?.version === 1;
}

export function resetAceEdits() {
  const stored = storedLayer();
  if (stored?.base?.version === 1) writeLayer(snapshotLayer(stored.base), stored.base, stored);
}

function packageInfo(value) {
  if (typeof value?.name !== 'string' || !value.name.trim() || value.name.length > 100) return undefined;
  try { return { name: value.name.trim(), metadata: themeMetadata(value.metadata) }; }
  catch { return undefined; }
}

export function savedPackageInfo() {
  return safeMode() ? undefined : packageInfo(storedLayer()?.package);
}

export function previewAce(tokens) {
  const safe = resolveAce({ version: 1, tokens });
  if (safe.direction === 'system') document.documentElement.removeAttribute('dir');
  else document.documentElement.dir = safe.direction;
  for (const [name, value] of Object.entries(safe)) {
    document.documentElement.dataset['ace' + name[0].toUpperCase() + name.slice(1)] = value;
  }
  window.cezeosTheme?.preset(acePresets.find(theme => theme.id === safe.palette)?.mode);
  refreshAceColors();
}

function snapshotLayer(layer) {
  return {
    version: 1, tokens: resolveAce(layer), background: encodeBackground(decodeBackground(layer?.background)),
    font: encodeFont(decodeFont(layer?.font)), icon: encodeAceIcon(readAceIcon(layer?.icon)),
    actionIcon: encodeAceIcon(readAceIcon(layer?.actionIcon)), colors: storedColors(layer),
    layout: storedLayout(layer), typography: storedType(layer), roleFonts: encodeRoleFonts(decodeRoleFonts(layer?.roleFonts)),
    wallpapers: encodeWallpapers(decodeWallpapers(layer?.wallpapers)), package: packageInfo(layer?.package),
    baseId: layer?.baseId
  };
}

function writeLayer(layer, base, current) {
  const baseId = base?.baseId;
  localStorage.setItem(key, JSON.stringify({ ...layer, baseId, base, previous: snapshotLayer(current) }));
  applySavedAce();
}

export function saveAce(tokens, background = null, font = null, icon = null, colors, layout, type, wallpapers, actionIcon,
    { source, info } = {}) {
  const stored = storedLayer();
  const layer = snapshotLayer(stored);
  const activeWallpapers = wallpapers ?? decodeWallpapers(stored?.wallpapers);
  wallpaperFiles(background, activeWallpapers);
  Object.assign(layer, {
    tokens: resolveAce({ version: 1, tokens }), background: encodeBackground(background),
    font: encodeFont(font), icon: encodeAceIcon(icon), wallpapers: encodeWallpapers(activeWallpapers)
  });
  if (colors !== undefined) layer.colors = validateAceColors(colors);
  if (layout !== undefined) layer.layout = validateAceLayout(layout);
  if (type !== undefined) {
    layer.typography = validateAceType(type.typography);
    layer.roleFonts = encodeRoleFonts(type.roleFonts);
  }
  if (actionIcon !== undefined) layer.actionIcon = encodeAceIcon(actionIcon);
  if (info) layer.package = packageInfo(info);
  let base = stored?.base;
  if (source) {
    base = {
      version: 1, tokens: resolveAce({ version: 1, tokens: source.tokens }), background: encodeBackground(source.background),
      font: encodeFont(source.font), icon: encodeAceIcon(source.icon), actionIcon: encodeAceIcon(source.actionIcon),
      colors: validateAceColors(source.colors), layout: validateAceLayout(source.layout),
      typography: validateAceType(source.typography), roleFonts: encodeRoleFonts(source.roleFonts),
      wallpapers: encodeWallpapers(source.wallpapers), package: packageInfo(source),
      baseId: Math.max(Date.now(), (stored?.baseId ?? 0) + 1)
    };
  }
  writeLayer(layer, base, stored);
}

export function resetAce() {
  localStorage.removeItem(key);
  applySavedAce();
}
