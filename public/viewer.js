// Полноэкранный просмотр изображений записи: стрелки, свайп, Esc, соседние
// кадры подгружаются заранее. Анимация — короткое появление; без неё при
// prefers-reduced-motion (правило в CSS).
import { icon } from './icons.js';

let dialog, image, counter, caption, original, list = [], position = 0, title = '';

function build() {
  if (dialog) return;
  dialog = document.createElement('dialog');
  dialog.className = 'viewer';
  dialog.setAttribute('aria-label', 'Просмотр изображений');
  dialog.innerHTML = '<div class="viewer-bar"><span class="viewer-counter" aria-live="polite"></span><span class="viewer-caption"></span>' +
    '<a class="btn viewer-original" target="_blank" rel="noopener">Оригинал</a>' +
    '<button type="button" class="icon-button viewer-close" aria-label="Закрыть">' + icon('x', 22) + '</button></div>' +
    '<button type="button" class="viewer-step prev" aria-label="Предыдущее изображение">' + icon('left', 26) + '</button>' +
    '<div class="viewer-stage"><img alt=""></div>' +
    '<button type="button" class="viewer-step next" aria-label="Следующее изображение">' + icon('right', 26) + '</button>';
  document.body.append(dialog);
  image = dialog.querySelector('img');
  counter = dialog.querySelector('.viewer-counter');
  caption = dialog.querySelector('.viewer-caption');
  original = dialog.querySelector('.viewer-original');
  dialog.querySelector('.viewer-close').addEventListener('click', () => dialog.close());
  dialog.querySelector('.prev').addEventListener('click', () => show(position - 1, -1));
  dialog.querySelector('.next').addEventListener('click', () => show(position + 1, 1));
  dialog.addEventListener('click', event => { if (event.target === dialog || event.target.classList.contains('viewer-stage')) dialog.close(); });
  dialog.addEventListener('keydown', event => {
    if (event.key === 'ArrowLeft') show(position - 1, -1);
    if (event.key === 'ArrowRight') show(position + 1, 1);
  });
  let startX = 0, startY = 0;
  dialog.addEventListener('pointerdown', event => { startX = event.clientX; startY = event.clientY; });
  dialog.addEventListener('pointerup', event => {
    const dx = event.clientX - startX, dy = event.clientY - startY;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) show(position + (dx < 0 ? 1 : -1), dx < 0 ? 1 : -1);
  });
  dialog.addEventListener('close', () => { image.removeAttribute('src'); });
}

function show(next, direction = 0) {
  if (next < 0 || next >= list.length) return;
  position = next;
  const item = list[position];
  image.classList.remove('slide-left', 'slide-right');
  void image.offsetWidth;
  if (direction) image.classList.add(direction > 0 ? 'slide-left' : 'slide-right');
  image.src = item.url;
  image.alt = title || 'Изображение ' + (position + 1);
  counter.textContent = list.length > 1 ? (position + 1) + ' / ' + list.length : '';
  caption.textContent = title;
  original.href = item.url;
  dialog.querySelector('.prev').hidden = position === 0;
  dialog.querySelector('.next').hidden = position === list.length - 1;
  for (const near of [list[position - 1], list[position + 1]]) if (near) new Image().src = near.url;
}

export function openViewer(images, index = 0, caption = '') {
  build();
  list = images;
  title = caption;
  if (!dialog.open) dialog.showModal();
  show(Math.min(Math.max(0, index), images.length - 1));
  dialog.querySelector('.viewer-close').focus();
}
