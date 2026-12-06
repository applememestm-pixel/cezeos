// Загрузка и выдача медиа (CZ-SEC-003 части 3–4, CZ-MEDIA-001).
//
// - Тело загрузки идёт потоком в файл data/media/xx/<id>; в памяти держатся
//   только первые 64 байта для проверки сигнатуры. Размер ограничен заранее
//   по Content-Length и повторно по ходу записи.
// - Тип определяется по содержимому. Заявленный клиентом Content-Type должен
//   совпадать по семейству (image/audio/video), иначе 415.
// - Выдача: Range и HEAD, ETag по идентификатору (содержимое неизменно),
//   `Cache-Control: private, no-cache` — доступ проверяется при каждом запросе,
//   поэтому удалённая запись перестаёт отдавать файл по старой ссылке.
// - Файлы из категории «файл» отдаются только как вложение, как octet-stream.
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

const MiB = 1024 * 1024;
export const limits = {
  image: 12 * MiB, audio: 32 * MiB, video: 64 * MiB, file: 32 * MiB,
  avatar: 8 * MiB, cover: 8 * MiB, preview: 4 * MiB
};
export const maxAttachments = 10;
const stagedQuota = 256 * MiB;
const maxParallel = 4;
let running = 0;

const ascii = (buffer, start, text) => buffer.length >= start + text.length && buffer.toString('latin1', start, start + text.length) === text;

// Определение по сигнатуре. declared — заявленный клиентом тип (может быть пустым).
export function sniff(buffer, declared = '') {
  const family = declared.split('/')[0];
  const b = buffer;
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { kind: 'image', mime: 'image/jpeg' };
  if (ascii(b, 0, '\x89PNG\r\n\x1a\n')) return { kind: 'image', mime: 'image/png' };
  if (ascii(b, 0, 'GIF87a') || ascii(b, 0, 'GIF89a')) return { kind: 'image', mime: 'image/gif' };
  if (ascii(b, 0, 'RIFF') && ascii(b, 8, 'WEBP')) return { kind: 'image', mime: 'image/webp' };
  if (ascii(b, 0, 'RIFF') && ascii(b, 8, 'WAVE')) return { kind: 'audio', mime: 'audio/wav' };
  if (ascii(b, 0, 'OggS')) return { kind: 'audio', mime: 'audio/ogg' };
  if (ascii(b, 0, 'fLaC')) return { kind: 'audio', mime: 'audio/flac' };
  if (ascii(b, 0, 'ID3') || (b.length >= 2 && b[0] === 0xff && (b[1] & 0xe0) === 0xe0)) return { kind: 'audio', mime: 'audio/mpeg' };
  if (ascii(b, 4, 'ftyp')) return family === 'audio' ? { kind: 'audio', mime: 'audio/mp4' } : { kind: 'video', mime: 'video/mp4' };
  if (b.length >= 4 && b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) {
    return family === 'audio' ? { kind: 'audio', mime: 'audio/webm' } : { kind: 'video', mime: 'video/webm' };
  }
  if (ascii(b, 0, '%PDF-')) return { kind: 'file', mime: 'application/pdf' };
  if (ascii(b, 0, 'PK\x03\x04')) return { kind: 'file', mime: 'application/zip' };
  if (ascii(b, 0, '7z\xbc\xaf\x27\x1c')) return { kind: 'file', mime: 'application/x-7z-compressed' };
  if (ascii(b, 0, 'Rar!\x1a\x07')) return { kind: 'file', mime: 'application/vnd.rar' };
  if (b.length >= 2 && b[0] === 0x1f && b[1] === 0x8b) return { kind: 'file', mime: 'application/gzip' };
  return null;
}

// Простой текст (txt, md, csv, json): валидный UTF-8 без NUL-байтов.
function textual(buffer) {
  if (!buffer.length || buffer.includes(0)) return false;
  try { new TextDecoder('utf-8', { fatal: true }).decode(buffer); return true; } catch { return false; }
}

export function detect(buffer, declared, name) {
  const found = sniff(buffer, declared);
  if (found) return found;
  if (/\.(txt|md|csv|json)$/i.test(name) && textual(buffer)) return { kind: 'file', mime: 'text/plain' };
  return null;
}

export function safeName(value) {
  const name = String(value ?? '').normalize('NFC').replace(/[\\/\u0000-\u001f"<>|:*?]+/g, '_').replace(/^\.+/, '').trim().slice(0, 120);
  return name || 'файл';
}

// Закрыть поток записи и удалить файл. На Windows файл с открытым
// дескриптором не удаляется, поэтому сначала дожидаемся close.
async function discard(out, file) {
  if (out && !out.closed) await new Promise(done => { out.once('close', done); out.destroy(); });
  for (let attempt = 0; attempt < 5; attempt++) {
    try { await rm(file, { force: true }); return; } catch { await new Promise(done => setTimeout(done, 25 * (attempt + 1))); }
  }
}

function problem(status, message) {
  return Object.assign(new Error(message), { status });
}

export function createMedia(db, dataDir) {
  const root = join(dataDir, 'media');
  const pathFor = id => join(root, id.slice(0, 2), id);

  async function removeFiles(ids) {
    await Promise.all(ids.map(id => discard(null, pathFor(id))));
  }

  // Потоковая загрузка. purpose: attachment | avatar | cover | preview.
  async function receive(req, member, query) {
    const purpose = ['attachment', 'avatar', 'cover', 'preview'].includes(query.purpose) ? query.purpose : null;
    if (!purpose) throw problem(400, 'Неизвестное назначение файла.');
    const declared = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
    const name = safeName(query.name);
    const length = Number(req.headers['content-length']);
    if (!Number.isSafeInteger(length) || length <= 0) throw problem(411, 'Укажите размер файла.');
    const ceiling = purpose === 'attachment' ? Math.max(limits.image, limits.audio, limits.video, limits.file) : limits[purpose];
    if (length > ceiling) { req.resume(); throw problem(413, 'Файл слишком большой.'); }
    const staged = db.prepare('SELECT coalesce(sum(size), 0) AS n FROM post_media WHERE owner = ? AND post IS NULL').get(member).n;
    if (staged + length > stagedQuota) { req.resume(); throw problem(429, 'Слишком много неопубликованных файлов. Опубликуйте запись или повторите позже.'); }
    if (running >= maxParallel) { req.resume(); throw problem(503, 'Сервер занят загрузками. Повторите через несколько секунд.'); }
    running++;
    const id = randomUUID();
    const file = pathFor(id);
    const textName = /\.(txt|md|csv|json)$/i.test(name);
    let size = 0, head = Buffer.alloc(0), checked = false, found = null, out = null;
    try {
      await mkdir(join(root, id.slice(0, 2)), { recursive: true });
      out = createWriteStream(file, { flags: 'wx', mode: 0o600 });
      const failed = new Promise((_, reject) => out.once('error', reject));
      failed.catch(() => {});
      for await (const chunk of req) {
        size += chunk.length;
        if (size > length) throw problem(400, 'Размер файла не совпадает с Content-Length.');
        if (head.length < 64) head = Buffer.concat([head, chunk.subarray(0, 64 - head.length)]);
        if (!checked && (head.length >= 64 || size >= length)) {
          // Ранний отказ: не пишем на диск файл, который заведомо не подойдёт.
          checked = true;
          const early = sniff(head, declared);
          if (early) checkFamily(early, declared, purpose, length);
          else if (!textName || purpose !== 'attachment') throw problem(415, 'Этот формат файла не поддерживается.');
        }
        if (!out.write(chunk)) await Promise.race([new Promise(done => out.once('drain', done)), failed]);
      }
      if (size !== length) throw problem(400, 'Файл получен не полностью.');
      await Promise.race([new Promise((done, bad) => out.end(error => error ? bad(error) : done())), failed]);
      found = detect(await readHead(file, 65536), declared, name);
      if (!found) throw problem(415, 'Этот формат файла не поддерживается.');
      checkFamily(found, declared, purpose, size);
    } catch (error) {
      await discard(out, file);
      throw error;
    } finally {
      running--;
    }
    db.prepare(`INSERT INTO post_media (id, owner, purpose, kind, mime, name, size, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(id, member, purpose, found.kind, found.mime, name, size, Date.now());
    return { id, kind: found.kind, mime: found.mime, name, size, purpose };
  }

  function checkFamily(found, declared, purpose, size) {
    const family = declared.split('/')[0];
    if (['image', 'audio', 'video'].includes(family) && family !== found.kind) {
      throw problem(415, 'Содержимое файла не совпадает с заявленным типом.');
    }
    if (['avatar', 'cover', 'preview'].includes(purpose)) {
      if (found.kind !== 'image') throw problem(415, 'Нужно изображение.');
    } else if (size > limits[found.kind]) {
      throw problem(413, 'Файл слишком большой для этого типа.');
    }
  }

  async function readHead(file, bytes) {
    const chunks = [];
    let total = 0;
    for await (const chunk of createReadStream(file, { start: 0, end: bytes - 1 })) { chunks.push(chunk); total += chunk.length; }
    return Buffer.concat(chunks, total);
  }

  // Запись из base64 (старый формат клиента): тот же путь проверки и хранения.
  async function receiveBuffer(member, bytes, declared, name, purpose = 'attachment') {
    const found = detect(bytes.subarray(0, 64), declared, name);
    if (!found) throw problem(415, 'Этот формат файла не поддерживается.');
    checkFamily(found, declared, purpose, bytes.length);
    const id = randomUUID();
    await mkdir(join(root, id.slice(0, 2)), { recursive: true });
    await writeFile(pathFor(id), bytes, { mode: 0o600 });
    db.prepare(`INSERT INTO post_media (id, owner, purpose, kind, mime, name, size, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(id, member, purpose, found.kind, found.mime, safeName(name), bytes.length, Date.now());
    return { id, kind: found.kind, mime: found.mime };
  }

  // Выдача файла с Range. Доступ уже проверен вызывающим.
  async function send(req, res, row) {
    const file = pathFor(row.id);
    const info = await stat(file).catch(() => null);
    if (!info?.isFile()) throw problem(404, 'Файл недоступен.');
    const size = info.size;
    const asFile = row.kind === 'file';
    const etag = '"' + row.id + '"';
    res.setHeader('Cache-Control', 'private, no-cache');
    res.setHeader('ETag', etag);
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Type', asFile ? 'application/octet-stream' : row.mime);
    if (asFile) {
      res.setHeader('Content-Disposition', "attachment; filename*=UTF-8''" + encodeURIComponent(row.name));
      res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'");
    }
    if (req.headers['if-none-match'] === etag) { res.writeHead(304); return res.end(); }
    let start = 0, end = size - 1, status = 200;
    const range = req.headers.range;
    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range);
      const first = match && (match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2])));
      const last = match && (match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1);
      if (!match || (!match[1] && !match[2]) || first >= size || first > last) {
        res.writeHead(416, { 'Content-Range': `bytes */${size}` });
        return res.end();
      }
      start = first; end = last; status = 206;
      res.setHeader('Content-Range', `bytes ${start}-${end}/${size}`);
    }
    res.writeHead(status, { 'Content-Length': end - start + 1 });
    if (req.method === 'HEAD') return res.end();
    createReadStream(file, { start, end }).on('error', () => res.destroy()).pipe(res);
  }

  // Неиспользованные загрузки старше часа: файл и строка. Аватары, обложки и
  // предпросмотры, на которые кто-то ссылается, остаются.
  async function sweep(maxAge = 3600_000) {
    const rows = db.prepare(`SELECT id FROM post_media WHERE post IS NULL AND created < ?
      AND id NOT IN (SELECT avatar FROM profiles WHERE avatar IS NOT NULL)
      AND id NOT IN (SELECT cover FROM profiles WHERE cover IS NOT NULL)
      AND id NOT IN (SELECT preview FROM post_media WHERE preview IS NOT NULL)`).all(Date.now() - maxAge);
    if (!rows.length) return 0;
    db.exec('BEGIN IMMEDIATE');
    try {
      const drop = db.prepare('DELETE FROM post_media WHERE id = ? AND post IS NULL');
      for (const { id } of rows) drop.run(id);
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
    await removeFiles(rows.map(row => row.id));
    return rows.length;
  }

  return { receive, receiveBuffer, send, sweep, removeFiles, pathFor };
}
