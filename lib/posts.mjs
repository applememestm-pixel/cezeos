// Выдача записей: лента, стены, поиск (CZ-PERF-001, CZ-PERF-003).
//
// Фильтрация и видимость — в SQL с LIMIT и курсором (created, id).
// Связанные данные (авторы, сообщества, счётчики, отметки участника)
// загружаются пакетно: несколько запросов на страницу вместо 7–11 на запись.
import { decodeCursor, encodeCursor, visibleSql } from './access.mjs';

export const pageDefault = 30;
export const pageMax = 60;

function placeholders(values) {
  return values.map(() => '?').join(',');
}

function byKey(rows, key = 'id') {
  return new Map(rows.map(row => [row[key], row]));
}

export function createPosts(db) {
  const hasLinks = Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'aquamarine_links'").get());

  // Публичная форма профиля, как её возвращал profile() в server.mjs.
  function profiles(ids) {
    if (!ids.length) return new Map();
    const rows = db.prepare(`SELECT p.*, ${hasLinks ? 'EXISTS (SELECT 1 FROM aquamarine_links a WHERE a.member = p.id)' : '0'} AS linked
      FROM profiles p WHERE p.id IN (${placeholders(ids)})`).all(...ids);
    return new Map(rows.map(({ linked, ...row }) => [row.id, { ...row, aquamarine: Boolean(linked) }]));
  }

  function hydrate(rows, member) {
    if (!rows.length) return [];
    const ids = rows.map(row => row.id);
    const list = placeholders(ids);
    const authors = profiles([...new Set(rows.map(row => row.author))]);
    const groupIds = [...new Set(rows.map(row => row.group_id).filter(Boolean))];
    const groups = groupIds.length ? byKey(db.prepare(`SELECT * FROM groups WHERE id IN (${placeholders(groupIds)})`).all(...groupIds)) : new Map();
    const likes = byKey(db.prepare(`SELECT post, count(*) AS n FROM reactions WHERE post IN (${list}) GROUP BY post`).all(...ids), 'post');
    const comments = byKey(db.prepare(`SELECT post, count(*) AS n FROM comments WHERE post IN (${list}) GROUP BY post`).all(...ids), 'post');
    const liked = new Set(member ? db.prepare(`SELECT post FROM reactions WHERE member = ? AND post IN (${list})`).all(member, ...ids).map(row => row.post) : []);
    const saved = new Set(member ? db.prepare(`SELECT post FROM bookmarks WHERE member = ? AND post IN (${list})`).all(member, ...ids).map(row => row.post) : []);
    return rows.map(({ media_path, media_mime, rowid, ...entry }) => ({
      ...entry,
      media: media_path ?? (media_mime ? '/api/media/' + entry.id : null),
      profile: authors.get(entry.author),
      group: entry.group_id ? groups.get(entry.group_id) ?? null : null,
      likes: likes.get(entry.id)?.n ?? 0,
      liked: liked.has(entry.id),
      bookmarked: saved.has(entry.id),
      comments: comments.get(entry.id)?.n ?? 0
    }));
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

  // filters: mode, kind, group, author, q, cursor, limit.
  // Закреплённые записи (своя стена или стена сообщества) выдаются только
  // на первой странице, перед остальными, и в курсорный поток не входят.
  function list(filters, member) {
    const values = { viewer: member ?? null };
    const where = [visibleSql('p')];
    const limit = Math.min(pageMax, Math.max(1, Number.parseInt(filters.limit, 10) || pageDefault));
    const cursor = decodeCursor(filters.cursor);
    if (cursor === undefined) return { error: 'Некорректный курсор.' };
    for (const [column, key] of [['kind', 'kind'], ['group_id', 'group'], ['author', 'author']]) {
      if (filters[key]) { where.push(`p.${column} = :${key}`); values[key] = String(filters[key]); }
    }
    if (filters.mode === 'work') where.push("p.kind <> 'text'");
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
      where.push(searchCondition(query, values));
    }
    // Закрепление на стене автора — только его записи вне сообществ;
    // на стене сообщества — записи этого сообщества, закреплённые его
    // владельцем (CZ-GRP-001; старые закрепления участников не действуют).
    const pinnedHere = filters.group ? 'p.pinned = 1 AND p.author = (SELECT owner FROM groups WHERE id = p.group_id)' : filters.author ? 'p.pinned = 1 AND p.group_id IS NULL' : null;
    const pinned = pinnedHere && !cursor
      ? db.prepare(`SELECT p.rowid, p.* FROM posts p WHERE ${where.join(' AND ')} AND ${pinnedHere}
          ORDER BY p.created DESC, p.id DESC LIMIT 5`).all(values)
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

  return { list, hydrate, profiles };
}
