export const measurements = Object.freeze({
  radius: [4, 28, 16],
  button: [40, 56, 44],
  row: [44, 64, 48],
  gap: [6, 28, 15],
  sidebar: [170, 260, 204],
  avatar: [28, 56, 40],
  icon: [18, 30, 20],
  input: [4, 24, 10],
  zoom: [90, 120, 100],
  blur: [0, 16, 0],
  alpha: [88, 100, 100],
  wallpaperZoom: [100, 150, 100],
  wallpaperBlur: [0, 16, 0],
});

export const layoutChoices = Object.freeze({
  panelSide: ['start', 'end'],
  scrollbars: ['standard', 'thin'],
  selection: ['standard', 'accent'],
  activeMark: ['standard', 'underline'],
  motionSpeed: ['standard', 'fast', 'slow'],
  pageMotion: ['standard', 'fade', 'none'],
  chatMotion: ['standard', 'fade', 'none'],
  messageMotion: ['standard', 'fade', 'none'],
  reactionMotion: ['standard', 'fade', 'none'],
  notificationMotion: ['standard', 'fade', 'none'],
  shadows: ['standard', 'subtle', 'none'],
  wallpaperPosition: ['center', 'top', 'bottom'],
  wallpaperPattern: ['none', 'dots', 'grid'],
});

export function validateAceLayout(input) {
  if (input === undefined || input === null) return {};
  if (typeof input !== 'object' || Array.isArray(input)) throw new Error('Некорректная геометрия ACE.');
  const result = {};
  for (const [key, value] of Object.entries(input)) {
    if (Object.hasOwn(measurements, key)) {
      const [min, max] = measurements[key];
      if (!Number.isInteger(value) || value < min || value > max) throw new Error('Размер за допустимыми пределами.');
    } else if (!Object.hasOwn(layoutChoices, key) || !layoutChoices[key].includes(value)) {
      throw new Error('Неизвестный параметр геометрии или эффектов.');
    }
    result[key] = value;
  }
  return result;
}

const units = { zoom: '%', alpha: '%', wallpaperZoom: '%' };
export function paintAceLayout(element, layout) {
  element.dataset.aceMetrics = Object.keys(measurements).filter(key => layout[key] !== undefined).join(' ');
  for (const key of Object.keys(measurements)) {
    const css = '--ace-' + key;
    if (layout[key] === undefined) element.style.removeProperty(css);
    else element.style.setProperty(css, layout[key] + (units[key] ?? 'px'));
  }
  for (const key of Object.keys(layoutChoices)) {
    const name = 'ace' + key[0].toUpperCase() + key.slice(1);
    if (layout[key]) element.dataset[name] = layout[key];
    else delete element.dataset[name];
  }
}
