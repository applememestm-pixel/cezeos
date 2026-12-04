// Редактор новой записи: текст, до 10 вложений (фото, видео, музыка, файлы,
// ссылки), загрузка с прогрессом, обложка видео из кадров (кадры достаёт
// браузер автора, сервер видео не декодирует), видимость.
import { icon } from './icons.js';
import { choice } from './controls.js';
import { escape, bytes, duration } from './ui.js';

const MiB = 1024 * 1024;
const limits = { image: 12 * MiB, audio: 32 * MiB, video: 64 * MiB, file: 32 * MiB };
const maxItems = 10;
const accept = {
  image: 'image/jpeg,image/png,image/webp,image/gif',
  video: 'video/mp4,video/webm',
  audio: 'audio/mpeg,audio/ogg,audio/wav,audio/x-wav,audio/flac,audio/mp4,audio/x-m4a,audio/webm',
  file: '.pdf,.zip,.7z,.rar,.gz,.txt,.md,.csv,.json'
};
const privacy = { public: 'Публичная', members: 'Участники', friends: 'Друзья', private: 'Только я' };
const workTypes = ['Оригинал', 'Чужая запись', 'Кавер', 'Ремикс', 'Сэмпл', 'Совместная работа'];

const kindOf = file => file.type.startsWith('image/') ? 'image' : file.type.startsWith('video/') ? 'video' : file.type.startsWith('audio/') ? 'audio' : 'file';

// ---- кадры видео ----
// Три кадра (10 %, 35 %, 60 %) через seek: декодируются только ближайшие
// ключевые кадры, не всё видео. Чёрные и пустые кадры помечаются.
const once = (target, name, ms) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => { cleanup(); reject(new Error('timeout')); }, ms);
  const done = () => { cleanup(); resolve(); };
  const fail = () => { cleanup(); reject(new Error('media')); };
  const cleanup = () => { clearTimeout(timer); target.removeEventListener(name, done); target.removeEventListener('error', fail); };
  target.addEventListener(name, done); target.addEventListener('error', fail);
});

export async function videoFrames(file) {
  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.muted = true; video.playsInline = true; video.preload = 'metadata'; video.src = url;
  try {
    await once(video, 'loadedmetadata', 8000);
    if (!Number.isFinite(video.duration)) {
      // Запись MediaRecorder без длительности: браузер узнаёт её, если перемотать в конец.
      video.currentTime = 1e9;
      await once(video, 'durationchange', 4000).catch(() => {});
      video.currentTime = 0;
    }
    const total = Number.isFinite(video.duration) ? video.duration : 0;
    const width = video.videoWidth, height = video.videoHeight;
    const scale = Math.min(1, 640 / Math.max(width, 1));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width * scale)); canvas.height = Math.max(1, Math.round(height * scale));
    const context = canvas.getContext('2d', { willReadFrequently: true });
    const frames = [];
    for (const share of total ? [0.1, 0.35, 0.6] : [0]) {
      try {
        video.currentTime = total ? Math.min(total * share, Math.max(0, total - 0.1)) : 0;
        await once(video, 'seeked', 5000);
        context.drawImage(video, 0, 0, canvas.width, canvas.height);
        const sample = context.getImageData(0, 0, canvas.width, canvas.height).data;
        let sum = 0, sumSquares = 0, count = 0;
        for (let i = 0; i < sample.length; i += 4 * 97) {
          const luma = 0.2126 * sample[i] + 0.7152 * sample[i + 1] + 0.0722 * sample[i + 2];
          sum += luma; sumSquares += luma * luma; count++;
        }
        const mean = sum / count, variance = sumSquares / count - mean * mean;
        const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.82));
        if (blob) frames.push({ blob, url: URL.createObjectURL(blob), dark: mean < 14 || variance < 12, score: variance + Math.min(mean, 128) });
      } catch { /* кадр не получился — остальные могут */ }
    }
    return { frames, duration: total, width, height };
  } finally {
    URL.revokeObjectURL(url);
    video.removeAttribute('src'); video.load();
  }
}

async function audioDuration(file) {
  const url = URL.createObjectURL(file);
  const audio = new Audio();
  audio.preload = 'metadata'; audio.src = url;
  try { await once(audio, 'loadedmetadata', 5000); return Number.isFinite(audio.duration) ? audio.duration : 0; }
  catch { return 0; } finally { URL.revokeObjectURL(url); }
}

function put(file, purpose, onProgress) {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open('PUT', '/api/uploads?purpose=' + purpose + '&name=' + encodeURIComponent(file.name || 'файл'));
    if (file.type) request.setRequestHeader('Content-Type', file.type);
    request.upload.onprogress = event => event.lengthComputable && onProgress?.(event.loaded / event.total);
    request.onerror = () => reject(new Error('Нет связи с сервером.'));
    request.onload = () => {
      let data = {};
      try { data = JSON.parse(request.responseText); } catch { /* пустой ответ */ }
      request.status === 201 ? resolve(data) : reject(new Error(data.error || 'Не удалось загрузить файл.'));
    };
    request.send(file);
  });
}

export const uploadFile = (file, purpose) => put(file, purpose);
export const discardUpload = id => remove(id);
const remove = id => fetch('/api/uploads/' + encodeURIComponent(id), { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: '{}' }).catch(() => {});

// ctx: { open(title, html), close(), tell(text), api(path, method, body), onPublished(result, group) }
export function openComposer(ctx, { kind = '', group = '', asGroup = false } = {}) {
  const items = [];
  let counter = 0;
  const article = kind === 'article';
  const form = document.createElement('form');
  form.id = 'composer-form';
  form.className = 'field-grid composer-form';
  form.noValidate = true;
  form.innerHTML =
    '<label class="field">' + (article ? 'Текст статьи' : 'Текст записи') +
    '<textarea name="body" maxlength="4000" placeholder="' + (article ? 'Напишите статью' : 'Что нового?') + '"' + (article ? ' required' : '') + '></textarea></label>' +
    (article ? '' : '<div class="attach-bar" role="group" aria-label="Добавить вложение">' +
      [['image', 'photo', 'Фото'], ['video', 'video', 'Видео'], ['audio', 'music', 'Музыка'], ['file', 'file', 'Файл']].map(([type, symbol, label]) =>
        '<button type="button" class="ghost" data-add="' + type + '">' + icon(symbol, 17) + label + '</button>' +
        '<input type="file" hidden multiple data-input="' + type + '" accept="' + accept[type] + '">').join('') +
      '<button type="button" class="ghost" data-add="link">' + icon('link', 17) + 'Ссылка</button>' +
      (ctx.filateronShare?'<button type="button" class="ghost" data-add="filateron">' + icon('link', 17) + 'Файл с моего ПК</button>':'')+'</div>' +
      '<p class="drop-hint muted small">Можно перетащить файлы сюда. До ' + maxItems + ' вложений.</p>' +
      '<ul class="attach-list" aria-live="polite"></ul>') +
    '<div class="field title-field" hidden>Название<input name="title" maxlength="120"></div>' +
    '<div class="field-grid credit-fields" hidden><label class="field">Автор или исполнитель<input name="credit" maxlength="150" placeholder="Автор неизвестен"></label>' +
    '<div class="field">Тип произведения' + choice('workType', 'Тип произведения', workTypes.map(item => [item, item])) + '</div></div>' +
    '<div class="field">Видимость' + choice('visibility', 'Видимость', Object.entries(privacy)) + '</div>' +
    '<div class="dialog-actions"><span class="compose-note muted small" role="status"></span><button type="submit" class="btn primary">Опубликовать</button></div>';
  ctx.open(asGroup ? 'Запись от имени сообщества' : article ? 'Новая статья' : 'Новая запись', '');
  document.querySelector('#dialog-body').replaceChildren(form);
  const list = form.querySelector('.attach-list');
  const note = form.querySelector('.compose-note');
  const submit = form.querySelector('[type="submit"]');
  const dialog = document.querySelector('#dialog');
  let alive = true;
  const stop = () => {
    alive = false;
    for (const item of items) { item.thumb && item.thumb.startsWith('blob:') && URL.revokeObjectURL(item.thumb); item.frames?.forEach(frame => URL.revokeObjectURL(frame.url)); }
    // Загрузки, которые не вошли в запись, не копятся на сервере.
    if (!form.dataset.sent) for (const item of items) item.uploadId && remove(item.uploadId);
  };
  dialog.addEventListener('close', stop, { once: true });
  if (kind === 'audio' || kind === 'video' || kind === 'image') queueMicrotask(() => form.querySelector('[data-input="' + kind + '"]')?.click());

  const busy = () => items.some(item => item.status === 'uploading');
  function refresh() {
    const media = items.filter(item => item.kind && item.kind !== 'link');
    form.querySelector('.title-field').hidden = !(article || media.some(item => ['audio', 'video'].includes(item.kind)));
    form.querySelector('.title-field input').required = article;
    form.querySelector('.credit-fields').hidden = !media.some(item => ['image', 'audio', 'video'].includes(item.kind));
    const failed = items.filter(item => item.status === 'error').length;
    note.textContent = busy() ? 'Идёт загрузка…' : failed ? 'Уберите файлы с ошибкой или повторите загрузку.' : '';
    submit.disabled = busy();
    if (list) list.innerHTML = items.map(render).join('');
  }

  function render(item) {
    if (item.kind === 'filateron') {
      return '<li class="attach" data-item="' + item.key + '"><div class="attach-body link-edit">' +
        '<p class="muted small">Опубликуйте файл в Filateron Host и вставьте подтверждение из команды attest. Файл останется на вашем компьютере.</p>'+
        '<label>Подтверждение из Filateron Host<textarea data-field="proof" maxlength="4096">' + escape(item.link.proof) + '</textarea></label>' +
        '<label>Название ресурса<input data-field="title" maxlength="120" value="' + escape(item.link.title) + '"></label>' +
        '<label>Описание<input data-field="description" maxlength="300" value="' + escape(item.link.description) + '"></label></div>' +
        '<button type="button" class="icon-button" data-remove="' + item.key + '" aria-label="Убрать ресурс">' + icon('x', 18) + '</button></li>';
    }
    const thumb = item.kind === 'image' && item.thumb ? '<img src="' + item.thumb + '" alt="">'
      : item.kind === 'video' && item.thumb ? '<img src="' + item.thumb + '" alt="">'
      : '<span class="attach-glyph">' + icon(item.kind === 'audio' ? 'music' : item.kind === 'link' ? 'link' : item.kind === 'video' ? 'video' : 'file', 22) + '</span>';
    if (item.kind === 'link') {
      return '<li class="attach" data-item="' + item.key + '"><div class="attach-body link-edit">' +
        '<input data-field="url" placeholder="https://…" value="' + escape(item.link.url) + '" aria-label="Адрес ссылки" inputmode="url">' +
        '<input data-field="title" placeholder="Заголовок (необязательно)" maxlength="120" value="' + escape(item.link.title) + '" aria-label="Заголовок ссылки">' +
        '<input data-field="description" placeholder="Описание (необязательно)" maxlength="300" value="' + escape(item.link.description) + '" aria-label="Описание ссылки"></div>' +
        '<button type="button" class="icon-button" data-remove="' + item.key + '" aria-label="Убрать ссылку">' + icon('x', 18) + '</button></li>';
    }
    const state = item.status === 'error' ? '<span class="attach-error">' + escape(item.error) + ' <button type="button" class="linklike" data-retry="' + item.key + '">Повторить</button></span>'
      : item.status === 'uploading' ? '<progress max="1" value="' + (item.progress || 0) + '" aria-label="Загрузка"></progress>'
      : '<span class="muted small">' + escape([item.duration ? duration(item.duration) : '', bytes(item.file.size)].filter(Boolean).join(' · ')) + '</span>';
    const naming = ['audio', 'video'].includes(item.kind) && item.status !== 'error'
      ? '<input data-field="item-title" placeholder="Название файла (необязательно)" maxlength="120" value="' + escape(item.title) + '" aria-label="Название вложения">' : '';
    return '<li class="attach" data-item="' + item.key + '"><div class="attach-thumb">' + thumb + '</div><div class="attach-body"><strong>' + escape(item.file.name) + '</strong>' + naming + state + coverPicker(item) + '</div>' +
      '<button type="button" class="icon-button" data-remove="' + item.key + '" aria-label="Убрать ' + escape(item.file.name) + '">' + icon('x', 18) + '</button></li>';
  }

  function coverPicker(item) {
    if (!['video', 'audio'].includes(item.kind) || item.status === 'error') return '';
    const frames = (item.frames || []).map((frame, index) =>
      '<button type="button" class="frame' + (item.cover === index ? ' picked' : '') + (frame.dark ? ' dim' : '') + '" data-frame="' + item.key + ':' + index + '" aria-pressed="' + (item.cover === index) + '" aria-label="Кадр ' + (index + 1) + (frame.dark ? ', тёмный' : '') + '"><img src="' + frame.url + '" alt=""></button>').join('');
    const custom = item.custom ? '<button type="button" class="frame' + (item.cover === 'custom' ? ' picked' : '') + '" data-frame="' + item.key + ':custom" aria-pressed="' + (item.cover === 'custom') + '" aria-label="Своя обложка"><img src="' + item.custom.url + '" alt=""></button>' : '';
    return '<div class="cover-picker"><span class="muted small">Обложка</span><div class="frames">' + frames + custom +
      '<button type="button" class="frame add" data-cover-file="' + item.key + '" aria-label="Загрузить свою обложку">' + icon('plus', 18) + '</button>' +
      '<button type="button" class="frame none' + (item.cover === 'none' ? ' picked' : '') + '" data-frame="' + item.key + ':none" aria-pressed="' + (item.cover === 'none') + '" aria-label="Без обложки">' + icon('ban', 18) + '</button></div>' +
      (item.kind === 'video' && item.framesState === 'working' ? '<span class="muted small">Достаём кадры…</span>' : '') + '</div>';
  }

  const find = key => items.find(item => String(item.key) === String(key));

  async function upload(item) {
    item.status = 'uploading'; item.progress = 0; item.error = '';
    refresh();
    try {
      const result = await put(item.file, 'attachment', value => {
        item.progress = value;
        const bar = list?.querySelector('[data-item="' + item.key + '"] progress');
        if (bar) bar.value = value;
      });
      if (!alive) { remove(result.id); return; }
      item.uploadId = result.id; item.kind = result.kind; item.status = 'done';
    } catch (error) {
      item.status = 'error'; item.error = error.message;
    }
    if (alive) refresh();
  }

  async function add(files) {
    for (const file of files) {
      if (items.length >= maxItems) { ctx.tell('Не больше ' + maxItems + ' вложений.'); break; }
      const guess = kindOf(file);
      const item = { key: ++counter, file, kind: guess, status: 'queued', progress: 0, title: '', thumb: guess === 'image' ? URL.createObjectURL(file) : '', cover: 'none', frames: [] };
      if (file.size > limits[guess]) { item.status = 'error'; item.error = 'Файл больше ' + limits[guess] / MiB + ' МиБ.'; items.push(item); continue; }
      items.push(item);
      upload(item);
      if (guess === 'video') {
        item.framesState = 'working';
        videoFrames(file).then(result => {
          if (!alive) return result.frames.forEach(frame => URL.revokeObjectURL(frame.url));
          Object.assign(item, { frames: result.frames, duration: result.duration, width: result.width, height: result.height, framesState: 'done' });
          const best = result.frames.map((frame, index) => ({ frame, index })).filter(entry => !entry.frame.dark).sort((a, b) => b.frame.score - a.frame.score)[0];
          item.cover = best ? best.index : 'none';
          if (result.frames[0]) item.thumb = result.frames[best?.index ?? 0].url;
          refresh();
        }).catch(() => { item.framesState = 'done'; refresh(); });
      } else if (guess === 'audio') {
        audioDuration(file).then(value => { item.duration = value; if (alive) refresh(); });
      }
    }
    refresh();
  }

  form.addEventListener('click', event => {
    const addButton = event.target.closest('[data-add]');
    if (addButton) {
      if (addButton.dataset.add === 'link') {
        if (items.length >= maxItems) return ctx.tell('Не больше ' + maxItems + ' вложений.');
        items.push({ key: ++counter, kind: 'link', link: { url: '', title: '', description: '' } });
        refresh();
        list.querySelector('[data-item="' + counter + '"] input')?.focus();
      } else if (addButton.dataset.add === 'filateron' && items.length < maxItems) {
        items.push({ key: ++counter, kind: 'filateron', link: { proof: '', title: '', description: '' } });
        refresh();
        list.querySelector('[data-item="' + counter + '"] textarea')?.focus();
      } else form.querySelector('[data-input="' + addButton.dataset.add + '"]')?.click();
      return;
    }
    const removeButton = event.target.closest('[data-remove]');
    if (removeButton) {
      const index = items.findIndex(item => String(item.key) === removeButton.dataset.remove);
      const [gone] = items.splice(index, 1);
      gone.uploadId && remove(gone.uploadId);
      gone.thumb?.startsWith('blob:') && !gone.frames?.some(frame => frame.url === gone.thumb) && URL.revokeObjectURL(gone.thumb);
      gone.frames?.forEach(frame => URL.revokeObjectURL(frame.url));
      gone.custom && URL.revokeObjectURL(gone.custom.url);
      refresh();
      return;
    }
    const retry = event.target.closest('[data-retry]');
    if (retry) { const item = find(retry.dataset.retry); if (item.file.size <= limits[item.kind]) upload(item); return; }
    const frame = event.target.closest('[data-frame]');
    if (frame) {
      const [key, which] = frame.dataset.frame.split(':');
      const item = find(key);
      item.cover = which === 'none' || which === 'custom' ? which : Number(which);
      if (typeof item.cover === 'number') item.thumb = item.frames[item.cover].url;
      refresh();
      return;
    }
    const cover = event.target.closest('[data-cover-file]');
    if (cover) {
      const picker = document.createElement('input');
      picker.type = 'file'; picker.accept = accept.image;
      picker.addEventListener('change', () => {
        const file = picker.files[0], item = find(cover.dataset.coverFile);
        if (!file || !item) return;
        if (file.size > 4 * MiB) return ctx.tell('Обложка должна быть до 4 МиБ.');
        item.custom && URL.revokeObjectURL(item.custom.url);
        item.custom = { file, url: URL.createObjectURL(file) };
        item.cover = 'custom';
        refresh();
      });
      picker.click();
    }
  });
  form.addEventListener('input', event => {
    const field = event.target.dataset.field;
    const item = find(event.target.closest('[data-item]')?.dataset.item);
    if (!item || !field) return;
    if (field === 'item-title') item.title = event.target.value;
    else item.link[field] = event.target.value;
  });
  form.addEventListener('change', event => {
    const input = event.target.closest('[data-input]');
    if (input) { add([...input.files]); input.value = ''; }
  });
  for (const type of ['dragover', 'drop']) dialog.addEventListener(type, event => {
    if (article || !event.dataTransfer?.types.includes('Files')) return;
    event.preventDefault();
    if (type === 'drop') add([...event.dataTransfer.files]);
  });

  form.addEventListener('submit', async event => {
    event.preventDefault();
    event.stopPropagation();
    const fail = message => { const error = document.querySelector('#dialog-error'); error.textContent = message; error.hidden = false; };
    document.querySelector('#dialog-error').hidden = true;
    if (busy()) return fail('Дождитесь окончания загрузки.');
    if (items.some(item => item.status === 'error')) return fail('Уберите файлы с ошибкой или повторите загрузку.');
    submit.disabled = true;
    try {
      const values = Object.fromEntries(new FormData(form));
      const attachments = [];
      for (const item of items) {
        if (item.kind === 'link') { attachments.push({ link: item.link }); continue; }
        if (item.kind === 'filateron') { attachments.push({ filateron: item.link }); continue; }
        const entry = { upload: item.uploadId, title: item.title.trim() };
        if (item.duration) entry.duration = item.duration;
        if (item.width) { entry.width = item.width; entry.height = item.height; }
        const source = item.cover === 'custom' ? item.custom?.file
          : typeof item.cover === 'number' ? new File([item.frames[item.cover].blob], 'cover.jpg', { type: 'image/jpeg' }) : null;
        if (source) {
          note.textContent = 'Загружаем обложку…';
          entry.preview = (await put(source, 'preview')).id;
        }
        attachments.push(entry);
      }
      if (!values.body.trim() && !attachments.length) throw new Error('Введите текст или добавьте вложение.');
      const result = await ctx.api('posts', 'POST', {
        body: values.body, title: values.title, credit: values.credit, workType: values.workType, visibility: values.visibility,
        group, asGroup, article, attachments
      });
      form.dataset.sent = '1';
      dialog.close();
      ctx.tell('Запись опубликована.');
      ctx.onPublished(result, group);
    } catch (error) {
      fail(error.message);
      submit.disabled = false;
    }
  });
  refresh();
  form.querySelector('textarea').focus();
}
