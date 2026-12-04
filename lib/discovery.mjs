import { decodeCursor, encodeCursor, visibleSql } from './access.mjs';
import { problem, transaction } from './posts.mjs';

export function createDiscovery(db, { posts, access }) {
  db.function('cezeos_popularity', {deterministic:true}, (weight, age) =>
    Math.round(1000000 * weight / Math.pow(Math.max(0,age)/3_600_000 + 2,1.5)));
  function groups(query, viewer) {
    const term = String(query||'').trim();
    if (term.length > 100) throw problem(400, 'Слишком длинный запрос.');
    const values = { viewer, term: term.toLocaleLowerCase('ru') };
    let match = '';
    if (term.length >= 3) {
      values.fts = '"' + term.replaceAll('"','""') + '"';
      match = 'AND g.rowid IN (SELECT rowid FROM groups_search WHERE groups_search MATCH :fts)';
    } else if (term) {
      match = 'AND (instr(ru_lower(g.name), :term) OR instr(ru_lower(g.bio), :term))';
    }
    if (!match.includes(':term')) delete values.term;
    return db.prepare(`SELECT g.* FROM groups g WHERE (g.closed = 0 OR g.owner = :viewer OR EXISTS (
      SELECT 1 FROM memberships m WHERE m.group_id=g.id AND m.member=:viewer AND m.status='member'
    )) ${match} ORDER BY g.rowid DESC LIMIT 60`).all(values);
  }

  function refresh(now = Date.now()) {
    const since = now - 72*3600_000;
    const established = now - 24*3600_000;
    transaction(db, () => {
      db.exec('DELETE FROM trending');
      db.prepare(`INSERT INTO trending (post, score)
        WITH eligible AS (
          SELECT p.id, p.author, p.created FROM posts p LEFT JOIN groups g ON g.id=p.group_id
          WHERE p.created >= :since AND p.deleted IS NULL AND p.visibility='public' AND coalesce(g.closed,0)=0
        ), events AS (
          SELECT r.post, r.member AS actor, 'like' AS kind, 1 AS weight FROM reactions r JOIN eligible e ON e.id=r.post WHERE r.created>=:since
          UNION ALL SELECT p.repost_of, p.author, 'repost', 2 FROM posts p JOIN eligible e ON e.id=p.repost_of
            WHERE p.created>=:since AND p.deleted IS NULL AND p.visibility='public'
          UNION ALL SELECT b.post, b.member, 'save', 3 FROM bookmarks b JOIN eligible e ON e.id=b.post WHERE b.saved>=:since
          UNION ALL SELECT c.post, c.author, 'comment', 1 FROM comments c JOIN eligible e ON e.id=c.post WHERE c.created>=:since AND c.deleted IS NULL
        ), per_member AS (
          SELECT v.post, v.actor, max(v.weight) AS weight FROM events v JOIN profiles u ON u.id=v.actor
          JOIN eligible e ON e.id=v.post
          WHERE v.actor<>e.author AND coalesce(u.created,0)<=:established AND NOT EXISTS (
            SELECT 1 FROM blocks b WHERE (b.member=v.actor AND b.target=e.author) OR (b.target=v.actor AND b.member=e.author)
          ) GROUP BY v.post,v.actor,v.kind
        )
        SELECT e.id, cezeos_popularity(sum(m.weight),:now-e.created)
        FROM eligible e JOIN per_member m ON m.post=e.id GROUP BY e.id`).run({ since,established,now });
    });
  }

  function popular(member, filters) {
    const cursor = decodeCursor(filters.cursor);
    if (cursor === undefined) throw problem(400,'Некорректный курсор.');
    const values = { viewer:member };
    let after = '';
    if (cursor) {
      after = 'AND (t.score,p.id) < (:score,:id)';
      Object.assign(values,{score:cursor.created,id:cursor.id});
    }
    const kind = filters.kind === 'photo' ? "AND p.kind IN ('photo','gallery')" : filters.kind ? 'AND p.kind=:kind' : '';
    if (kind.includes(':kind')) values.kind=filters.kind;
    const scope = filters.scope === 'original' ? 'AND p.repost_of IS NULL' : filters.scope === 'reposts' ? 'AND p.repost_of IS NOT NULL' : '';
    const rows = db.prepare(`SELECT p.*, t.score AS _score FROM trending t JOIN posts p ON p.id=t.post
      WHERE ${visibleSql('p')} ${kind} ${scope} ${after} ORDER BY t.score DESC,p.id DESC LIMIT 31`).all(values);
    const page=rows.slice(0,30);
    return { posts:posts.hydrate(page.map(({_score,...post})=>post),member),
      next:rows.length>30?encodeCursor({created:page.at(-1)._score,id:page.at(-1).id}):null };
  }

  function delivery() {
    transaction(db,()=>{
      const batch=db.prepare('SELECT * FROM notification_jobs ORDER BY id LIMIT 200').all();
      const push=db.prepare(`INSERT INTO notifications(recipient, type, object, actor, count, updated)
        VALUES (?, ?, ?, ?, 1, ?) ON CONFLICT(recipient,type,object) WHERE read_at IS NULL
        DO UPDATE SET actor=excluded.actor,count=count+1,updated=excluded.updated`);
      const drop=db.prepare('DELETE FROM notification_jobs WHERE id=?');
      for(const event of batch){
        if(!access.blocked(event.recipient,event.actor)) push.run(event.recipient,event.type,event.object,event.actor,event.created);
        drop.run(event.id);
      }
    });
  }

  function notifications(member, before) {
    const cursor=decodeCursor(before);
    if(cursor===undefined) throw problem(400,'Некорректный курсор.');
    const args={member,viewer:member};
    let after='';
    if(cursor){
      after='AND (n.updated,n.id)<(:updated,:id)';
      Object.assign(args,{updated:cursor.created,id:Number(cursor.id)});
    }
    const events=db.prepare(`SELECT n.* FROM notifications n LEFT JOIN posts p ON p.id=n.object AND n.type<>'follow'
      WHERE n.recipient=:member ${after} AND NOT EXISTS (SELECT 1 FROM blocks b WHERE
        (b.member=:member AND b.target=n.actor) OR (b.target=:member AND b.member=n.actor))
      AND (n.type='follow' OR (p.id IS NOT NULL AND ${visibleSql('p')}))
      ORDER BY n.updated DESC,n.id DESC LIMIT 31`).all(args);
    const page=events.slice(0,30);
    const actors=posts.profiles([...new Set(page.map(item=>item.actor))]);
    return {items:page.map(item=>({...item,profile:actors.get(item.actor)})),
      next:events.length>30?encodeCursor({created:page.at(-1).updated,id:String(page.at(-1).id)}):null};
  }

  return { groups,refresh,popular,delivery,notifications };
}
