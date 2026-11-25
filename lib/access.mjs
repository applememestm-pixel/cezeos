// Единое правило видимости записей (CZ-PERF-001).
//
// canRead(post, member) — проверка одной записи (как раньше в server.mjs).
// visibleSql(alias)     — то же правило в виде SQL-условия, чтобы лента и
// поиск фильтровали записи в базе с LIMIT, а не перебирали таблицу в JS.
// Оба варианта обязаны совпадать — это проверяет access.test.mjs.

export function createAccess(db) {
  const groupStmt = db.prepare('SELECT * FROM groups WHERE id = ?');
  const membershipStmt = db.prepare('SELECT status FROM memberships WHERE member = ? AND group_id = ?');
  const friendshipStmt = db.prepare(`SELECT * FROM friendships WHERE (requester = ? AND recipient = ?) OR
    (requester = ? AND recipient = ?)`);

  const getGroup = id => groupStmt.get(id);
  const membership = (member, group) => membershipStmt.get(member, group)?.status;
  const friendship = (viewer, target) => friendshipStmt.get(viewer, target, target, viewer);

  function canRead(post, member) {
    if (!post) return false;
    if (post.author === member) return true;
    const group = post.group_id && getGroup(post.group_id);
    if (group?.closed && (!member || membership(member, group.id) !== 'member')) return false;
    if (post.visibility === 'public') return true;
    if (!member) return false;
    return post.visibility === 'members' || (post.visibility === 'friends' && friendship(member, post.author)?.status === 'accepted');
  }

  return { canRead, getGroup, membership, friendship };
}

// Условие видимости записи `p` для участника с параметром :viewer
// (NULL для гостя). Требует именованный параметр :viewer в запросе.
export function visibleSql(p = 'p') {
  return `(
    (:viewer IS NOT NULL AND ${p}.author = :viewer)
    OR (
      (${p}.group_id IS NULL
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
  )`;
}

// Курсор ленты: позиция последней выданной записи (created, id).
export function encodeCursor(post) {
  return Buffer.from(post.created + ':' + post.id).toString('base64url');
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
