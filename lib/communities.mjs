import { decodeCursor, encodeCursor } from './access.mjs';
import { problem, text, transaction } from './posts.mjs';

export const communityTabs = ['home', 'posts', 'members', 'about'];
const memberRoles = ['member', 'editor', 'moderator', 'admin'];
const rank = new Map([...memberRoles, 'owner'].map((role, index) => [role,index]));
const strength = role => rank.get(role) ?? -1;

export function createCommunities(db, { access, posts }) {
  const seat = db.prepare("SELECT role, rowid FROM memberships WHERE member = ? AND group_id = ? AND status = 'member'");
  const record = db.prepare('INSERT INTO community_log (community, actor, action, target, created) VALUES (?, ?, ?, ?, ?)');
  function role(group, member) {
    if (!member) return null;
    return group.owner === member ? 'owner' : seat.get(member, group.id)?.role ?? null;
  }
  function can(group, member, needed) {
    return strength(role(group, member)) >= strength(needed);
  }
  function requireRole(group, member, needed) {
    if (!can(group, member, needed)) throw problem(403, 'Недостаточно прав в сообществе.');
  }
  function log(group, member, action, target = '') {
    record.run(group.id, member, action, target, Date.now());
  }
  function tabs(group) {
    return JSON.parse(group.tabs || '["home","posts","members","about"]');
  }
  function members(group, viewer, query) {
    if (group.closed) requireRole(group, viewer, 'member');
    const cursor = decodeCursor(query.cursor);
    if (cursor === undefined) throw problem(400, 'Некорректный курсор.');
    const args = { group: group.id, start: cursor?.created ?? 0, viewer };
    const rows = db.prepare(`SELECT m.member AS id, m.role, m.rowid AS number FROM memberships m
      WHERE m.group_id = :group AND m.status = 'member' AND m.rowid > :start
      AND NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.member = :viewer AND b.target = m.member)
        OR (b.target = :viewer AND b.member = m.member))
      ORDER BY m.rowid LIMIT 31`).all(args);
    const page = rows.slice(0,30);
    const profiles = posts.profiles(page.map(row => row.id));
    return {
      items: page.map(row => ({ profile: profiles.get(row.id), role: row.id === group.owner ? 'owner' : row.role })),
      next: rows.length > 30 ? encodeCursor({created:page.at(-1).number,id:page.at(-1).id}) : null
    };
  }
  function changeRole(group, actor, input) {
    requireRole(group, actor, 'admin');
    const target = input.member;
    const next = input.role;
    if (typeof target !== 'string' || !memberRoles.includes(next)) throw problem(400, 'Укажите участника и роль.');
    const current = role(group, target);
    if (!current || !seat.get(target, group.id)) throw problem(404, 'Участник не найден.');
    const level = strength(role(group, actor));
    if (strength(current) >= level || strength(next) >= level) throw problem(403, 'Нельзя менять равную или более высокую роль.');
    if (current === next) return { role: next };
    return transaction(db, () => {
      db.prepare('UPDATE memberships SET role = ? WHERE member = ? AND group_id = ?').run(next, target, group.id);
      log(group, actor, 'role', target+':'+next);
      return { role: next };
    });
  }
  function transfer(group, actor, input) {
    requireRole(group, actor, 'owner');
    const target = input.member;
    if (typeof target !== 'string' || target === actor || !seat.get(target, group.id)) throw problem(400, 'Выберите другого участника.');
    return transaction(db, () => {
      db.prepare('UPDATE groups SET owner = ? WHERE id = ?').run(target, group.id);
      db.prepare("UPDATE memberships SET role = 'member' WHERE group_id = ? AND member IN (?,?)").run(group.id, actor, target);
      log(group, actor, 'transfer', target);
      return { owner: target };
    });
  }
  function settings(group, actor, input) {
    requireRole(group, actor, 'admin');
    const selected = input.tabs;
    if (!Array.isArray(selected) || !selected.length || new Set(selected).size !== selected.length ||
        selected.some(key => !communityTabs.includes(key))) throw problem(400, 'Укажите допустимые вкладки без повторов.');
    const name = input.name === undefined ? group.name : text(input.name, 65);
    const bio = input.bio === undefined ? group.bio : text(input.bio, 400);
    if (!name) throw problem(400, 'Введите название сообщества.');
    return transaction(db, () => {
      db.prepare('UPDATE groups SET tabs = ?, name = ?, bio = ? WHERE id = ?')
        .run(JSON.stringify(selected), name, bio, group.id);
      log(group, actor, 'settings');
      return { tabs: selected, name, bio };
    });
  }
  function journal(group, member, query) {
    requireRole(group, member, 'moderator');
    const before = query.before === undefined ? Number.MAX_SAFE_INTEGER : Number(query.before);
    if (!Number.isSafeInteger(before) || before < 1) throw problem(400, 'Некорректный курсор.');
    const rows = db.prepare('SELECT * FROM community_log WHERE community = ? AND id < ? ORDER BY id DESC LIMIT 31').all(group.id, before);
    return { items: rows.slice(0,30), next: rows.length > 30 ? rows[29].id : null };
  }
  return { role, can, tabs, log, members, changeRole, transfer, settings, journal };
}
