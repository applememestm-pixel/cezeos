import { aceOptions, resolveAce } from './ace.js';
import { paintAceColors, validateAceColors } from './ace-palette.js';
import { paintAceLayout, validateAceLayout } from './ace-layout.js';

export const pageOptions = ['palette', 'typography', 'corners', 'density'];
export const pageMeasures = ['radius', 'gap', 'avatar'];

const only = (input, names) => input && typeof input === 'object' && !Array.isArray(input) &&
  Object.keys(input).every(key => names.includes(key));

export function validatePageTheme(input) {
  if (input === null) return null;
  if (!only(input, ['version', 'tokens', 'colors', 'layout']) || input.version !== 1 ||
      !only(input.tokens, pageOptions) || (input.layout !== undefined && !only(input.layout, pageMeasures))) {
    throw new Error('Некорректное оформление страницы.');
  }
  for (const [key, value] of Object.entries(input.tokens)) {
    if (typeof value !== 'string' || !Object.hasOwn(aceOptions[key], value)) throw new Error('Неизвестный параметр оформления страницы.');
  }
  return { version: 1, tokens: input.tokens, colors: validateAceColors(input.colors), layout: validateAceLayout(input.layout) };
}

const paletteColors = {
  indigo: {
    light: { accent: '#354594', button: '#3d4ca4', hover: '#4a59ae', active: '#e5e9ff' },
    dark: { accent: '#b7c3ff', button: '#3d4ca4', hover: '#4a59ae', active: '#242a49' }
  },
  amber: {
    light: { accent: '#7a4619', button: '#84521e', hover: '#8d5921', active: '#fae9d4' },
    dark: { accent: '#efbf7a', button: '#84521e', hover: '#8d5921', active: '#35281b' }
  }
};

export function paintPageTheme(element, mode, raw) {
  const page = validatePageTheme(raw);
  element.classList.toggle('ace-page', Boolean(page));
  const tokens = resolveAce(page);
  for (const name of pageOptions) {
    const key = 'acePage' + name[0].toUpperCase() + name.slice(1);
    if (page) element.dataset[key] = tokens[name];
    else delete element.dataset[key];
  }
  // Start page themes from their own base palettes, regardless of the viewer's overrides.
  const source = page ? {
    light: page.colors.light ?? paletteColors[tokens.palette]?.light ?? {},
    dark: page.colors.dark ?? paletteColors[tokens.palette]?.dark ?? {}
  } : {};
  paintAceColors(element, mode, source);
  paintAceLayout(element, page?.layout ?? {});
}
