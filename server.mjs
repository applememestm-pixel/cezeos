import { createServer } from 'node:http';
import { randomUUID, randomBytes, createHash } from 'node:crypto';
import { createReadStream, mkdirSync, readFileSync, statSync } from 'node:fs';
import { resolve, extname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openStore } from './store.mjs';
import { telegramSettings, telegramLogin } from './telegram.mjs';
import { openRegion } from './region.mjs';
import { createGovernance } from './governance.mjs';
import { createEcosystem } from './ecosystem.mjs';
import { uploadSlots } from './limits.mjs';
import { createWiki } from './wiki.mjs';
import { createAccess } from './lib/access.mjs';
import { createPosts } from './lib/posts.mjs';
import { createMedia } from './lib/media.mjs';
import { createExport } from './lib/export.mjs';
import { createDiscovery } from './lib/discovery.mjs';
import { createCommunities } from './lib/communities.mjs';
import { createComments } from './lib/comments.mjs';
import { createBoards } from './lib/boards.mjs';
import { createSocial } from './lib/social.mjs';
import { createAddressing, createLimiter, limitClass } from './lib/limits.mjs';
import { assertDemoStartupSafe, demoRequested, demoRequestAllowed } from './demo.mjs';

const root = fileURLToPath(new URL('./public/', import.meta.url));
const data = resolve(process.env.CEZEOS_DATA_DIR || fileURLToPath(new URL('./data/', import.meta.url)));
// Тело JSON с вложением в base64 (формат до 2.0): 24 МиБ файла + запас.
const legacyBody = Math.ceil(24 * 1024 * 1024 / 3) * 4 + 65536;
const telegramConfig = telegramSettings(process.env);
const sessionAge = 30 * 24 * 60 * 60;
const loopbackHost = /^(localhost|127\.0\.0\.1)(:\d+)?$/;
// До открытия базы: openStore записывает демоданные при CEZEOS_ALLOW_DEMO=1.
assertDemoStartupSafe(process.env);
const demoAllowed = demoRequested(process.env);
const assets = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.png': 'image/png', '.webp': 'image/webp',
  '.svg': 'image/svg+xml', '.wav': 'audio/wav', '.json': 'application/json',
  '.webmanifest': 'application/manifest+json'
};
const largeBody = 256 * 1024;
const enterUpload = uploadSlots({ total: 4, each: 2 });

mkdirSync(data, { recursive: true });
const region = openRegion(data, process.env);
const databasePath = resolve(data, 'cezeos.sqlite');
const db = openStore(databasePath);
const exportAccount = createExport(databasePath);
const governanceHome = process.env.CEZEOS_GOVERNANCE_HOME === '1';
const governanceRegion = process.env.CEZEOS_GOVERNANCE_REGION_ID || null;
if (governanceRegion && (governanceHome || !region.hasPeer(governanceRegion))) {
  throw new Error('Укажите один источник управления: этот сервер или ID известного Региона.');
}
const governance = governanceHome ? createGovernance(db,process.env.CEZEOS_AQUAMARINE_ISSUER) : null;
const ecosystem = createEcosystem(db, region, process.env, governance?.claim);
const wiki = createWiki(db, { getGroup: id => getGroup(id), membership: (m, g) => membership(m, g), profile: id => profile(id) });
const release = JSON.parse(readFileSync(new URL('./package.json', import.meta.url))).version;
const androidCertificates = (process.env.CEZEOS_ANDROID_SHA256 || '').split(',').map(value=>value.trim().toUpperCase()).filter(Boolean);
if (androidCertificates.some(value=>!/^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(value))) throw new Error('Некорректный SHA-256 сертификата Android.');

function problem(status, message) {
  return Object.assign(new Error(message), { status });
}

function json(res, value, status = 200) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(value));
}

function clean(value, limit) {
  if (typeof value !== 'string') return '';
  const result = value.trim();
  if (result.length > limit) throw problem(400, 'Текст превышает допустимую длину.');
  return result;
}

async function payload(req, limit = 64 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) {
      req.resume();
      throw problem(413, 'Файл слишком большой.');
    }
    chunks.push(chunk);
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!body || Array.isArray(body) || typeof body !== 'object') throw new Error();
    return body;
  } catch {
    throw problem(400, 'Некорректный формат запроса.');
  }
}

function transaction(action) {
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

function sessionCookie(value, age, secure = false) {
  return `cezeos=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}` + (secure ? '; Secure' : '');
}

function issueSession(member, secure = false) {
  const token = randomBytes(32).toString('hex');
  const hash = createHash('sha256').update(token).digest('hex');
  db.prepare('DELETE FROM sessions WHERE expires <= ?').run(Date.now());
  db.prepare('INSERT INTO sessions VALUES (?, ?, ?)').run(hash, member, Date.now() + sessionAge * 1000);
  return sessionCookie(token, sessionAge, secure);
}

const handleTelegram = telegramLogin(telegramConfig, account => transaction(() => {
  let member = db.prepare('SELECT profile FROM telegram_accounts WHERE client_id = ? AND subject = ?')
    .get(telegramConfig.clientId, account.subject)?.profile;
  if (!member) {
    member = randomUUID();
    db.prepare('INSERT INTO profiles (id, name, handle, bio, color, created) VALUES (?, ?, ?, ?, ?, ?)').run(member, account.name, 'author.' + member, '', 'mint', Date.now());
    db.prepare('INSERT INTO telegram_accounts VALUES (?, ?, ?)').run(telegramConfig.clientId, account.subject, member);
  }
  return issueSession(member, telegramConfig.secure);
}));

function memberFor(req) {
  const token = req.headers.cookie?.match(/(?:^|;\s*)cezeos=([a-f0-9]{64})(?:;|$)/)?.[1];
  if (!token) return {};
  const key = createHash('sha256').update(token).digest('hex');
  const session = db.prepare('SELECT member FROM sessions WHERE token = ? AND expires > ?').get(key, Date.now());
  return { member: session?.member, key };
}

function profile(id) {
  const user = db.prepare('SELECT * FROM profiles WHERE id = ?').get(id);
  return user && {...user, aquamarine:ecosystem.view(id).linked};
}

const access = createAccess(db);
const { canRead, getGroup, membership, friendship } = access;
const clientAddress = createAddressing(process.env);
const takeToken = createLimiter();
const media = createMedia(db, data);
// The post service calls these permissions only when handling a request.
const posts = createPosts(db, { access, media, communityRole: (...args) => communities.can(...args) });
const communities = createCommunities(db, { access, posts });
const boards = createBoards(db, { posts, access });
const social = createSocial(db, { posts, access });
const comments = createComments(db, { posts, access, communities });
const discovery = createDiscovery(db, { posts, access });
const runJob = action => () => { try { action(); } catch (error) { console.error(error); } };
setTimeout(runJob(discovery.refresh), 100).unref();
setInterval(runJob(discovery.refresh), 300_000).unref();
setInterval(runJob(discovery.delivery), 10_000).unref();
// Неопубликованные загрузки старше часа удаляются.
media.sweep().catch(console.error);
setInterval(() => media.sweep().catch(console.error), 3600_000).unref();

// Файл post_media доступен тем, кто вправе читать запись; аватар и обложка —
// всем; неопубликованная загрузка — только владельцу.
function mediaReadable(row, member) {
  if (row.post) return canRead(db.prepare('SELECT * FROM posts WHERE id = ?').get(row.post), member);
  if (db.prepare('SELECT 1 FROM profiles WHERE avatar = ? OR cover = ?').get(row.id, row.id)) return true;
  return row.owner === member;
}

function groupSummary(group, member) {
  const size = db.prepare("SELECT count(*) AS n FROM memberships WHERE group_id = ? AND status = 'member'").get(group.id).n;
  const summary = { ...group, tabs: communities.tabs(group), size, membership: member ? membership(member, group.id) : null,
    role: communities.role(group, member) };
  if (group.closed && communities.can(group, member, 'admin')) {
    summary.requests = db.prepare(`SELECT p.* FROM profiles p JOIN memberships m ON p.id = m.member
      WHERE m.group_id = ? AND m.status = 'pending'`).all(group.id);
  }
  return summary;
}

function needMember(member) {
  if (!member) throw problem(401, 'Войдите, чтобы выполнить это действие.');
  return member;
}

function mediaResponse(req, res, bytes, mime) {
  const size = bytes.length;
  const range = req.headers.range;
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Type', mime);
  res.setHeader('Accept-Ranges', 'bytes');
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    const start = match && (match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2])));
    const end = match && (match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1);
    if (!match || (!match[1] && !match[2]) || start >= size || start > end) {
      res.writeHead(416, { 'Content-Range': `bytes */${size}` });
      return res.end();
    }
    res.writeHead(206, { 'Content-Length': end - start + 1, 'Content-Range': `bytes ${start}-${end}/${size}` });
    return res.end(req.method === 'HEAD' ? undefined : bytes.subarray(start, end + 1));
  }
  res.writeHead(200, { 'Content-Length': size });
  res.end(req.method === 'HEAD' ? undefined : bytes);
}

async function api(req, res, url) {
  const method = req.method;
  const path = url.pathname.split('/').slice(2).map(part => { try { return decodeURIComponent(part); } catch { return part; } });
  const [resource, id, action] = path;
  const { member, key } = memberFor(req);
  // CZ-SEC-003: лимит по участнику, для гостей и входа — по адресу клиента.
  const length = req.headers['content-length'];
  const bulky = length === undefined ? req.headers['transfer-encoding'] !== undefined : Number(length) > 65536;
  const kind = limitClass(method, resource, id, action, bulky);
  const wait = takeToken(kind, member && kind !== 'auth' ? 'm:' + member : 'a:' + clientAddress(req));
  if (wait) {
    res.setHeader('Retry-After', String(wait));
    throw problem(429, 'Слишком много запросов. Повторите через ' + wait + ' с.');
  }
  const publicOrigin = req.headers.host === region.host ? region.descriptor.origin : null;
  const providerOrigin = telegramConfig && req.headers.host === telegramConfig.host ? telegramConfig.origin : null;
  const secureSession = publicOrigin?.startsWith('https:') ?? false;
  // CZ-SEC-001: demo sign-in (an account with no login at all) only when the
  // operator turned it on explicitly AND the connection really comes from this
  // machine directly. A request with forwarding headers came through a reverse
  // proxy (Caddy, nginx…) whose own TCP peer is loopback; X-Forwarded-For and
  // similar values are never trusted to name the client. See demo.mjs.
  const demo = demoRequestAllowed(demoAllowed, req);
  if (method === 'GET' && resource === 'auth' && id === 'telegram' && ['start','callback'].includes(action) && path.length === 3) {
    return handleTelegram(req, res, url);
  }
  if (method !== 'GET' && method !== 'HEAD') {
    const origin = req.headers.origin;
    if (origin && origin !== (publicOrigin || `http://${req.headers.host}`)) throw problem(403, 'Недопустимый источник запроса.');
    if (req.headers['sec-fetch-site'] === 'cross-site') throw problem(403, 'Недопустимый источник запроса.');
    if (!(resource === 'uploads' && method === 'PUT') && !req.headers['content-type']?.startsWith('application/json')) throw problem(415, 'Ожидается JSON.');
  }

  if (method === 'GET' && resource === 'regions' && path.length <= 2) {
    if (!id) return json(res, await region.list());
    const remote = await region.feed(id);
    if (!remote) throw problem(404, 'Регион не настроен.');
    if (!remote.available) throw problem(503, 'Регион недоступен или его подпись не прошла проверку.');
    return json(res, remote);
  }
  if (method === 'GET' && resource === 'federation' && id === 'public-feed' && path.length === 2) {
    const posts=db.prepare(`SELECT p.id,p.body,p.title,p.created,CASE WHEN p.as_group = 1 THEN g.name ELSE u.name END AS author
      FROM posts p JOIN profiles u ON u.id=p.author LEFT JOIN groups g ON g.id=p.group_id
      WHERE p.visibility='public' AND (g.id IS NULL OR g.closed=0) ORDER BY p.created DESC LIMIT 30`).all();
    return json(res,region.publicFeed(posts,governance?.publicSummary()));
  }
  if (resource === 'governance') {
    if (!id && method==='GET') {
      if(governance) return json(res,{available:true,local:true,...governance.summary(member)});
      const remote=governanceRegion ? await region.feed(governanceRegion) : null;
      return json(res,{available:Boolean(remote?.available && remote.governance),local:false,home:remote?.origin||null,...remote?.governance});
    }
    if (method==='POST') {
      if(!governance) throw problem(403,'Заявки и голосования принимает общий сервер управления.');
      needMember(member);
      const input=await payload(req);
      if (id==='applications' && !action) return json(res,transaction(()=>governance.apply(member,clean(input.body,2000))),201);
      if (id==='withdraw' && action) return json(res,transaction(()=>governance.withdraw(member,action)));
      if (id==='cases' && !action) return json(res,transaction(()=>governance.propose(member,clean(input.title,140),clean(input.body,4000))),201);
      if (id==='vote-application' && action) return json(res,transaction(()=>governance.vote(member,'application',action,input.approve)));
      if (id==='vote' && action) return json(res,transaction(()=>governance.vote(member,'case',action,input.approve)));
    }
  }
  if (resource==='ecosystem' && id==='aquamarine') {
    if (!action && method==='GET') return json(res,ecosystem.view(member));
    if (method==='POST') {
      needMember(member);
      const input=await payload(req);
      if (action==='start') return json(res,ecosystem.start(member));
      if (action==='finish') return json(res,transaction(()=>ecosystem.finish(member,input.proof)));
      if (action==='unlink') return json(res,transaction(()=>ecosystem.unlink(member)));
      if (action==='grant') return json(res,ecosystem.grant(member,input.challenge));
    }
  }

  if (resource === 'session' && !id && method === 'GET') {
    return json(res, { profile: member ? profile(member) : null, providers: { telegram: Boolean(providerOrigin), aquamarine: false, demo } });
  }
  if (resource === 'session' && id === 'demo' && method === 'POST') {
    if (!demo) throw problem(404, 'Деморежим доступен только локально.');
    if (member) return json(res, { profile: profile(member) });
    const body = await payload(req);
    const name = clean(body.name, 45);
    if (!name) throw problem(400, 'Укажите имя.');
    const user = randomUUID();
    const cookie = transaction(() => {
      db.prepare('INSERT INTO profiles (id, name, handle, bio, color, created) VALUES (?, ?, ?, ?, ?, ?)').run(user, name, 'author.' + user.slice(0, 8), '', 'mint', Date.now());
      return issueSession(user, secureSession);
    });
    res.setHeader('Set-Cookie', cookie);
    return json(res, { profile: profile(user) }, 201);
  }
  if (resource === 'session' && !id && method === 'DELETE') {
    if (key) db.prepare('DELETE FROM sessions WHERE token = ?').run(key);
    res.setHeader('Set-Cookie', sessionCookie('', 0, secureSession));
    return json(res, { profile: null });
  }

  if (resource === 'uploads' && !id && method === 'PUT') {
    needMember(member);
    const release = enterUpload(member);
    try {
      return json(res, await media.receive(req, member, Object.fromEntries(url.searchParams)), 201);
    } finally {
      release();
    }
  }
  if (resource === 'uploads' && id && !action && method === 'DELETE') {
    needMember(member);
    const removed = db.prepare(`DELETE FROM post_media WHERE id = ? AND owner = ? AND post IS NULL
      AND id NOT IN (SELECT avatar FROM profiles WHERE avatar IS NOT NULL)
      AND id NOT IN (SELECT cover FROM profiles WHERE cover IS NOT NULL)
      AND id NOT IN (SELECT preview FROM post_media WHERE preview IS NOT NULL)`).run(id, member).changes;
    if (removed) await media.removeFiles([id]);
    return json(res, { ok: true });
  }
  if (resource === 'm' && id && ['GET', 'HEAD'].includes(method)) {
    const row = db.prepare('SELECT * FROM post_media WHERE id = ?').get(id);
    if (!row || row.kind === 'link' || !mediaReadable(row, member)) throw problem(404, 'Файл недоступен.');
    return media.send(req, res, row);
  }

  if (resource === 'bookmarks' && !id && method === 'GET') {
    needMember(member);
    return json(res, boards.items('saved:' + member, member, { limit: 60 }).posts);
  }

  if (resource === 'boards') {
    if (!id && method === 'GET') {
      const owner = url.searchParams.get('owner');
      const target = owner === 'me' ? needMember(member) : owner;
      if (!target) throw problem(400, 'Укажите владельца.');
      return json(res, boards.list(target, member));
    }
    if (!id && method === 'POST') { needMember(member); return json(res, boards.create(member, await payload(req)), 201); }
    if (id && !action && method === 'GET') {
      return json(res, boards.items(id, member, Object.fromEntries(['cursor', 'limit'].map(name => [name, url.searchParams.get(name) || '']))));
    }
    if (id && !action && method === 'PATCH') { needMember(member); return json(res, boards.update(member, id, await payload(req))); }
    if (id && !action && method === 'DELETE') { needMember(member); return json(res, boards.remove(member, id)); }
    if (id && action === 'items' && method === 'PUT') {
      needMember(member);
      const input = await payload(req);
      if (typeof input.post !== 'string') throw problem(400, 'Укажите запись.');
      return json(res, boards.setItem(member, id, input.post, input.active));
    }
  }

  if (resource === 'blocks' && !id && method === 'GET') {
    needMember(member);
    return json(res, social.blocks(member));
  }

  if (resource === 'posts' && !id && method === 'GET') {
    const filters = Object.fromEntries(['mode', 'kind', 'scope', 'group', 'author', 'q', 'cursor', 'limit']
      .map(name => [name, url.searchParams.get(name) || '']));
    const page = filters.mode === 'popular' ? discovery.popular(member, filters) : posts.list(filters, member);
    if (page.error) throw problem(400, page.error);
    // Тело остаётся массивом (совместимость с уже установленными клиентами),
    // позиция следующей страницы — в заголовке.
    if (page.next) res.setHeader('X-Next-Cursor', page.next);
    return json(res, page.posts);
  }
  if (resource === 'posts' && !id && method === 'POST') {
    needMember(member);
    const length = Number(req.headers['content-length'] ?? Infinity);
    const release = length > largeBody ? enterUpload(member) : null;
    try {
      return json(res, await posts.create(member, await payload(req, legacyBody)), 201);
    } finally {
      release?.();
    }
  }
  if (resource === 'comments' && id) {
    if (action === 'replies' && method === 'GET') {
      return json(res, comments.replies(id, member, Object.fromEntries(url.searchParams)));
    }
    if (!action && method === 'DELETE') {
      return json(res, comments.remove(id, needMember(member)));
    }
    if (['like', 'pin', 'report'].includes(action) && method === 'POST') {
      needMember(member);
      return json(res, comments.change(id, member, action, await payload(req)));
    }
  }
  if ((resource === 'posts' || resource === 'media') && id) {
    const post = db.prepare('SELECT rowid, * FROM posts WHERE id = ?').get(id);
    if (!canRead(post, member)) throw problem(404, 'Публикация недоступна.');
    if (resource === 'media' && ['GET', 'HEAD'].includes(method)) {
      // Адрес до 2.0: /api/media/<запись>. BLOB старой таблицы или первый файл записи.
      const attachment = db.prepare('SELECT bytes FROM attachments WHERE post = ?').get(id);
      if (attachment) return mediaResponse(req, res, attachment.bytes, post.media_mime);
      const file = db.prepare("SELECT * FROM post_media WHERE post = ? AND purpose = 'attachment' AND kind <> 'link' ORDER BY position LIMIT 1").get(id);
      if (!file) throw problem(404, 'Файл недоступен.');
      return media.send(req, res, file);
    }
    if (resource === 'posts' && !action && method === 'GET') return json(res, posts.one(id, member));
    if (resource === 'posts' && action === 'comments' && method === 'GET') {
      const query = Object.fromEntries(url.searchParams);
      if (query.sort !== undefined) return json(res, comments.roots(post, member, query));
      const page = comments.flat(post, member, query);
      if (page.next) res.setHeader('X-Next-Cursor', page.next);
      return json(res, page.items);
    }
    if (resource === 'posts' && action === 'boards' && method === 'GET') {
      needMember(member);
      return json(res, boards.placements(member, id));
    }
    if (resource === 'posts' && method !== 'GET') {
      needMember(member);
      if (action === 'bookmark' && method === 'POST') {
        const { active }=await payload(req);
        if (typeof active!=='boolean') throw problem(400,'Укажите состояние закладки.');
        if (active) db.prepare('INSERT OR IGNORE INTO bookmarks VALUES (?,?,?)').run(member,id,Date.now());
        else db.prepare('DELETE FROM bookmarks WHERE member=? AND post=?').run(member,id);
        return json(res,{bookmarked:active});
      }
      if (action === 'like' && method === 'POST') {
        const input = await payload(req);
        if (input.active === true) db.prepare('INSERT OR IGNORE INTO reactions (member, post, created) VALUES (?, ?, ?)').run(member, id, Date.now());
        if (input.active === false) db.prepare('DELETE FROM reactions WHERE member = ? AND post = ?').run(member, id);
        return json(res, posts.one(id, member));
      }
      if (action === 'repost' && method === 'POST') {
        const result = posts.repost(member, id, await payload(req));
        return json(res, { id: result.id, post: posts.one(result.id, member) }, result.created ? 201 : 200);
      }
      if (action === 'repost' && method === 'DELETE') return json(res, await posts.unrepost(member, id));
      if (action === 'comments' && method === 'POST') {
        return json(res, comments.create(post, member, await payload(req)), 201);
      }
      if (!action && ['PATCH', 'DELETE'].includes(method)) {
        const group = post.group_id && getGroup(post.group_id);
        const moderate = group && communities.can(group, member, 'moderator');
        if (method === 'DELETE') {
          if (post.author !== member && !moderate) throw problem(403, 'Запись может удалить автор или модератор сообщества.');
          await posts.remove(post);
          if (group && moderate) communities.log(group, member, 'post-delete', post.id);
          return json(res, { ok: true });
        }
        const changes = await payload(req);
        if (post.author !== member && !(group && communities.can(group, member, 'admin') &&
            Object.keys(changes).every(key => key === 'pinned') && typeof changes.pinned === 'boolean')) {
          throw problem(403, 'Изменения доступны автору.');
        }
        posts.update(member, post, changes);
        if (group && typeof changes.pinned === 'boolean') communities.log(group, member, 'post-pin', post.id);
        return json(res, { ok: true });
      }
    }
  }

  if (resource === 'export' && !id && method === 'GET') {
    return exportAccount(needMember(member), res);
  }

  if (resource === 'notifications' && !id) {
    needMember(member);
    if (method === 'GET') return json(res, discovery.notifications(member,url.searchParams.get('cursor')));
    if (method === 'POST') {
      db.prepare('UPDATE notifications SET read_at=? WHERE recipient=? AND read_at IS NULL').run(Date.now(),member);
      return json(res, {ok:true});
    }
  }

  if (resource === 'profiles' && !id && method === 'GET') {
    const query = (url.searchParams.get('q') || '').trim().toLocaleLowerCase('ru');
    if (query.length > 100) throw problem(400, 'Слишком длинный запрос.');
    const people = query.length >= 3
      ? db.prepare(`SELECT p.* FROM profiles p JOIN profiles_search s ON s.rowid=p.rowid
          WHERE profiles_search MATCH ? ORDER BY p.name LIMIT 60`).all('"'+query.replaceAll('"','""')+'"')
      : db.prepare(`SELECT * FROM profiles WHERE ?='' OR instr(ru_lower(name), ?) OR instr(ru_lower(handle), ?)
          ORDER BY name LIMIT 60`).all(query,query,query);
    const ids = people.map(person => person.id);
    const list = ids.map(() => '?').join(',');
    const following = new Set(member && ids.length ? db.prepare(`SELECT target FROM follows WHERE member = ? AND target IN (${list})`)
      .all(member, ...ids).map(row => row.target) : []);
    const edges = new Map(member && ids.length ? db.prepare(`SELECT * FROM friendships
      WHERE (requester = ? AND recipient IN (${list})) OR (recipient = ? AND requester IN (${list}))`)
      .all(member, ...ids, member, ...ids).map(edge => [edge.requester === member ? edge.recipient : edge.requester, edge]) : []);
    return json(res, people.map(person => ({
      ...person, following: following.has(person.id), friendship: member ? edges.get(person.id) ?? null : null
    })));
  }
  if (resource === 'profiles' && id) {
    const target = social.view(id, member);
    if (!target) throw problem(404, 'Профиль не найден.');
    if (!action && method === 'GET') return json(res, target);
    if (['followers', 'following'].includes(action) && method === 'GET') {
      const page = social.people(id, action, member, Object.fromEntries(['cursor', 'limit'].map(name => [name, url.searchParams.get(name) || ''])));
      if (page.next) res.setHeader('X-Next-Cursor', page.next);
      return json(res, page.people);
    }
    needMember(member);
    if (!action && method === 'PATCH') {
      if (id !== member) throw problem(403, 'Профиль может изменить только его владелец.');
      return json(res, social.edit(member, await payload(req), media));
    }
    if (action === 'follow' && method === 'POST' && id !== member) return json(res, social.follow(member, id, Boolean((await payload(req)).active)));
    if (action === 'block' && method === 'POST' && id !== member) return json(res, social.block(member, id, (await payload(req)).active === true));
    if (action === 'friend' && method === 'POST' && id !== member) {
      const input = await payload(req);
      const old = friendship(member, id);
      if (!old && input.command === 'request') {
        if (access.blocked(member, id)) throw problem(403, 'Заявка недоступна.');
        db.prepare("INSERT INTO friendships VALUES (?, ?, 'pending')").run(member, id);
      }
      if (old?.recipient === member && old.status === 'pending' && input.command === 'accept') {
        db.prepare("UPDATE friendships SET status = 'accepted' WHERE requester = ? AND recipient = ?").run(id, member);
      }
      if (old && input.command === 'remove') db.prepare('DELETE FROM friendships WHERE requester = ? AND recipient = ?').run(old.requester, old.recipient);
      return json(res, { ok: true });
    }
  }

  if (resource === 'groups' && !id && method === 'GET') {
    const query = url.searchParams.get('q');
    const groups = query===null ? db.prepare('SELECT * FROM groups ORDER BY rowid DESC LIMIT 60').all() : discovery.groups(query, member);
    return json(res, groups.map(group => groupSummary(group, member)));
  }
  if (resource === 'groups' && !id && method === 'POST') {
    needMember(member);
    const input = await payload(req);
    const name = clean(input.name, 65);
    if (!name) throw problem(400, 'Введите название сообщества.');
    const group = randomUUID();
    transaction(() => {
      db.prepare('INSERT INTO groups (id, owner, name, bio, color, closed) VALUES (?, ?, ?, ?, ?, ?)').run(group, member, name, clean(input.bio, 400), 'mint', Number(input.closed === true));
      db.prepare('INSERT INTO memberships (member, group_id) VALUES (?, ?)').run(member, group);
    });
    return json(res, { id: group }, 201);
  }
  if (resource === 'groups' && id) {
    const group = getGroup(id);
    if (!group) throw problem(404, 'Сообщество не найдено.');
    if (!action && method === 'GET') return json(res, groupSummary(group, member));
    const query = Object.fromEntries(url.searchParams);
    if (action === 'members' && method === 'GET') return json(res, communities.members(group, member, query));
    if (action === 'moderation-log' && method === 'GET') return json(res, communities.journal(group, member, query));
    if (['role','ownership','settings'].includes(action) && method === 'POST') {
      needMember(member);
      const input = await payload(req);
      const change = {role:communities.changeRole,ownership:communities.transfer,settings:communities.settings}[action];
      return json(res, change(group, member, input));
    }
    if (action === 'wiki' && method === 'GET') return json(res, wiki.groupView(member, id));
    if (action === 'wiki' && method === 'POST') { const input = await payload(req); return json(res, transaction(() => wiki.groupSettings(member, id, input))); }
    if (action === 'wiki-log' && method === 'GET') return json(res, wiki.groupLog(member, id));
    if (action === 'join' && method === 'POST') {
      needMember(member);
      const input = await payload(req);
      if (input.active) {
        db.prepare('INSERT OR IGNORE INTO memberships (member, group_id, status) VALUES (?, ?, ?)').run(member, id, group.closed ? 'pending' : 'member');
      } else if (group.owner !== member) {
        transaction(() => {
          db.prepare('DELETE FROM memberships WHERE member = ? AND group_id = ?').run(member, id);
          wiki.left(member, id);
        });
      }
      return json(res, groupSummary(group, member));
    }
    if (action === 'members' && method === 'POST') {
      if (!communities.can(group, member, 'admin')) throw problem(403, 'Недостаточно прав в сообществе.');
      const input = await payload(req);
      if (typeof input.member !== 'string') throw problem(400, 'Требуется участник.');
      if (input.accept) {
        db.prepare("UPDATE memberships SET status = 'member' WHERE member = ? AND group_id = ? AND status = 'pending'").run(input.member, id);
      } else {
        db.prepare("DELETE FROM memberships WHERE member = ? AND group_id = ? AND status = 'pending'").run(input.member, id);
      }
      return json(res, groupSummary(group, member));
    }
  }

  // Wiki (wiki.mjs): every right is checked there, on the server.
  if (resource === 'wiki') {
    const sub = path[3];
    if (!id && method === 'GET') return json(res, wiki.list(member, url.searchParams.get('group')));
    if (!id && method === 'POST') { const input = await payload(req); return json(res, transaction(() => wiki.create(member, input)), 201); }
    if (id && !action && method === 'GET') return json(res, wiki.page(member, id));
    if (id && !action && method === 'POST') { const input = await payload(req); return json(res, transaction(() => wiki.edit(member, id, input)), 201); }
    if (action === 'suggest' && method === 'POST') { const input = await payload(req); return json(res, transaction(() => wiki.suggest(member, id, input)), 201); }
    if (action === 'suggestions' && sub && method === 'GET') return json(res, wiki.suggestion(member, id, sub));
    if (action === 'suggestions' && sub && method === 'POST') { const input = await payload(req); return json(res, transaction(() => wiki.decide(member, id, sub, input.accept === true))); }
    if (action === 'history' && method === 'GET') return json(res, wiki.history(member, id, { before: Number(url.searchParams.get('before')) }));
    if (action === 'versions' && sub && method === 'GET') return json(res, wiki.version(member, id, Number(sub)));
    if (action === 'diff' && method === 'GET') return json(res, wiki.diff(member, id, Number(url.searchParams.get('from')), Number(url.searchParams.get('to'))));
    if (action === 'rollback' && method === 'POST') { const input = await payload(req); return json(res, transaction(() => wiki.rollback(member, id, input)), 201); }
    if (action === 'settings' && method === 'POST') { const input = await payload(req); return json(res, transaction(() => wiki.settings(member, id, input))); }
    if (action === 'log' && method === 'GET') return json(res, wiki.log(member, id));
  }
  throw problem(404, 'Запрос не найден.');
}

function staticFile(req, res, url) {
  if (!['GET', 'HEAD'].includes(req.method)) throw problem(405, 'Метод не поддерживается.');
  const pathname = url.pathname === '/' ? '/home.html'
    : ['/socials', '/socials/'].includes(url.pathname) ? '/index.html' : decodeURIComponent(url.pathname);
  const path = resolve(root, '.' + pathname);
  if (!path.startsWith(resolve(root) + sep)) throw problem(404, 'Страница не найдена.');
  const mime = assets[extname(path)];
  const stat = statSync(path, { throwIfNoEntry: false });
  if (!mime || !stat?.isFile()) throw problem(404, 'Файл не найден.');
  res.writeHead(200, { 'Content-Type': mime, 'Content-Length': stat.size, 'Cache-Control': 'no-cache' });
  if (req.method === 'HEAD') return res.end();
  createReadStream(path).on('error', () => res.destroy()).pipe(res);
}

const requestedPort = Number(process.env.CEZEOS_PORT || 4173);
const server = createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' blob:; media-src 'self' blob:; style-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
  try {
    if (!loopbackHost.test(req.headers.host || '') && req.headers.host !== region.host) throw problem(403, 'Используйте адрес этого Региона.');
    const url = new URL(req.url, 'http://localhost');
    if (req.method==='GET' && url.pathname==='/healthz') {
      db.prepare('SELECT 1').get();
      return json(res,{status:'ok',version:release,region:region.descriptor.id});
    }
    if (req.method==='GET' && url.pathname==='/.well-known/cezeos-region.json') return json(res,region.descriptor);
    if (req.method==='GET' && url.pathname==='/.well-known/assetlinks.json' && androidCertificates.length) {
      return json(res,[{relation:['delegate_permission/common.handle_all_urls'],target:{
        namespace:'android_app',package_name:'org.cezeos.app',sha256_cert_fingerprints:androidCertificates
      }}]);
    }
    if (url.pathname.startsWith('/api/')) await api(req, res, url);
    else staticFile(req, res, url);
  } catch (error) {
    if (!error.status) console.error(error);
    // A refused upload is still read (and dropped), so the answer arrives.
    req.resume();
    if (error.retryAfter && !res.headersSent) res.setHeader('Retry-After', String(error.retryAfter));
    if (!res.headersSent) json(res, { error: error.status ? error.message : 'Не удалось выполнить запрос.' }, error.status || 500);
    else res.destroy();
  }
});

const bind = process.env.CEZEOS_BIND || '127.0.0.1';
server.listen(requestedPort, bind, () => console.log(`CeZeOs · http://127.0.0.1:${server.address().port}/`));
let stopping = false;
function shutdown() {
  if (stopping) return;
  stopping = true;
  const deadline = setTimeout(() => server.closeAllConnections(), 8000).unref();
  server.close(() => {
    clearTimeout(deadline);
    db.close();
  });
}
for (const signal of ['SIGTERM','SIGINT']) process.once(signal,shutdown);
