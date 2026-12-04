// Коллекции (ТЗ §6): системные «Понравившееся» и «Сохранённое» строятся на
// существующих реакциях и закладках без копирования, пользовательские доски —
// отдельные таблицы boards / board_items.
//
// Идентификаторы системных коллекций: liked:<member>, saved:<member>.
// Утечки: приватную доску видит только владелец; число записей и обложка
// считаются только по записям, которые зритель вправе читать (visibleSql).
import { randomUUID } from 'node:crypto';
import { decodeCursor, encodeCursor, visibleSql } from './access.mjs';
import { problem, text, transaction } from './posts.mjs';

const maxBoards = 100;
const maxItems = 2000;
const systemTitles = { liked: 'Понравившееся', saved: 'Сохранённое' };
const sources = {
  liked: { table: 'reactions', time: 'coalesce(s.created, 0)', owner: 's.member' },
  saved: { table: 'bookmarks', time: 's.saved', owner: 's.member' }
};

export function createBoards(db, { posts, access }) {
  function setting(member, kind) {
    return db.prepare('SELECT visibility FROM collection_settings WHERE member = ? AND kind = ?').get(member, kind)?.visibility ?? 'private';
  }

  function parse(id) {
    const match = /^(liked|saved):(.+)$/.exec(id);
    if (match) {
      if (!db.prepare('SELECT 1 FROM profiles WHERE id = ?').get(match[2])) return null;
      return { id, system: match[1], owner: match[2], title: systemTitles[match[1]], description: '', visibility: setting(match[2], match[1]) };
    }
    const row = db.prepare('SELECT * FROM boards WHERE id = ?').get(id);
    return row && { ...row, system: null };
  }

  const canSee = (board, viewer) => Boolean(board && (board.owner === viewer || board.visibility === 'public'));

  function summarize(boards, viewer) {
    const values = { viewer: viewer ?? null };
    const countCustom = db.prepare(`SELECT count(*) AS n FROM board_items bi JOIN posts p ON p.id = bi.post WHERE bi.board = :board AND ${visibleSql('p')}`);
    const coverCustom = db.prepare(`SELECT m.id FROM board_items bi JOIN posts p ON p.id = bi.post
      JOIN post_media m ON m.post = p.id AND m.kind = 'image' AND m.purpose = 'attachment'
      WHERE bi.board = :board AND ${visibleSql('p')} ORDER BY bi.added DESC, m.position LIMIT 1`);
    const countSystem = kind => db.prepare(`SELECT count(*) AS n FROM ${sources[kind].table} s JOIN posts p ON p.id = s.post
      WHERE ${sources[kind].owner} = :board AND ${visibleSql('p')}`);
    const coverSystem = kind => db.prepare(`SELECT m.id FROM ${sources[kind].table} s JOIN posts p ON p.id = s.post
      JOIN post_media m ON m.post = p.id AND m.kind = 'image' AND m.purpose = 'attachment'
      WHERE ${sources[kind].owner} = :board AND ${visibleSql('p')} ORDER BY ${sources[kind].time} DESC LIMIT 1`);
    const systemStatements = Object.fromEntries(Object.keys(sources).map(kind => [kind, { count: countSystem(kind), cover: coverSystem(kind) }]));
    return boards.map(board => {
      const own = board.owner === viewer;
      const key = board.system ? board.owner : board.id;
      const args = { ...values, board: key };
      const { count, cover } = board.system ? systemStatements[board.system] : { count: countCustom, cover: coverCustom };
      const coverId = cover.get(args)?.id;
      return {
        id: board.id, owner: board.owner, title: board.title, description: board.description, visibility: board.visibility,
        system: board.system, count: count.get(args).n, cover: coverId ? '/api/m/' + coverId : null, own
      };
    });
  }

  // Доски владельца, которые зритель вправе видеть.
  function list(owner, viewer) {
    if (!db.prepare('SELECT 1 FROM profiles WHERE id = ?').get(owner)) throw problem(404, 'Профиль не найден.');
    const boards = ['saved', 'liked'].map(kind => parse(kind + ':' + owner)).filter(board => canSee(board, viewer));
    const custom = db.prepare('SELECT * FROM boards WHERE owner = ? ORDER BY created DESC LIMIT ?').all(owner, maxBoards)
      .filter(board => canSee(board, viewer)).map(board => ({ ...board, system: null }));
    return summarize([...boards, ...custom], viewer);
  }

  function create(member, input) {
    const title = text(input.title, 80);
    if (!title) throw problem(400, 'Введите название доски.');
    const visibility = input.visibility === 'public' ? 'public' : 'private';
    if (db.prepare('SELECT count(*) AS n FROM boards WHERE owner = ?').get(member).n >= maxBoards) throw problem(409, 'Достигнут предел числа досок.');
    const id = randomUUID();
    db.prepare('INSERT INTO boards (id, owner, title, description, visibility, created) VALUES (?, ?, ?, ?, ?, ?)')
      .run(id, member, title, text(input.description, 300), visibility, Date.now());
    return summarize([parse(id)], member)[0];
  }

  // Записи доски порциями. Возвращает { board, posts, next }.
  function items(id, viewer, query = {}) {
    const board = parse(id);
    if (!canSee(board, viewer)) throw problem(404, 'Доска недоступна.');
    const cursor = decodeCursor(query.cursor);
    if (cursor === undefined) throw problem(400, 'Некорректный курсор.');
    const limit = Math.min(60, Math.max(1, Number.parseInt(query.limit, 10) || 30));
    const values = { viewer: viewer ?? null, board: board.system ? board.owner : board.id };
    let from, time, order;
    if (board.system) {
      const source = sources[board.system];
      from = `${source.table} s JOIN posts p ON p.id = s.post`; time = source.time; order = `${source.owner} = :board`;
    } else {
      from = 'board_items s JOIN posts p ON p.id = s.post'; time = 's.added'; order = 's.board = :board';
    }
    const after = cursor ? `AND (${time} < :cursorTime OR (${time} = :cursorTime AND p.id < :cursorId))` : '';
    if (cursor) { values.cursorTime = cursor.created; values.cursorId = cursor.id; }
    const rows = db.prepare(`SELECT p.rowid, p.*, ${time} AS _t FROM ${from} WHERE ${order} AND ${visibleSql('p')} ${after}
      ORDER BY ${time} DESC, p.id DESC LIMIT ${limit + 1}`).all(values);
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return {
      board: summarize([board], viewer)[0],
      posts: posts.hydrate(page.map(({ _t, ...row }) => row), viewer),
      next: rows.length > limit ? encodeCursor({ created: last._t, id: last.id }) : null
    };
  }

  function update(member, id, input) {
    const board = parse(id);
    if (!board || board.owner !== member) throw problem(404, 'Доска недоступна.');
    const visibility = input.visibility === undefined ? board.visibility : input.visibility;
    if (!['public', 'private'].includes(visibility)) throw problem(400, 'Неизвестная видимость.');
    if (board.system) {
      db.prepare(`INSERT INTO collection_settings (member, kind, visibility) VALUES (?, ?, ?)
        ON CONFLICT (member, kind) DO UPDATE SET visibility = excluded.visibility`).run(member, board.system, visibility);
    } else {
      const title = input.title === undefined ? board.title : text(input.title, 80);
      if (!title) throw problem(400, 'Введите название доски.');
      const description = input.description === undefined ? board.description : text(input.description, 300);
      db.prepare('UPDATE boards SET title = ?, description = ?, visibility = ? WHERE id = ?').run(title, description, visibility, id);
    }
    return summarize([parse(id)], member)[0];
  }

  function remove(member, id) {
    const board = parse(id);
    if (!board || board.owner !== member) throw problem(404, 'Доска недоступна.');
    if (board.system) throw problem(400, 'Системную коллекцию нельзя удалить.');
    db.prepare('DELETE FROM boards WHERE id = ?').run(id);
    return { ok: true };
  }

  // Положить запись на доску или убрать. «Сохранённое» — это закладка;
  // пользовательская доска тоже сохраняет запись (ТЗ §6.2).
  function setItem(member, id, postId, active) {
    const board = parse(id);
    if (!board || board.owner !== member || board.system === 'liked') throw problem(404, 'Доска недоступна.');
    if (typeof active !== 'boolean') throw problem(400, 'Укажите состояние.');
    const post = db.prepare('SELECT * FROM posts WHERE id = ?').get(postId);
    if (active && !access.canRead(post, member)) throw problem(404, 'Публикация недоступна.');
    transaction(db, () => {
      if (board.system === 'saved') {
        if (active) db.prepare('INSERT OR IGNORE INTO bookmarks (member, post, saved) VALUES (?, ?, ?)').run(member, postId, Date.now());
        else db.prepare('DELETE FROM bookmarks WHERE member = ? AND post = ?').run(member, postId);
      } else if (active) {
        if (db.prepare('SELECT count(*) AS n FROM board_items WHERE board = ?').get(id).n >= maxItems) throw problem(409, 'Доска заполнена.');
        db.prepare('INSERT OR IGNORE INTO board_items (board, post, added) VALUES (?, ?, ?)').run(id, postId, Date.now());
        db.prepare('INSERT OR IGNORE INTO bookmarks (member, post, saved) VALUES (?, ?, ?)').run(member, postId, Date.now());
      } else {
        db.prepare('DELETE FROM board_items WHERE board = ? AND post = ?').run(id, postId);
      }
    });
    return { active };
  }

  // Окно «Сохранить»: свои доски и где запись уже лежит.
  function placements(member, postId) {
    const post = db.prepare('SELECT * FROM posts WHERE id = ?').get(postId);
    if (!access.canRead(post, member)) throw problem(404, 'Публикация недоступна.');
    const boards = db.prepare('SELECT id, title, visibility FROM boards WHERE owner = ? ORDER BY created DESC LIMIT ?').all(member, maxBoards);
    const have = new Set(boards.length ? db.prepare(`SELECT board FROM board_items WHERE post = ? AND board IN (${boards.map(() => '?').join(',')})`)
      .all(postId, ...boards.map(board => board.id)).map(row => row.board) : []);
    const saved = Boolean(db.prepare('SELECT 1 FROM bookmarks WHERE member = ? AND post = ?').get(member, postId));
    return [
      { id: 'saved:' + member, title: systemTitles.saved, system: 'saved', visibility: setting(member, 'saved'), has: saved },
      ...boards.map(board => ({ ...board, system: null, has: have.has(board.id) }))
    ];
  }

  return { list, create, items, update, remove, setItem, placements };
}
