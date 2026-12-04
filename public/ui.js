// Общие помощники интерфейса без состояния приложения.
import { icon } from './icons.js';

export const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export const uri = encodeURIComponent;
export const link = (view, id, tab) => '#' + view + (id ? '/' + uri(id) : '') + (tab ? '/' + uri(tab) : '');
export const params = values => new URLSearchParams(Object.entries(values).filter(([, v]) => v));
export const time = value => new Intl.DateTimeFormat('ru', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }).format(value);
export const day = value => new Intl.DateTimeFormat('ru', { day: 'numeric', month: 'long', year: 'numeric' }).format(value);
export const mediaUrl = id => '/api/m/' + id;

export const btn = (key, text, { symbol = '', css = 'btn', data = '', label = '', glyph = '' } = {}) =>
  '<button type="button" class="' + css + '" data-action="' + key + '" ' + data + (label ? ' aria-label="' + escape(label) + '"' : '') + '>' +
  (glyph || (symbol ? icon(symbol, 17) : '')) + escape(text) + '</button>';
export const idAttr = id => 'data-id="' + escape(id) + '"';
export const empty = text => '<p class="panel empty">' + escape(text) + '</p>';
export const heading = (title, note = '', tools = '') =>
  '<div class="heading"><div><h1>' + escape(title) + '</h1>' + (note ? '<p>' + escape(note) + '</p>' : '') + '</div>' + tools + '</div>';
export const stack = html => '<div class="stack">' + html + '</div>';
export const panel = html => '<section class="panel panel-pad stack">' + html + '</section>';
export const row = html => '<div class="row">' + html + '</div>';

export function avatar(subject, style = '') {
  const color = ['blue', 'violet', 'amber', 'mint'].includes(subject?.color) ? subject.color : 'mint';
  const initials = (subject?.name || '').split(/\s+/).slice(0, 2).map(word => [...word][0]).join('');
  if (subject?.avatar) {
    return '<span class="avatar ' + color + ' ' + style + ' has-image" aria-hidden="true"><img src="' + mediaUrl(subject.avatar) + '" alt="" loading="lazy" decoding="async"></span>';
  }
  return '<span class="avatar ' + color + ' ' + style + '" aria-hidden="true">' + (escape(initials) || icon('user')) + '</span>';
}

export function bytes(value) {
  if (!Number.isFinite(value) || value <= 0) return '';
  if (value < 1024) return value + ' Б';
  if (value < 1024 * 1024) return Math.round(value / 1024) + ' КБ';
  return (value / 1024 / 1024).toFixed(value < 10 * 1024 * 1024 ? 1 : 0).replace('.', ',') + ' МБ';
}

export function duration(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '';
  const total = Math.round(seconds);
  const h = Math.floor(total / 3600), m = Math.floor(total % 3600 / 60), s = total % 60;
  return h ? h + ':' + String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0') : m + ':' + String(s).padStart(2, '0');
}

export function plural(count, [one, few, many]) {
  const n = Math.abs(count) % 100, last = n % 10;
  return n > 10 && n < 20 ? many : last === 1 ? one : last > 1 && last < 5 ? few : many;
}

export function formatName(attachment) {
  const ext = /\.([a-z0-9]{1,5})$/i.exec(attachment.name || '')?.[1] || attachment.mime?.split('/')[1] || '';
  return ext.replace(/^x-/, '').toUpperCase();
}
