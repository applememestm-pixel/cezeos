import { randomUUID } from 'node:crypto';
import { decodeCursor, encodeCursor } from './access.mjs';
import { problem, text, transaction } from './posts.mjs';

const rootLimit = 5;
const previewLimit = 2;
const replyLimit = 10;
const maxDepth = 50;
const visible = alias => `NOT EXISTS (
  SELECT 1 FROM blocks b WHERE :viewer IS NOT NULL AND
    ((b.member = :viewer AND b.target = ${alias}.author) OR
     (b.member = ${alias}.author AND b.target = :viewer))
)`;

function rootCursor(value, sort) {
  if (!value) return null;
  try {
    if (value.length > 512 || !/^[\w-]+$/.test(value)) throw new Error();
    const [order, pinned, score, created, id, ...extra] = JSON.parse(Buffer.from(value, 'base64url'));
    if (order !== sort || ![0, 1].includes(pinned) || !Number.isSafeInteger(score) || score < 0 ||
        !Number.isSafeInteger(created) || created < 0 || typeof id !== 'string' || !/^[\w.-]{1,100}$/.test(id) || extra.length) throw new Error();
    return { pinned, score, created, id };
  } catch {
    throw problem(400, 'Некорректный курсор комментариев.');
  }
}

export function createComments(db, { access, posts, communities }) {
  const commentById = db.prepare('SELECT * FROM comments WHERE id = ?');
  const postById = db.prepare('SELECT * FROM posts WHERE id = ?');

  function readable(id, member) {
    const comment = commentById.get(id);
    const post = comment && postById.get(comment.post);
    if (!comment || !access.canRead(post, member) || access.blocked(member, comment.author)) {
      throw problem(404, 'Комментарий не найден.');
    }
    return { comment, post };
  }

  const fields = `c.*, EXISTS(SELECT 1 FROM comment_likes l WHERE l.member = :viewer AND l.comment = c.id) AS liked,
    (SELECT count(*) FROM comments r WHERE r.parent = c.id AND ${visible('r')}) AS reply_count`;

  const moderator = (post, member) => {
    const group = post.group_id && access.getGroup(post.group_id);
    return Boolean(group && communities.can(group, member, 'moderator'));
  };
  function hydrate(rows, member, post) {
    const authors = posts.profiles([...new Set(rows.filter(row => !row.deleted && row.author).map(row => row.author))]);
    return rows.map(({ _rank, _position, ...row }) => ({
      ...row,
      author: row.deleted ? null : row.author,
      profile: row.deleted ? null : authors.get(row.author),
      liked: Boolean(row.liked),
      pinned: Boolean(row.pinned),
      canDelete: Boolean(member && !row.deleted && (member === row.author || member === post.author || moderator(post, member))),
      canPin: Boolean(member && (member === post.author || moderator(post, member)) && !row.deleted && !row.parent)
    }));
  }

  function flat(post, member, query) {
    const cursor = decodeCursor(query.cursor);
    if (cursor === undefined) throw problem(400, 'Некорректный курсор.');
    const limit = Math.min(50, Math.max(1, Number.parseInt(query.limit, 10) || 20));
    const args = { post: post.id, viewer: member, limit: limit + 1 };
    const after = cursor ? 'AND (c.created, c.id) > (:created, :id)' : '';
    if (cursor) Object.assign(args, cursor);
    const rows = db.prepare(`SELECT ${fields} FROM comments c WHERE c.post = :post AND c.deleted IS NULL AND ${visible('c')}
      ${after} ORDER BY c.created, c.id LIMIT :limit`).all(args);
    const page = rows.slice(0, limit);
    return { items: hydrate(page, member, post), next: rows.length > limit ? encodeCursor(page.at(-1)) : null };
  }

  function roots(post, member, query) {
    const sort = query.sort;
    if (!['new', 'top'].includes(sort)) throw problem(400, 'Неизвестная сортировка комментариев.');
    const cursor = rootCursor(query.cursor, sort);
    const score = sort === 'top' ? 'c.likes' : '0';
    const args = { post: post.id, viewer: member };
    const after = cursor ? `AND (c.pinned, ${score}, c.created, c.id) < (:pinned, :score, :created, :id)` : '';
    if (cursor) Object.assign(args, cursor);
    const rows = db.prepare(`SELECT ${fields}, ${score} AS _rank FROM comments c WHERE c.post = :post
      AND c.parent IS NULL AND ${visible('c')} ${after} ORDER BY c.pinned DESC, _rank DESC, c.created DESC, c.id DESC
      LIMIT ${rootLimit + 1}`).all(args);
    const page = rows.slice(0, rootLimit);
    const last = page.at(-1);
    const previews = page.length ? db.prepare(`SELECT * FROM (
      SELECT ${fields}, ROW_NUMBER() OVER (PARTITION BY c.parent ORDER BY c.created, c.id) AS _position
      FROM comments c WHERE c.parent IN (${page.map(() => '?').join(',')}) AND ${visible('c')}
    ) WHERE _position <= ${previewLimit} ORDER BY parent, _position`).all({ viewer: member }, ...page.map(row => row.id)) : [];
    const hydrated = hydrate([...page, ...previews], member, post);
    const previewsByRoot = new Map(page.map(row => [row.id, []]));
    for (const reply of hydrated.slice(page.length)) previewsByRoot.get(reply.parent).push(reply);
    return {
      items: hydrated.slice(0, page.length).map(root => {
        const replies = previewsByRoot.get(root.id);
        return { ...root, replies, replyNext: root.reply_count > replies.length && replies.length ? encodeCursor(replies.at(-1)) : null };
      }),
      next: rows.length > rootLimit
        ? Buffer.from(JSON.stringify([sort, last.pinned, last._rank, last.created, last.id])).toString('base64url')
        : null
    };
  }

  function replies(id, member, query) {
    const { post } = readable(id, member);
    const cursor = decodeCursor(query.cursor);
    if (cursor === undefined) throw problem(400, 'Некорректный курсор.');
    const args = { parent: id, viewer: member };
    const after = cursor ? 'AND (c.created, c.id) > (:created, :id)' : '';
    if (cursor) Object.assign(args, cursor);
    const rows = db.prepare(`SELECT ${fields} FROM comments c WHERE c.parent = :parent AND ${visible('c')}
      ${after} ORDER BY c.created, c.id LIMIT ${replyLimit + 1}`).all(args);
    const page = rows.slice(0, replyLimit);
    return { items: hydrate(page, member, post), next: rows.length > replyLimit ? encodeCursor(page.at(-1)) : null };
  }

  function create(post, member, input) {
    const body = text(input.body, 1000);
    if (!body) throw problem(400, 'Введите комментарий.');
    const parentId = input.parent ?? null;
    if (parentId !== null && typeof parentId !== 'string') throw problem(400, 'Некорректный комментарий для ответа.');
    const parent = parentId === null ? null : readable(parentId, member).comment;
    if (parent && (parent.post !== post.id || parent.deleted)) throw problem(404, 'Комментарий не найден.');
    const depth = parent ? parent.depth + 1 : 0;
    if (depth > maxDepth) throw problem(409, 'Достигнут предел вложенности комментариев.');
    const id = randomUUID();
    db.prepare('INSERT INTO comments (id, post, author, body, created, parent, root, depth) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, post.id, member, body, Date.now(), parent?.id ?? null, parent ? parent.root ?? parent.id : null, depth);
    return { ok: true, id };
  }

  function remove(id, member) {
    const { comment, post } = readable(id, member);
    if (comment.deleted) throw problem(404, 'Комментарий не найден.');
    if (comment.author !== member && post.author !== member && !moderator(post, member)) throw problem(403, 'Удалить комментарий может его автор или автор записи.');
    transaction(db, () => {
      if (db.prepare('SELECT 1 FROM comments WHERE parent = ? LIMIT 1').get(id)) {
        db.prepare("UPDATE comments SET deleted = ?, body = '', author = NULL, pinned = 0 WHERE id = ?").run(Date.now(), id);
        db.prepare('DELETE FROM comment_likes WHERE comment = ?').run(id);
      } else {
        db.prepare('DELETE FROM comments WHERE id = ?').run(id);
      }
      if (post.group_id && moderator(post, member)) communities.log(access.getGroup(post.group_id), member, 'comment-delete', id);
    });
    return { ok: true };
  }

  function change(id, member, action, input) {
    const { comment, post } = readable(id, member);
    if (comment.deleted) throw problem(404, 'Комментарий не найден.');
    if (action === 'report') {
      if (comment.author === member) throw problem(400, 'Нельзя пожаловаться на свой комментарий.');
      const reason = text(input.reason, 400);
      if (!reason) throw problem(400, 'Укажите причину жалобы.');
      db.prepare('INSERT OR IGNORE INTO comment_reports (member, comment, reason, created) VALUES (?, ?, ?, ?)')
        .run(member, id, reason, Date.now());
      return { ok: true };
    }
    if (typeof input.active !== 'boolean') throw problem(400, 'Укажите состояние.');
    if (action === 'like') {
      if (input.active) db.prepare('INSERT OR IGNORE INTO comment_likes (member, comment) VALUES (?, ?)').run(member, id);
      else db.prepare('DELETE FROM comment_likes WHERE member = ? AND comment = ?').run(member, id);
      return { active: input.active, likes: commentById.get(id).likes };
    }
    if (action === 'pin') {
      if ((member !== post.author && !moderator(post, member)) || comment.parent) throw problem(403, 'Корневой комментарий может закрепить автор записи.');
      transaction(db, () => {
        if (input.active) db.prepare('UPDATE comments SET pinned = 0 WHERE post = ? AND pinned = 1').run(post.id);
        db.prepare('UPDATE comments SET pinned = ? WHERE id = ?').run(Number(input.active), id);
      });
      return { active: input.active };
    }
  }

  return { flat, roots, replies, create, remove, change };
}
