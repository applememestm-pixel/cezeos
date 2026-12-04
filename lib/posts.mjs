import { normalizeTag,tagsIn } from './tags.mjs';
// Записи CeZeOs: выдача (лента, стены, поиск), создание, правка, мягкое
// удаление, репосты и цитаты (ТЗ §4–5, CZ-PERF-001, CZ-PERF-003).
//
// Выдача фильтруется в SQL с LIMIT и курсором (created, id); связанные данные
// (авторы, сообщества, вложения, оригиналы репостов, отметки участника)
// загружаются пакетно — несколько запросов на страницу.
import { randomUUID } from 'node:crypto';
import { decodeCursor, encodeCursor, visibleSql } from './access.mjs';
import { maxAttachments } from './media.mjs';

export const pageDefault = 30;
export const pageMax = 60;
export const visibilities = ['public', 'members', 'friends', 'private'];
export const workTypes = new Set(['Оригинал', 'Чужая запись', 'Кавер', 'Ремикс', 'Сэмпл', 'Совместная работа']);

export function problem(status, message) {
  return Object.assign(new Error(message), { status });
}

export function text(value, limit) {
  if (typeof value !== 'string') return '';
  const result = value.trim();
  if (result.length > limit) throw problem(400, 'Текст превышает допустимую длину.');
  return result;
}

const marks = values => values.map(() => '?').join(',');
const byKey = (rows, key = 'id') => new Map(rows.map(row => [row[key], row]));
const legacyKinds = { photo: 'image', audio: 'audio', video: 'video' };
const number = (value, max) => Number.isFinite(value) && value >= 0 && value <= max ? Math.round(value * 100) / 100 : undefined;

function linkOf(value) {
  const raw = typeof value?.url === 'string' ? value.url.trim() : '';
  let url;
  try { url = new URL(raw); } catch { throw problem(400, 'Некорректная ссылка.'); }
  if (raw.length > 2048 || !['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw problem(400, 'Ссылка должна быть адресом http или https.');
  }
  return { url: url.href, domain: url.hostname.replace(/^www\./, ''), title: text(value.title, 120), description: text(value.description, 300) };
}

export function kindFor(attachments, article) {
  if (article) return 'article';
  const kinds = attachments.map(item => item.kind);
  if (!kinds.length) return 'text';
  if (kinds.every(kind => kind === 'image')) return kinds.length > 1 ? 'gallery' : 'photo';
  return kinds.length === 1 ? kinds[0] : 'mixed';
}

export function createPosts(db, { access, media, communityRole = () => false }) {
  const hasLinks = Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'aquamarine_links'").get());
  const { canRead } = access;

  // Публичная форма профиля.
  function profiles(ids) {
    if (!ids.length) return new Map();
    const rows = db.prepare(`SELECT p.*, ${hasLinks ? 'EXISTS (SELECT 1 FROM aquamarine_links a WHERE a.member = p.id)' : '0'} AS linked
      FROM profiles p WHERE p.id IN (${marks(ids)})`).all(...ids);
    return new Map(rows.map(({ linked, ...row }) => [row.id, { ...row, aquamarine: Boolean(linked) }]));
  }

  function attachmentsFor(rows) {
    const result = new Map(rows.map(row => [row.id, []]));
    const ids = rows.map(row => row.id);
    const found = db.prepare(`SELECT * FROM post_media WHERE post IN (${marks(ids)}) AND purpose = 'attachment' ORDER BY post, position`).all(...ids);
    for (const item of found) {
      const meta = JSON.parse(item.meta || '{}');
      const entry = { id: item.id, kind: item.kind, mime: item.mime, name: item.name, size: item.size, title: item.title, meta };
      if (item.kind === 'link') Object.assign(entry, { url: meta.url, domain: meta.domain, description: meta.description });
      else Object.assign(entry, { url: '/api/m/' + item.id, preview: item.preview ? '/api/m/' + item.preview : null });
      result.get(item.post).push(entry);
    }
    // Записи до 2.0: демо-файл из /assets или BLOB таблицы attachments.
    for (const row of rows) {
      if (result.get(row.id).length || (!row.media_path && !row.media_mime)) continue;
      result.get(row.id).push({
        id: row.id, kind: legacyKinds[row.kind] || 'file', mime: row.media_mime, name: row.title, size: 0, title: row.title, meta: {},
        url: row.media_path ?? '/api/media/' + row.id, preview: null, legacy: true
      });
    }
    return result;
  }

  // Оригиналы репостов: видимый -> карточка, удалённый -> {deleted}, иной -> {unavailable}.
  function originals(rows, member) {
    const ids = [...new Set(rows.map(row => row.repost_of).filter(Boolean))];
    if (!ids.length) return new Map();
    // Параметры только именованные: node:sqlite не смешивает их с позиционными.
    const named = Object.fromEntries(ids.map((id, index) => ['i' + index, id]));
    const visible = db.prepare(`SELECT p.rowid, p.* FROM posts p WHERE p.id IN (${ids.map((_, index) => ':i' + index).join(',')}) AND ${visibleSql('p')}`)
      .all({ ...named, viewer: member ?? null });
    const cards = byKey(hydrate(visible, member, false));
    const state = byKey(db.prepare(`SELECT id, deleted FROM posts WHERE id IN (${marks(ids)})`).all(...ids));
    return new Map(ids.map(id => [id, cards.get(id) ?? (state.get(id)?.deleted ? { id, deleted: true } : { id, unavailable: true })]));
  }

  function hydrate(rows, member, nested = true) {
    if (!rows.length) return [];
    const ids = rows.map(row => row.id);
    const authors = profiles([...new Set(rows.map(row => row.author))]);
    const groupIds = [...new Set(rows.map(row => row.group_id).filter(Boolean))];
    const groups = groupIds.length ? byKey(db.prepare(`SELECT * FROM groups WHERE id IN (${marks(groupIds)})`).all(...groupIds)) : new Map();
    const ranks = new Map(member && groupIds.length ? db.prepare(`SELECT group_id, role FROM memberships
      WHERE member = ? AND status = 'member' AND group_id IN (${marks(groupIds)})`).all(member,...groupIds)
      .map(row => [row.group_id,row.role]) : []);
    const liked = new Set(member ? db.prepare(`SELECT post FROM reactions WHERE member = ? AND post IN (${marks(ids)})`).all(member, ...ids).map(row => row.post) : []);
    const saved = new Set(member ? db.prepare(`SELECT post FROM bookmarks WHERE member = ? AND post IN (${marks(ids)})`).all(member, ...ids).map(row => row.post) : []);
    const roots = [...new Set(rows.map(row => row.repost_of ?? row.id))];
    const reposted = new Set(member ? db.prepare(`SELECT repost_of FROM posts WHERE author = ? AND quote = 0 AND deleted IS NULL
      AND repost_of IN (${marks(roots)})`).all(member, ...roots).map(row => row.repost_of) : []);
    const attachments = attachmentsFor(rows);
    const embedded = nested ? originals(rows, member) : new Map();
    return rows.map(({ media_path, media_mime, rowid, deleted, pinned_by, like_count, comment_count, repost_count, save_count, ...entry }) => {
      const first = attachments.get(entry.id)[0];
      const group = entry.group_id ? groups.get(entry.group_id) ?? null : null;
      const asGroup = Boolean(entry.as_group && group);
      const own = Boolean(member && entry.author === member);
      const role = group && (group.owner === member ? 'owner' : ranks.get(group.id));
      return {
        ...entry,
        media: first && ['image', 'audio', 'video'].includes(first.kind) ? first.url : null,
        attachments: attachments.get(entry.id),
        author: asGroup && !own ? null : entry.author,
        profile: asGroup ? { id: group.id, name: group.name, color: group.color } : authors.get(entry.author),
        group,
        canEdit: own,
        canDelete: own || ['moderator','admin','owner'].includes(role),
        canPin: group ? ['admin','owner'].includes(role) : own,
        likes: like_count, comments: comment_count, reposts: repost_count,
        saves: entry.author === member ? save_count : undefined,
        liked: liked.has(entry.id), bookmarked: saved.has(entry.id), reposted: reposted.has(entry.repost_of ?? entry.id),
        edited: entry.updated != null,
        tags: tagsIn(entry.title+' '+entry.body),
        original: entry.repost_of ? embedded.get(entry.repost_of) ?? null : undefined
      };
    });
  }

  // Текст поиска -> выражение FTS5: одна фраза, подстрока в любом поле.
  // Триграммам нужно не меньше трёх символов; более короткий запрос ищется
  // перебором через ru_lower (ограничен LIMIT и условиями ленты).
  function searchCondition(query, values) {
    if ([...query].length >= 3) {
      values.query = '"' + query.replaceAll('"', '""') + '"';
      return 'p.rowid IN (SELECT rowid FROM posts_search WHERE posts_search MATCH :query)';
    }
    values.needle = query.toLocaleLowerCase('ru');
    return '(instr(ru_lower(p.body), :needle) > 0 OR instr(ru_lower(p.title), :needle) > 0 OR instr(ru_lower(p.credit), :needle) > 0)';
  }

  // filters: mode, kind, scope (original|reposts), group, author, q, cursor, limit.
  // Закреплённая запись (стена автора или сообщества) выдаётся только на первой
  // странице и в курсорный поток не входит.
  function list(filters, member) {
    const values = { viewer: member ?? null };
    const where = [visibleSql('p')];
    const limit = Math.min(pageMax, Math.max(1, Number.parseInt(filters.limit, 10) || pageDefault));
    const cursor = decodeCursor(filters.cursor);
    if (cursor === undefined) return { error: 'Некорректный курсор.' };
    if (filters.kind === 'photo') where.push("p.kind IN ('photo', 'gallery')");
    else if (filters.kind) { where.push('p.kind = :kind'); values.kind = String(filters.kind); }
    for (const [column, key] of [['group_id', 'group'], ['author', 'author']]) {
      if (filters[key]) { where.push(`p.${column} = :${key}`); values[key] = String(filters[key]); }
    }
    if (filters.scope === 'original') where.push('p.repost_of IS NULL');
    if (filters.scope === 'reposts') where.push('p.repost_of IS NOT NULL');
    if (filters.mode === 'media') where.push("p.kind IN ('photo', 'gallery', 'audio', 'video', 'file', 'mixed') AND (p.media_mime IS NOT NULL OR EXISTS (SELECT 1 FROM post_media m WHERE m.post = p.id AND m.purpose = 'attachment' AND m.kind <> 'link'))");
    if (filters.mode === 'work') where.push("p.kind NOT IN ('text', 'repost')");
    if (filters.mode === 'groups') where.push('p.group_id IS NOT NULL');
    if (filters.mode === 'social') {
      if (!member) return { posts: [], next: null };
      where.push(`(p.author = :viewer OR p.author IN (SELECT target FROM follows WHERE member = :viewer)
        OR p.author IN (SELECT recipient FROM friendships WHERE requester = :viewer AND status = 'accepted')
        OR p.author IN (SELECT requester FROM friendships WHERE recipient = :viewer AND status = 'accepted'))`);
    }
    const query = (filters.q || '').trim();
    if (query) {
      if (query.length > 100) return { error: 'Слишком длинный запрос.' };
      if (/^#[\p{L}\p{M}\p{N}_]{1,48}$/u.test(query)) {
        values.tag = normalizeTag(query);
        where.push('EXISTS (SELECT 1 FROM hashtags h WHERE h.tag=:tag AND h.post=p.id)');
      }else where.push(searchCondition(query, values));
    }
    // На стене автора закрепление — его записи вне сообществ; на стене
    // сообщества — записи, закреплённые владельцем (CZ-GRP-001).
    const pinnedHere = filters.group ? 'p.pinned = 1 AND (p.pinned_by IS NOT NULL OR p.author = (SELECT owner FROM groups WHERE id = p.group_id))'
      : filters.author ? 'p.pinned = 1 AND p.group_id IS NULL' : null;
    const pinned = pinnedHere && !cursor
      ? db.prepare(`SELECT p.rowid, p.* FROM posts p WHERE ${where.join(' AND ')} AND ${pinnedHere}
          ORDER BY p.created DESC, p.id DESC LIMIT 1`).all(values)
      : [];
    const stream = [...where];
    if (pinnedHere) stream.push(`NOT (${pinnedHere})`);
    if (cursor) {
      stream.push('(p.created < :cursorCreated OR (p.created = :cursorCreated AND p.id < :cursorId))');
      values.cursorCreated = cursor.created;
      values.cursorId = cursor.id;
    }
    const rows = db.prepare(`SELECT p.rowid, p.* FROM posts p WHERE ${stream.join(' AND ')}
      ORDER BY p.created DESC, p.id DESC LIMIT ${limit + 1}`).all(values);
    const more = rows.length > limit;
    const page = rows.slice(0, limit);
    return { posts: hydrate([...pinned, ...page], member), next: more ? encodeCursor(page.at(-1)) : null };
  }

  const one = (id, member) => hydrate([db.prepare('SELECT rowid, * FROM posts WHERE id = ?').get(id)], member)[0];

  // ---- создание ----

  async function create(member, input) {
    const body = text(input.body, 4000);
    let title = text(input.title, 120);
    let credit = text(input.credit, 150);
    const group = input.group || null;
    if (group && (typeof group !== 'string' || access.membership(member, group) !== 'member')) {
      throw problem(403, 'Для публикации нужно вступить в сообщество.');
    }
    const asGroup = input.asGroup === true;
    if (asGroup && (!group || !communityRole(access.getGroup(group), member, 'editor'))) {
      throw problem(403, 'Для публикации от имени сообщества нужна роль редактора.');
    }
    const visibility = input.visibility || 'public';
    if (!visibilities.includes(visibility)) throw problem(400, 'Неизвестный режим видимости.');
    const article = input.article === true;
    const items = Array.isArray(input.attachments) ? [...input.attachments] : [];
    if (input.media) {
      // Формат до 2.0: одно вложение в base64. Проверяется так же, как загрузка.
      const { mime, data } = input.media;
      if (typeof mime !== 'string' || typeof data !== 'string') throw problem(400, 'Формат вложения не поддерживается.');
      const bytes = Buffer.from(data, 'base64');
      if (!bytes.length || bytes.length > 24 * 1024 * 1024) throw problem(413, 'Размер вложения должен быть до 24 МиБ.');
      items.unshift({ upload: (await media.receiveBuffer(member, bytes, mime, title || 'файл')).id });
    }
    if (items.length > maxAttachments) throw problem(400, `Во вложениях может быть не больше ${maxAttachments} элементов.`);

    const take = db.prepare("SELECT * FROM post_media WHERE id = ? AND owner = ? AND post IS NULL AND purpose = ?");
    const used = new Set();
    const attachments = items.map(item => {
      if (!item || typeof item !== 'object') throw problem(400, 'Некорректное вложение.');
      if (item.link) {
        const link = linkOf(item.link);
        return { kind: 'link', link };
      }
      if (typeof item.upload !== 'string' || used.has(item.upload)) throw problem(400, 'Файл вложения не найден.');
      used.add(item.upload);
      const row = take.get(item.upload, member, 'attachment');
      if (!row) throw problem(400, 'Файл вложения не найден или уже использован.');
      let preview = null;
      if (item.preview != null) {
        if (typeof item.preview !== 'string' || used.has(item.preview) || row.kind !== 'video' && row.kind !== 'audio') throw problem(400, 'Некорректная обложка.');
        used.add(item.preview);
        preview = take.get(item.preview, member, 'preview');
        if (!preview) throw problem(400, 'Обложка не найдена или уже использована.');
      }
      const meta = {};
      for (const [key, max] of [['duration', 86400], ['width', 20000], ['height', 20000]]) {
        const value = number(Number(item[key]), max);
        if (value !== undefined && item[key] != null) meta[key] = value;
      }
      return { kind: row.kind, row, preview, title: text(item.title, 120), meta };
    });
    const media_kinds = attachments.filter(item => item.row);
    if (!body && !attachments.length) throw problem(400, 'Введите текст или добавьте вложение.');
    if (article && !title) throw problem(400, 'Укажите название.');
    if (!article && !title) {
      const first = attachments.find(item => item.row && ['audio', 'video'].includes(item.kind));
      if (first) title = first.title || first.row.name.replace(/\.[^.]+$/, '').slice(0, 120);
    }
    if (!credit && media_kinds.some(item => ['image', 'audio', 'video'].includes(item.kind))) credit = 'Автор неизвестен';
    const workType = workTypes.has(input.workType) ? input.workType : 'Оригинал';
    const kind = kindFor(attachments, article);
    const id = randomUUID();
    const now = Date.now();
    transaction(db, () => {
      db.prepare(`INSERT INTO posts (id, author, group_id, body, kind, title, credit, work_type, visibility, created, as_group)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(id, member, group, body, kind, title, credit, workType, visibility, now, Number(asGroup));
      attachments.forEach((item, position) => {
        if (item.row) {
          const claimed = db.prepare('UPDATE post_media SET post = ?, position = ?, title = ?, meta = ?, preview = ? WHERE id = ? AND owner = ? AND post IS NULL')
            .run(id, position, item.title, JSON.stringify(item.meta), item.preview?.id ?? null, item.row.id, member).changes;
          if (!claimed) throw problem(409, 'Файл вложения уже использован.');
          if (item.preview) db.prepare('UPDATE post_media SET post = ?, position = ? WHERE id = ? AND owner = ? AND post IS NULL')
            .run(id, 1000 + position, item.preview.id, member);
        } else {
          db.prepare(`INSERT INTO post_media (id, owner, post, position, purpose, kind, mime, name, size, title, meta, created)
            VALUES (?, ?, ?, ?, 'attachment', 'link', NULL, '', 0, ?, ?, ?)`)
            .run(randomUUID(), member, id, position, item.link.title, JSON.stringify(item.link), now);
        }
      });
    });
    return { id };
  }

  // ---- правка ----

  function update(member, post, input) {
    const edits = {};
    if (input.body !== undefined) {
      const body = text(input.body, 4000);
      if (!body && !post.media_mime && !post.media_path && !db.prepare('SELECT 1 FROM post_media WHERE post = ?').get(post.id) && !post.repost_of) {
        throw problem(400, 'Введите текст записи.');
      }
      if (body !== post.body) { edits.body = body; edits.updated = Date.now(); }
    }
    if (typeof input.pinned === 'boolean') {
      // На стене сообщества закрепляет только владелец (CZ-GRP-001).
      if (post.group_id && !communityRole(access.getGroup(post.group_id), member, 'admin')) {
        throw problem(403, 'Закреплять записи сообщества может его администратор.');
      }
      edits.pinned = Number(input.pinned);
      edits.pinned_by = input.pinned ? member : null;
    }
    transaction(db, () => {
      // Закреплена одна запись на стену автора или сообщества.
      if (edits.pinned) db.prepare(`UPDATE posts SET pinned = 0, pinned_by = NULL WHERE pinned = 1 AND id <> ? AND ((? IS NULL AND group_id IS NULL AND author = ?) OR group_id = ?)`)
        .run(post.id, post.group_id, post.author, post.group_id);
      const columns = Object.keys(edits);
      if (columns.length) db.prepare(`UPDATE posts SET ${columns.map(column => column + ' = ?').join(', ')} WHERE id = ?`).run(...Object.values(edits), post.id);
    });
  }

  // ---- мягкое удаление ----
  // Строка остаётся: репосты показывают «запись удалена». Содержимое, файлы,
  // реакции, закладки, комментарии и элементы досок удаляются сразу, поэтому
  // старые ссылки на медиа перестают работать.
  async function remove(post) {
    const files = db.prepare('SELECT id FROM post_media WHERE post = ?').all(post.id).map(row => row.id);
    transaction(db, () => {
      db.prepare('DELETE FROM post_media WHERE post = ?').run(post.id);
      db.prepare('DELETE FROM attachments WHERE post = ?').run(post.id);
      for (const table of ['reactions', 'bookmarks', 'comments']) db.prepare(`DELETE FROM ${table} WHERE post = ?`).run(post.id);
      db.prepare('DELETE FROM board_items WHERE post = ?').run(post.id);
      db.prepare(`UPDATE posts SET deleted = ?, body = '', title = '', credit = '', media_mime = NULL, media_path = NULL, pinned = 0 WHERE id = ?`)
        .run(Date.now(), post.id);
    });
    await media.removeFiles(files);
  }

  // ---- репосты и цитаты ----
  // Репост — отдельная запись автора со ссылкой на корневой оригинал (не на
  // другой репост): цепочка распространения хранится в `via`. Оригинал не
  // копируется. Распространять можно только публичные записи вне закрытых
  // сообществ; видимость оригинала проверяется при каждом показе.
  function repost(member, targetId, input) {
    const target = db.prepare('SELECT rowid, * FROM posts WHERE id = ?').get(targetId);
    if (!canRead(target, member)) throw problem(404, 'Публикация недоступна.');
    const root = target.repost_of ? db.prepare('SELECT rowid, * FROM posts WHERE id = ?').get(target.repost_of) : target;
    if (!canRead(root, member)) throw problem(404, 'Оригинал недоступен.');
    const group = root.group_id && access.getGroup(root.group_id);
    if (root.visibility !== 'public' || group?.closed) throw problem(403, 'Эту запись нельзя распространять.');
    const commentary = text(input.quote, 1000);
    const visibility = input.visibility || 'public';
    if (!visibilities.includes(visibility)) throw problem(400, 'Неизвестный режим видимости.');
    if (!commentary) {
      const existing = db.prepare('SELECT id FROM posts WHERE author = ? AND repost_of = ? AND quote = 0 AND deleted IS NULL').get(member, root.id);
      if (existing) return { id: existing.id, created: false };
    }
    const id = randomUUID();
    transaction(db, () => {
      db.prepare(`INSERT INTO posts (id, author, body, kind, visibility, created, repost_of, via, quote)
        VALUES (?, ?, ?, 'repost', ?, ?, ?, ?, ?)`).run(id, member, commentary, visibility, Date.now(), root.id, target.id === root.id ? null : target.id, commentary ? 1 : 0);
    });
    return { id, created: true };
  }

  async function unrepost(member, targetId) {
    const target = db.prepare('SELECT * FROM posts WHERE id = ?').get(targetId);
    const rootId = target?.repost_of ?? target?.id;
    const mine = rootId && db.prepare('SELECT * FROM posts WHERE author = ? AND repost_of = ? AND quote = 0 AND deleted IS NULL').get(member, rootId);
    if (!mine) throw problem(404, 'Репост не найден.');
    await remove(mine);
    return { reposted: false };
  }

  return { list, hydrate, one, profiles, create, update, remove, repost, unrepost };
}

export function transaction(db, action) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = action();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
