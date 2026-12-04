// Подписки, списки подписчиков, блокировки, профиль (ТЗ §3).
import { decodeCursor, encodeCursor } from './access.mjs';
import { problem, text, transaction } from './posts.mjs';

const handlePattern = /^[a-z0-9_.]{3,32}$/;

export function createSocial(db, { posts, access }) {
  const profileExists = id => Boolean(db.prepare('SELECT 1 FROM profiles WHERE id = ?').get(id));

  function counts(id) {
    return {
      followers: db.prepare('SELECT count(*) AS n FROM follows WHERE target = ?').get(id).n,
      following: db.prepare('SELECT count(*) AS n FROM follows WHERE member = ?').get(id).n
    };
  }

  // Профиль для страницы: счётчики, подписка и блокировка зрителя.
  function view(id, viewer) {
    const person = posts.profiles([id]).get(id);
    if (!person) return null;
    const following = Boolean(viewer && db.prepare('SELECT 1 FROM follows WHERE member = ? AND target = ?').get(viewer, id));
    const followedBy = Boolean(viewer && db.prepare('SELECT 1 FROM follows WHERE member = ? AND target = ?').get(id, viewer));
    return {
      ...person, followerCount: counts(id).followers, followingCount: counts(id).following, following, followedBy,
      blocked: Boolean(viewer && db.prepare('SELECT 1 FROM blocks WHERE member = ? AND target = ?').get(viewer, id)),
      friendship: viewer ? access.friendship(viewer, id) ?? null : null
    };
  }

  function follow(member, target, active) {
    if (!profileExists(target) || member === target) throw problem(404, 'Профиль не найден.');
    if (typeof active !== 'boolean') throw problem(400, 'Укажите состояние подписки.');
    if (active) {
      if (access.blocked(member, target)) throw problem(403, 'Подписка недоступна.');
      db.prepare('INSERT OR IGNORE INTO follows (member, target, created) VALUES (?, ?, ?)').run(member, target, Date.now());
    } else {
      db.prepare('DELETE FROM follows WHERE member = ? AND target = ?').run(member, target);
    }
    return { following: active, followerCount: counts(target).followers };
  }

  // Участники одного из списков. kind: followers | following. Порядок — от
  // новых подписок к старым (старые строки без времени — в конце), курсор по (время, id).
  function people(id, kind, viewer, query = {}) {
    if (!profileExists(id)) throw problem(404, 'Профиль не найден.');
    const cursor = decodeCursor(query.cursor);
    if (cursor === undefined) throw problem(400, 'Некорректный курсор.');
    const limit = Math.min(60, Math.max(1, Number.parseInt(query.limit, 10) || 30));
    const [me, other] = kind === 'followers' ? ['target', 'member'] : ['member', 'target'];
    const values = { id, viewer: viewer ?? null };
    let after = '';
    if (cursor) {
      after = `AND (coalesce(f.created, 0) < :ct OR (coalesce(f.created, 0) = :ct AND p.id < :ci))`;
      values.ct = cursor.created; values.ci = cursor.id;
    }
    const rows = db.prepare(`SELECT p.*, coalesce(f.created, 0) AS _t FROM follows f JOIN profiles p ON p.id = f.${other}
      WHERE f.${me} = :id ${after} AND NOT EXISTS (SELECT 1 FROM blocks b WHERE :viewer IS NOT NULL AND
        ((b.member = :viewer AND b.target = p.id) OR (b.member = p.id AND b.target = :viewer)))
      ORDER BY coalesce(f.created, 0) DESC, p.id DESC LIMIT ${limit + 1}`).all(values);
    const page = rows.slice(0, limit);
    const ids = page.map(row => row.id);
    const mine = new Set(viewer && ids.length ? db.prepare(`SELECT target FROM follows WHERE member = ? AND target IN (${ids.map(() => '?').join(',')})`)
      .all(viewer, ...ids).map(row => row.target) : []);
    return {
      people: page.map(({ _t, ...person }) => ({ ...person, following: mine.has(person.id) })),
      next: rows.length > limit ? encodeCursor({ created: page.at(-1)._t, id: page.at(-1).id }) : null
    };
  }

  // Блокировка: подписки в обе стороны и заявки в друзья снимаются; записи
  // блокирующего и заблокированного друг другу больше не видны (access.mjs).
  function block(member, target, active) {
    if (!profileExists(target) || member === target) throw problem(404, 'Профиль не найден.');
    if (typeof active !== 'boolean') throw problem(400, 'Укажите состояние блокировки.');
    transaction(db, () => {
      if (active) {
        db.prepare('INSERT OR IGNORE INTO blocks (member, target, created) VALUES (?, ?, ?)').run(member, target, Date.now());
        db.prepare('DELETE FROM follows WHERE (member = ? AND target = ?) OR (member = ? AND target = ?)').run(member, target, target, member);
        db.prepare('DELETE FROM friendships WHERE (requester = ? AND recipient = ?) OR (requester = ? AND recipient = ?)').run(member, target, target, member);
      } else {
        db.prepare('DELETE FROM blocks WHERE member = ? AND target = ?').run(member, target);
      }
    });
    return { blocked: active };
  }

  function blocks(member) {
    return db.prepare(`SELECT p.* FROM blocks b JOIN profiles p ON p.id = b.target WHERE b.member = ? ORDER BY b.created DESC LIMIT 200`).all(member);
  }

  // Правка своего профиля: имя, описание, ник, аватар, обложка.
  function edit(member, input, media) {
    const current = db.prepare('SELECT * FROM profiles WHERE id = ?').get(member);
    const name = input.name === undefined ? current.name : text(input.name, 45);
    if (!name) throw problem(400, 'Укажите имя.');
    const bio = input.bio === undefined ? current.bio : text(input.bio, 350);
    let handle = current.handle;
    if (input.handle !== undefined && input.handle !== current.handle) {
      handle = String(input.handle).trim().toLowerCase();
      if (!handlePattern.test(handle)) throw problem(400, 'Ник: от 3 до 32 символов — латиница, цифры, точка и подчёркивание.');
      if (db.prepare('SELECT 1 FROM profiles WHERE handle = ? AND id <> ?').get(handle, member)) throw problem(409, 'Этот ник уже занят.');
    }
    const released = [];
    const image = (key, purpose) => {
      if (input[key] === undefined) return current[key];
      if (input[key] === null) { if (current[key]) released.push(current[key]); return null; }
      if (typeof input[key] !== 'string') throw problem(400, 'Некорректное изображение.');
      if (input[key] === current[key]) return current[key];
      const row = db.prepare("SELECT id FROM post_media WHERE id = ? AND owner = ? AND post IS NULL AND purpose = ?").get(input[key], member, purpose);
      if (!row) throw problem(400, 'Изображение не найдено или уже использовано.');
      if (current[key]) released.push(current[key]);
      return row.id;
    };
    const avatar = image('avatar', 'avatar');
    const cover = image('cover', 'cover');
    transaction(db, () => {
      db.prepare('UPDATE profiles SET name = ?, bio = ?, handle = ?, avatar = ?, cover = ? WHERE id = ?').run(name, bio, handle, avatar, cover, member);
      for (const id of released) db.prepare('DELETE FROM post_media WHERE id = ? AND post IS NULL').run(id);
    });
    media.removeFiles(released);
    return view(member, member);
  }

  return { view, follow, people, block, blocks, edit, counts };
}
