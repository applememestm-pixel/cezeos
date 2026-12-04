// Карточки записей: текст, изображение, галерея, видео, музыка, файл, ссылка,
// смешанные записи, репосты и цитаты. Только разметка; поведение — в app.js.
import { icon } from './icons.js';
import { player } from './controls.js';
import { escape, link, time, btn, idAttr, avatar, bytes, duration, plural, formatName } from './ui.js';

export const kinds = { photo: 'Фото', gallery: 'Галерея', audio: 'Музыка', video: 'Видео', article: 'Статья', file: 'Файл', link: 'Ссылка', mixed: 'Вложения' };
export const privacy = { public: 'Публичная', members: 'Участники', friends: 'Друзья', private: 'Только я' };

const chip = text => text ? '<span class="meta-chip">' + escape(text) + '</span>' : '';

function credit(post) {
  return [post.credit, post.work_type && post.work_type !== 'Оригинал' ? post.work_type : ''].filter(Boolean).join(' · ');
}

function imageBlock(post, images) {
  const caption = [post.title && post.kind !== 'article' ? post.title : '', credit(post)].filter(Boolean).join(' · ');
  const alt = post.title || 'Изображение';
  if (images.length === 1) {
    return '<figure class="photo"><button type="button" class="photo-open" data-action="viewer" ' + idAttr(post.id) + ' data-index="0" aria-label="Открыть изображение">' +
      '<img src="' + escape(images[0].url) + '" alt="' + escape(alt) + '" loading="lazy" decoding="async"></button>' +
      (caption ? '<figcaption>' + escape(caption) + '</figcaption>' : '') + '</figure>';
  }
  const slides = images.map((image, index) =>
    '<button type="button" class="slide" data-action="viewer" ' + idAttr(post.id) + ' data-index="' + index + '" aria-label="Изображение ' + (index + 1) + ' из ' + images.length + '">' +
    '<img src="' + escape(image.url) + '" alt="' + escape(alt + ', ' + (index + 1)) + '" loading="lazy" decoding="async"></button>').join('');
  const dots = images.map((_, index) => '<i' + (index ? '' : ' class="on"') + '></i>').join('');
  return '<figure class="photo"><div class="gallery" data-gallery data-count="' + images.length + '">' +
    '<div class="gallery-track" tabindex="0" role="group" aria-label="Галерея, ' + images.length + ' ' + plural(images.length, ['изображение', 'изображения', 'изображений']) + '">' + slides + '</div>' +
    '<span class="gallery-count" aria-hidden="true">1 / ' + images.length + '</span>' +
    '<button type="button" class="gallery-step prev" data-gallery-step="-1" aria-label="Предыдущее">' + icon('left', 18) + '</button>' +
    '<button type="button" class="gallery-step next" data-gallery-step="1" aria-label="Следующее">' + icon('right', 18) + '</button>' +
    '<div class="gallery-dots" aria-hidden="true">' + dots + '</div></div>' +
    (caption ? '<figcaption>' + escape(caption) + '</figcaption>' : '') + '</figure>';
}

function videoBlock(post, attachment) {
  const title = attachment.title || post.title || attachment.name || 'Видео';
  const resolution = attachment.meta?.width && attachment.meta?.height ? attachment.meta.width + '×' + attachment.meta.height : '';
  return '<div class="video-card">' + player('video', attachment.url, title, credit(post), { poster: attachment.preview || '' }) +
    '<div class="meta-chips">' + chip(duration(attachment.meta?.duration)) + chip(formatName(attachment)) + chip(resolution) + chip(bytes(attachment.size)) + '</div></div>';
}

function audioBlock(post, attachment) {
  const title = attachment.title || post.title || attachment.name || 'Запись';
  return player('audio', attachment.url, title, credit(post), { cover: attachment.preview || '' }) +
    '<div class="meta-chips">' + chip(duration(attachment.meta?.duration)) + chip(formatName(attachment)) + chip(bytes(attachment.size)) + '</div>';
}

function fileBlock(attachment) {
  return '<a class="file-card" href="' + escape(attachment.url) + '" download="' + escape(attachment.name) + '">' +
    '<span class="file-icon">' + icon('file', 22) + '</span><span class="file-meta"><strong>' + escape(attachment.name) + '</strong>' +
    '<small>' + escape([formatName(attachment), bytes(attachment.size)].filter(Boolean).join(' · ')) + '</small></span>' +
    '<span class="file-download" aria-label="Скачать">' + icon('download', 19) + '</span></a>';
}

function linkBlock(attachment) {
  const kind = attachment.meta?.mediaKind;
  const inline = attachment.meta?.service === 'filateron-share-v1' && ['audio', 'video'].includes(kind);
  const preview = inline ? '<'+kind+' class="filateron-player" controls preload="none"'+
    (kind === 'video' ? ' playsinline' : '')+' src="'+escape(attachment.url)+'"></'+kind+'>' : '';
  return preview + '<a class="link-card" href="' + escape(attachment.url) + '" target="_blank" rel="noopener noreferrer nofollow ugc">' +
    '<span class="link-domain">' + icon('globe', 14) +
    escape((attachment.meta?.service === 'filateron-share-v1' ? 'Filateron Share · ' : '') + (attachment.domain || '')) + '</span>' +
    '<strong>' + escape(attachment.title || attachment.url) + '</strong>' +
    (attachment.description ? '<span class="muted small">' + escape(attachment.description) + '</span>' : '') + '</a>';
}

// Содержимое записи: заголовок статьи, визуальные вложения над текстом,
// затем текст, затем музыка, файлы и ссылки.
export function content(post, { clamp = false } = {}) {
  const items = post.attachments || [];
  const images = items.filter(item => item.kind === 'image');
  const visual = (images.length ? imageBlock(post, images) : '') + items.filter(item => item.kind === 'video').map(item => videoBlock(post, item)).join('');
  const rest = items.filter(item => ['audio', 'file', 'link'].includes(item.kind)).map(item =>
    item.kind === 'audio' ? audioBlock(post, item) : item.kind === 'file' ? fileBlock(item) : linkBlock(item)).join('');
  const long = clamp && post.body && (post.body.length > 420 || post.body.split('\n').length > 7);
  return (post.kind === 'article' && post.title ? '<h3 class="post-title">' + escape(post.title) + '</h3>' : '') + visual +
    (post.body ? '<p class="post-copy preline' + (long ? ' clamped' : '') + '" ' + (long ? 'data-clamped' : '') + '>' + escape(post.body) + '</p>' +
      (long ? '<button type="button" class="more-text" data-action="expand">Показать полностью</button>' : '') : '') + rest + (post.tags?.length ? '<div class="meta-chips">'+post.tags.map(tag=>'<a class="meta-chip" href="'+link('search','#'+tag)+'">#'+escape(tag)+'</a>').join('')+'</div>' : '');
}

function embedded(original) {
  if (original?.deleted) return '<div class="embed embed-gone">' + icon('trash', 17) + '<span>Запись удалена автором.</span></div>';
  if (!original || original.unavailable) return '<div class="embed embed-gone">' + icon('lock', 17) + '<span>Запись недоступна.</span></div>';
  const person = original.profile;
  return '<div class="embed"><a class="embed-author" href="' + link(original.as_group ? 'group' : 'profile', person.id) + '">' + avatar(person, 'round') + '<strong>' + escape(person.name) + '</strong></a>' +
    '<a class="embed-time" href="' + link('post', original.id) + '"><time datetime="' + new Date(original.created).toISOString() + '">' + time(original.created) + '</time></a>' +
    content(original, { clamp: true }) + '</div>';
}

// ctx: { me, comments: Set<string> } — состояние раскрытых обсуждений.
export function postCard(post, ctx) {
  const data = idAttr(post.id), person = post.profile;
  const repost = post.kind === 'repost';
  const detail = (post.group ? '<a href="' + link('group', post.group.id) + '">' + escape(post.group.name) + '</a> · ' : '') +
    '<a class="post-permalink" href="' + link('post', post.id) + '" aria-label="Открыть обсуждение публикации"><time datetime="' + new Date(post.created).toISOString() + '">' + time(post.created) + '</time></a>' +
    (post.pinned ? ' · Закреплено' : '') + (post.edited ? ' · изменено' : '') + (post.visibility === 'public' ? '' : ' · ' + privacy[post.visibility]);
  const like = btn('like', post.likes, { symbol: 'heart', glyph: ctx.reactionGlyph, css: 'ghost ace-theme-action' + (post.liked ? ' liked' : ''), data: data + ' aria-pressed="' + post.liked + '"', label: post.liked ? 'Убрать реакцию' : 'Поставить реакцию' });
  const comments = btn('comments', post.comments, { symbol: 'comment', css: 'ghost', data: data + ' aria-expanded="' + ctx.comments.has(post.id) + '"', label: 'Комментарии' });
  const shares = btn('repost', post.reposts || '', { symbol: 'repost', css: 'ghost' + (post.reposted ? ' reposted' : ''), data: data + ' aria-haspopup="dialog" aria-pressed="' + Boolean(post.reposted) + '"', label: post.reposted ? 'Вы поделились. Действия с репостом' : 'Поделиться' });
  const save = btn('save', '', { symbol: 'bookmark', css: 'ghost' + (post.bookmarked ? ' bookmarked' : ''), data: data + ' aria-haspopup="dialog" aria-pressed="' + post.bookmarked + '"', label: post.bookmarked ? 'Сохранено. Выбрать доски' : 'Сохранить' });
  const share = btn('share', '', { symbol: 'link', css: 'ghost', data, label: 'Ссылка на публикацию' });
  const menu = post.canEdit || post.canDelete || post.canPin ? btn('post-menu', '', { symbol: 'more', css: 'icon-button', data, label: 'Действия с записью' }) : '';
  const lead = repost ? '<div class="repost-line">' + icon('repost', 14) + (post.quote ? 'Цитирует' : 'Поделился(-ась)') + '</div>' : '';
  const body = repost
    ? (post.body ? '<p class="post-copy preline">' + escape(post.body) + '</p>' : '') + embedded(post.original)
    : content(post, { clamp: true });
  return '<article class="post' + (repost ? ' is-repost' : '') + '" id="post-' + escape(post.id) + '"><div class="post-inner">' + lead +
    '<div class="post-top">' + avatar(person, 'round') + '<div class="identity"><a href="' + link(post.as_group ? 'group' : 'profile', person.id) + '">' + escape(person.name) + '</a><div class="post-info">' + detail + '</div></div>' + menu + '</div>' +
    body + '<div class="post-actions">' + like + comments + shares + save + share + '</div></div>' +
    '<div class="comments" id="comments-' + escape(post.id) + '" hidden></div></article>';
}

// Индикатор галереи: счётчик и точки следуют за прокруткой (событие scroll не всплывает — слушаем в фазе захвата).
let galleriesReady = false;
export function initGalleries() {
  if (galleriesReady) return;
  galleriesReady = true;
  let frame = 0;
  document.addEventListener('scroll', event => {
    const track = event.target;
    if (!(track instanceof Element) || !track.classList.contains('gallery-track') || frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      const box = track.closest('[data-gallery]');
      const index = Math.round(track.scrollLeft / Math.max(1, track.clientWidth));
      box.querySelector('.gallery-count').textContent = (index + 1) + ' / ' + box.dataset.count;
      box.querySelectorAll('.gallery-dots i').forEach((dot, position) => dot.classList.toggle('on', position === index));
      box.classList.toggle('at-start', index === 0);
      box.classList.toggle('at-end', index === Number(box.dataset.count) - 1);
    });
  }, true);
  document.addEventListener('click', event => {
    const step = event.target.closest('[data-gallery-step]');
    if (!step) return;
    const track = step.closest('[data-gallery]').querySelector('.gallery-track');
    track.scrollBy({ left: Number(step.dataset.galleryStep) * track.clientWidth, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  });
}
