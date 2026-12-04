// Единое правило видимости записей (CZ-PERF-001).
//
// canRead(post, member) — проверка одной записи.
// visibleSql(alias)     — то же правило в виде SQL-условия, чтобы лента, поиск
// и доски фильтровали записи в базе с LIMIT, а не перебирали таблицу в JS.
// Оба варианта обязаны совпадать — это проверяет foundation.test.mjs.
//
// Правило: удалённая запись не видна никому. Автор видит свою запись.
// Остальным она видна, если нет блокировки в любую сторону, закрытое
// сообщество пускает зрителя (участник) и подходит уровень видимости.

export function createAccess(db) {
  const groupStmt = db.prepare('SELECT * FROM groups WHERE id = ?');
  const membershipStmt = db.prepare('SELECT status FROM memberships WHERE member = ? AND group_id = ?');
  const friendshipStmt = db.prepare(`SELECT * FROM friendships WHERE (requester = ? AND recipient = ?) OR
    (requester = ? AND recipient = ?)`);
  const blockStmt = db.prepare(`SELECT 1 FROM blocks WHERE (member = ? AND target = ?) OR (member = ? AND target = ?)`);

  const getGroup = id => groupStmt.get(id);
  const membership = (member, group) => membershipStmt.get(member, group)?.status;
  const friendship = (viewer, target) => friendshipStmt.get(viewer, target, target, viewer);
  const blocked = (a, b) => Boolean(a && b && blockStmt.get(a, b, b, a));

  function canRead(post, member) {
    if (!post || post.deleted) return false;
    if (post.author === member) return true;
    if (member && blocked(member, post.author)) return false;
    const group = post.group_id && getGroup(post.group_id);
    if (group?.closed && (!member || membership(member, group.id) !== 'member')) return false;
    if (post.visibility === 'public') return true;
    if (!member) return false;
    return post.visibility === 'members' || (post.visibility === 'friends' && friendship(member, post.author)?.status === 'accepted');
  }

  return { canRead, getGroup, membership, friendship, blocked };
}

// Условие видимости записи `p` для участника с параметром :viewer
// (NULL для гостя). Требует именованный параметр :viewer в запросе.
export function visibleSql(p = 'p') {
  return `(${p}.deleted IS NULL AND (
    (:viewer IS NOT NULL AND ${p}.author = :viewer)
    OR (
      NOT EXISTS (SELECT 1 FROM blocks vb WHERE :viewer IS NOT NULL AND
        ((vb.member = :viewer AND vb.target = ${p}.author) OR (vb.member = ${p}.author AND vb.target = :viewer)))
      AND (${p}.group_id IS NULL
        OR NOT EXISTS (SELECT 1 FROM groups vg WHERE vg.id = ${p}.group_id AND vg.closed <> 0)
        OR EXISTS (SELECT 1 FROM memberships vm WHERE vm.group_id = ${p}.group_id AND vm.member = :viewer AND vm.status = 'member'))
      AND (
        ${p}.visibility = 'public'
        OR (:viewer IS NOT NULL AND ${p}.visibility = 'members')
        OR (:viewer IS NOT NULL AND ${p}.visibility = 'friends' AND EXISTS (
          SELECT 1 FROM friendships vf WHERE vf.status = 'accepted' AND
            ((vf.requester = :viewer AND vf.recipient = ${p}.author) OR (vf.requester = ${p}.author AND vf.recipient = :viewer))))
      )
    )
  ))`;
}

// Курсор страницы: позиция последней выданной строки (время, id).
export function encodeCursor(item) {
  return Buffer.from(item.created + ':' + item.id).toString('base64url');
}

export function decodeCursor(value) {
  if (!value) return null;
  if (typeof value !== 'string' || value.length > 200 || !/^[\w-]+$/.test(value)) return undefined;
  const text = Buffer.from(value, 'base64url').toString('utf8');
  const split = text.indexOf(':');
  const created = Number(text.slice(0, split));
  const id = text.slice(split + 1);
  if (split < 1 || !Number.isSafeInteger(created) || !id || id.length > 100) return undefined;
  return { created, id };
}
