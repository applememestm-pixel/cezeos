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
import { createAquamarineLogin } from './lib/aquamarine-login.mjs';
import { createAccess, decodeCursor, encodeCursor } from './lib/access.mjs';
import { createPosts } from './lib/posts.mjs';
import { createFilateronShare } from './lib/filateron-share.mjs';
import { createMedia } from './lib/media.mjs';
import { createBoards } from './lib/boards.mjs';
import { createAcePages } from './lib/ace-pages.mjs';
import { createAceSync, aceSyncLimit } from './lib/ace-sync.mjs';
import { createAceCatalog, packageLimit } from './lib/ace-catalog.mjs';
import { createCzo } from './lib/czo.mjs';
import { createPassports } from './lib/passports.mjs';
import { createLive } from './lib/live.mjs';
import { createSocial } from './lib/social.mjs';
import { createAddressing, createLimiter, limitClass } from './lib/limits.mjs';
import { assertDemoStartupSafe, demoRequested, demoRequestAllowed } from './demo.mjs';
import { createSanta } from './lib/santa.mjs';
import { createTerraLogin } from './lib/terra-login.mjs';
import { createWiki } from './wiki.mjs';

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
  '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json'
};

mkdirSync(data, { recursive: true });
const region = openRegion(data, process.env);
const db = openStore(resolve(data, 'cezeos.sqlite'));
const governanceHome = process.env.CEZEOS_GOVERNANCE_HOME === '1';
const governanceRegion = process.env.CEZEOS_GOVERNANCE_REGION_ID || null;
if (governanceRegion && (governanceHome || !region.hasPeer(governanceRegion))) {
  throw new Error('Укажите один источник управления: этот сервер или ID известного Региона.');
}
const governance = governanceHome ? createGovernance(db,process.env.CEZEOS_AQUAMARINE_ISSUER) : null;
const ecosystem = createEcosystem(db, region, process.env, governance?.claim);
const passports = createPassports(db, {
  origin: process.env.CEZEOS_ID_ORIGIN, regionOrigin: region.descriptor.origin,
  aquamarineIssuer: ecosystem.view().issuer, problem
});
const czo = createCzo(db);
const filateronShare = createFilateronShare({env:process.env,regionOrigin:region.descriptor.origin,passports,db});
const aceCatalog = createAceCatalog(db);
const aceSync = createAceSync(db);
const acePages = createAcePages(db);
const wiki = createWiki(db, { getGroup: id => getGroup(id), membership: (m, g) => membership(m, g), profile: id => profile(id) });
const santa = createSanta(db, { transaction, problem });
const terraLogin = createTerraLogin(process.env, problem);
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

const live = createLive({ problem, clean, env: process.env });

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

const aquaTelegramEnabled = process.env.CEZEOS_AQUAMARINE_TELEGRAM_BRIDGE === '1';
const handleTelegram = telegramLogin(telegramConfig, async (account, { requireAquamarine }) => {
  const aqua = await ecosystem.telegramAccount(account.telegramId);
  if (requireAquamarine && !aqua) {
    throw Object.assign(new Error('В Aquamarine не найден подтверждённый Telegram.'), { authReason: 'aqua-link-required' });
  }
  return transaction(() => {
    const existing = db.prepare('SELECT profile FROM telegram_accounts WHERE client_id = ? AND subject = ?')
      .get(telegramConfig.clientId, account.subject)?.profile;
    const member = ecosystem.inheritTelegram(existing, aqua, () => {
      const id = randomUUID();
      db.prepare('INSERT INTO profiles (id, name, handle, bio, color, created) VALUES (?, ?, ?, ?, ?, ?)')
        .run(id, account.name, 'author.' + id, '', 'mint', Date.now());
      return id;
    });
    if (!existing) db.prepare('INSERT INTO telegram_accounts VALUES (?, ?, ?)').run(telegramConfig.clientId, account.subject, member);
    if (aqua && !passports.own(member, telegramConfig.origin).passport) {
      passports.save(member, telegramConfig.origin, { name: account.name, bio: '', public: false });
    }
    return issueSession(member, telegramConfig.secure);
  });
});

const aquaLoginOrigin = region.descriptor.origin;
const aquaLoginIssuer = ecosystem.view().issuer;
const aquaBrowserLogin = process.env.CEZEOS_AQUAMARINE_DIRECT_LOGIN === '1' && aquaLoginIssuer && process.env.CEZEOS_ID_ORIGIN === aquaLoginOrigin
  ? createAquamarineLogin({ issuer: aquaLoginIssuer, audience: aquaLoginOrigin, problem,
    authenticate: (challenge, proof) => transaction(() => {
      const member = ecosystem.loginAccount(challenge, proof, handle => {
        const id = randomUUID();
        db.prepare('INSERT INTO profiles (id,name,handle,bio,color,created) VALUES (?,?,?,?,?,?)')
          .run(id, handle, 'author.' + id, '', 'mint', Date.now());
        return id;
      });
      if (!passports.own(member, aquaLoginOrigin).passport) {
        passports.save(member, aquaLoginOrigin, { name: profile(member).name, bio: '', public: false });
      }
      return issueSession(member, true);
    })
  }) : null;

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
const posts = createPosts(db, { access, media, filateronShare });
const boards = createBoards(db, { posts, access });
const social = createSocial(db, { posts, access });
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
  const summary = { ...group, size, membership: member ? membership(member, group.id) : null };
  if (group.closed && member === group.owner) {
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

  if (resource === 'auth' && id === 'aquamarine' && method === 'POST' && path.length === 3) {
    if (!aquaBrowserLogin || publicOrigin !== aquaLoginOrigin) throw problem(404, 'Вход через Aquamarine недоступен.');
    if (action === 'start') {
      const { cookie, details } = aquaBrowserLogin.start();
      res.setHeader('Set-Cookie', cookie);
      return json(res, details);
    }
    if (action === 'finish') {
      const { proof } = await payload(req, 9000);
      res.setHeader('Set-Cookie', aquaBrowserLogin.finish(req.headers.cookie, proof));
      return json(res, { authenticated: true });
    }
  }
  if (terraLogin && resource === 'auth' && id === 'terra' && path.length === 3) {
    if (method === 'GET' && action === 'authorize') {
      const account = member && profile(member);
      return terraLogin.authorize(res, url.searchParams.get('state'), account && { id: account.id, name: account.name });
    }
    if (method === 'POST' && action === 'exchange') {
      return json(res, terraLogin.exchange(req.headers.authorization, await payload(req, 2048)));
    }
  }
  if (resource === 'santa' && path.length <= 3) {
    needMember(member);
    const input = method === 'POST' ? await payload(req, 8192) : {};
    return json(res, santa(member, method, id, action, input));
  }

  if (resource === 'live' && path.length <= 3) {
    const input = method === 'POST' ? await payload(req) : {};
    return json(res, live({ method, id, action, member, input, ticket: input.ticket }));
  }
  if (method === 'GET' && resource === 'regions' && path.length <= 2) {
    if (!id) return json(res, await region.list());
    const remote = await region.feed(id);
    if (!remote) throw problem(404, 'Регион не настроен.');
    if (!remote.available) throw problem(503, 'Регион недоступен или его подпись не прошла проверку.');
    return json(res, remote);
  }
  if (method === 'GET' && resource === 'federation' && id === 'public-feed' && path.length === 2) {
    const posts=db.prepare(`SELECT p.id,p.body,p.title,p.created,u.name AS author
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
  if (resource === 'ace-sync' && !id && path.length === 1) {
    needMember(member);
    if (method === 'GET') return json(res, aceSync.get(member));
    if (method === 'PUT' || method === 'DELETE') {
      const input = await payload(req, method === 'PUT' ? aceSyncLimit : 1024);
      if (method === 'PUT' && !input.encrypted) throw problem(400, 'Требуется зашифрованный пакет оформления.');
      return json(res, aceSync.set(member, input.revision, method === 'DELETE' ? null : input.encrypted));
    }
  }
  if (resource === 'ace-catalog' && path.length <= 3) {
    if (!id && method === 'GET') return json(res, aceCatalog.list(
      clean(url.searchParams.get('q'), 100), clean(url.searchParams.get('category'), 32),
      member, url.searchParams.get('favorites') === '1', url.searchParams.get('sort') ?? 'new',
      clean(url.searchParams.get('author'), 80), url.searchParams.get('updates') === '1'));
    if (id && action === 'history' && method === 'GET') return json(res, aceCatalog.history(id));
    if (id && action === 'releases' && method === 'POST') {
      needMember(member);
      if (!passports.own(member, publicOrigin).eligible) throw problem(403, 'Подтвердите аккаунт Aquamarine на официальном сервере.');
      const input = await payload(req, Math.ceil(packageLimit / 3) * 4 + 8192);
      return json(res, await aceCatalog.submitRelease(id, member, input), 201);
    }
    if (id && action && method === 'POST') {
      needMember(member);
      const input = await payload(req, 2048);
      return json(res, aceCatalog.feedback(id, member, action, input.value));
    }
    if (id === 'mine' && !action && method === 'GET') {
      needMember(member);
      return json(res, aceCatalog.owned(member));
    }
    if (id && !action && method === 'GET') {
      const versionParam = url.searchParams.get('version');
      if (versionParam !== null && !/^(?:[1-9]|1[0-9]|20)$/.test(versionParam)) throw problem(400, 'Некорректная версия темы.');
      const file = aceCatalog.package(id, false, versionParam === null ? undefined : Number(versionParam));
      if (!file) throw problem(404, 'Тема недоступна.');
      res.writeHead(200, {
        'Content-Type': 'application/zip',
        'Content-Length': file.length,
        'Content-Disposition': 'attachment; filename="theme.aqtheme"',
        'Cache-Control': 'no-store'
      });
      return res.end(file);
    }
    if (!id && method === 'POST') {
      needMember(member);
      if (!passports.own(member, publicOrigin).eligible) throw problem(403, 'Подтвердите аккаунт Aquamarine на официальном сервере.');
      const input = await payload(req, Math.ceil(packageLimit / 3) * 4 + 1024);
      return json(res, await aceCatalog.submit(member, profile(member).name, input), 201);
    }
  }
  if (resource === 'ace-entitlements' && !id && path.length === 1 && method === 'POST') {
    const input = await payload(req, 12288);
    const subject = ecosystem.entitlementSubject(input.proof, publicOrigin);
    const account = subject.member ? passports.own(subject.member, publicOrigin).passport : null;
    const rights = account ? czo.entitlementSnapshot(account.id) : { owned: [], frame: null };
    return json(res, region.cosmeticGrant({
      iss: publicOrigin, aud: subject.audience, sub: subject.subject, nonce: subject.nonce,
      scope: subject.scope, exp: Date.now() + 30000, linked: Boolean(account), ...rights,
      ...(subject.scope === 'ace.entitlements.read' && { premiumUntil: account ? czo.premiumUntil(account.id) : null })
    }));
  }
  if (resource === 'cosmetics' && path.length <= 2) {
    needMember(member);
    const passport = passports.own(member, publicOrigin).passport;
    if (!passport) throw problem(403, 'Сначала выпустите паспорт CeZeOs ID.');
    if (!id && method === 'GET') return json(res, czo.cosmetics(passport.id));
    if (method === 'POST' && ['purchase', 'equip'].includes(id)) {
      const input = await payload(req, 2048);
      const current = passports.own(member, publicOrigin).passport;
      if (!current || current.id !== passport.id) throw problem(403, 'Паспорт недоступен.');
      return json(res, czo[id](current.id, input.sku));
    }
  }
  if (resource === 'passports' && path.length <= 2) {
    if (!id && method === 'GET') {
      const own = passports.own(member, publicOrigin);
      return json(res, own.passport ? { ...own, czo: czo.balance(own.passport.id), premiumUntil: czo.premiumUntil(own.passport.id),
        ...(filateronShare && { filateronHosts: filateronShare.enrollmentHosts(member, publicOrigin) }) } : own);
    }
    if (!id && method === 'POST') {
      needMember(member);
      const input = await payload(req);
      return json(res, transaction(() => passports.save(member, publicOrigin, input)));
    }
    if (id && method === 'GET') {
      const passport = passports.get(id, publicOrigin);
      if (!passport) throw problem(404, 'Паспорт недоступен.');
      const frame = czo.passportFrame(passport.id);
      return json(res, frame ? { ...passport, frame } : passport);
    }
  }
  if (resource==='ecosystem' && id==='aquamarine') {
    if (!action && method==='GET') return json(res,ecosystem.view(member));
    if (method==='POST') {
      needMember(member);
      const input=await payload(req);
      if (action==='start') return json(res,ecosystem.start(member));
      if (action==='finish') return json(res,transaction(()=>ecosystem.finish(member,input.proof)));
      if (action==='unlink') return json(res,transaction(()=>{
        passports.hideFor(member);
        return ecosystem.unlink(member);
      }));
      if (action==='grant') return json(res,ecosystem.grant(member,input.challenge));
    }
  }
  if (resource === 'ecosystem-v1' && id === 'profile-copy' && path.length === 3 && method === 'POST') {
    needMember(member);
    const input = await payload(req, 12288);
    if (action === 'start') return json(res, ecosystem.startProfileCopy(member));
    if (action === 'preview') return json(res, ecosystem.previewProfileCopy(member, input.proof));
    if (action === 'apply') return json(res, transaction(() => ecosystem.applyProfileCopy(member, input.proof, input.fields)));
  }
  if (resource === 'ecosystem-v1' && id === 'community' && path.length >= 3 && path.length <= 4) {
    needMember(member);
    if (path.length === 3 && method === 'GET') return json(res, ecosystem.communityBinding(member, action));
    if (path.length === 3 && method === 'DELETE') {
      return json(res, transaction(() => ecosystem.removeCommunityBinding(member, action)));
    }
    if (path.length === 4 && method === 'POST') {
      const input = await payload(req, 12288);
      if (path[3] === 'start') return json(res, transaction(() => ecosystem.startCommunityBinding(member, action, input.community)));
      if (path[3] === 'finish') return json(res, transaction(() => ecosystem.finishCommunityBinding(member, action, input.proof)));
      if (path[3] === 'crosspost') return json(res, ecosystem.prepareCrosspost(member, action));
    }
  }
  if (resource === 'ecosystem-v1' && id === 'crosspost' && path.length === 2 && method === 'POST') {
    const input = await payload(req, 32768);
    const result = transaction(() => ecosystem.publishCrosspost(input.proof, input.body, publicOrigin, posts.createCrosspost));
    return json(res, result, result.created ? 201 : 200);
  }
  if (resource === 'filateron-hosts' && path.length <= 2) {
    needMember(member);
    if (!filateronShare) throw problem(404, 'Filateron пока не подключён.');
    if (method === 'GET' && !id) return json(res, filateronShare.enrollmentHosts(member, publicOrigin));
    if (method === 'POST' && ['challenge', 'connect'].includes(id)) {
      const input = await payload(req, 4096);
      if (id === 'challenge') return json(res, { challenge: filateronShare.startEnrollment(member, publicOrigin, input.origin) });
      return json(res, filateronShare.completeEnrollment(member, publicOrigin, input.origin, input.signature));
    }
  }
  if (resource === 'ecosystem-v1' && id === 'share' && path.length === 2 && method === 'POST') {
    needMember(member);
    if (!filateronShare) throw problem(503, 'Filateron Share пока не подключён.');
    return json(res, filateronShare(member, publicOrigin, await payload(req, 8192)));
  }
  if (resource === 'ecosystem-v1' && id === 'share' && action === 'verify' && path.length === 3 && method === 'POST') {
    if (!filateronShare) throw problem(503, 'Filateron Share пока не подключён.');
    const input = await payload(req, 12288);
    const subject = ecosystem.shareSubject(input.request, publicOrigin);
    if (!subject.member) throw problem(403, 'Сначала подключите CeZeOs ID.');
    const share = filateronShare(subject.member, publicOrigin, { proof: input.proof });
    const proof = region.shareReceipt({ iss: publicOrigin, aud: subject.audience, sub: subject.subject,
      nonce: subject.nonce, scope: subject.scope, exp: Date.now() + 30000, url: share.url, resourceId: share.resourceId });
    return json(res, { proof });
  }

  if (resource === 'account' && id === 'id' && path.length === 2 && method === 'GET') {
    needMember(member);
    return json(res, { id: member });
  }
  if (resource === 'session' && !id && method === 'GET') {
    return json(res, { profile: member ? profile(member) : null, providers: {
      telegram: Boolean(providerOrigin), aquamarine: Boolean(aquaBrowserLogin && publicOrigin === aquaLoginOrigin),
      aquamarineTelegram: Boolean(providerOrigin && aquaTelegramEnabled), demo,
      ...(filateronShare && publicOrigin === region.descriptor.origin && { filateronShare: true })
    } });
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
    return json(res, await media.receive(req, member, Object.fromEntries(url.searchParams)), 201);
  }
  if (resource === 'uploads' && id && method === 'DELETE') {
    needMember(member);
    // Только свой неопубликованный файл, на который ничто не ссылается.
    const gone = db.prepare(`DELETE FROM post_media WHERE id = ? AND owner = ? AND post IS NULL
      AND id NOT IN (SELECT avatar FROM profiles WHERE avatar IS NOT NULL) AND id NOT IN (SELECT cover FROM profiles WHERE cover IS NOT NULL)`).run(id, member).changes;
    if (!gone) throw problem(404, 'Файл не найден.');
    await media.removeFiles([id]);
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
    const page = posts.list(filters, member);
    if (page.error) throw problem(400, page.error);
    // Тело остаётся массивом (совместимость с уже установленными клиентами),
    // позиция следующей страницы — в заголовке.
    if (page.next) res.setHeader('X-Next-Cursor', page.next);
    return json(res, page.posts);
  }
  if (resource === 'posts' && !id && method === 'POST') {
    needMember(member);
    return json(res, await posts.create(member, await payload(req, legacyBody), publicOrigin), 201);
  }
  if (resource === 'comments' && id && method === 'DELETE') {
    needMember(member);
    const comment = db.prepare('SELECT * FROM comments WHERE id = ?').get(id);
    const parent = comment && db.prepare('SELECT * FROM posts WHERE id = ?').get(comment.post);
    if (!comment || !canRead(parent, member)) throw problem(404, 'Комментарий не найден.');
    if (comment.author !== member && parent.author !== member) throw problem(403, 'Удалить комментарий может его автор или автор записи.');
    db.prepare('DELETE FROM comments WHERE id = ?').run(id);
    return json(res, { ok: true });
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
      const cursor = decodeCursor(url.searchParams.get('cursor'));
      if (cursor === undefined) throw problem(400, 'Некорректный курсор.');
      const limit = Math.min(50, Math.max(1, Number.parseInt(url.searchParams.get('limit'), 10) || 20));
      const rows = db.prepare(`SELECT * FROM comments WHERE post = :post ${cursor ? 'AND (created > :c OR (created = :c AND id > :i))' : ''}
        ORDER BY created, id LIMIT ${limit + 1}`).all({ post: id, ...(cursor ? { c: cursor.created, i: cursor.id } : {}) });
      const page = rows.slice(0, limit);
      const authors = posts.profiles([...new Set(page.map(comment => comment.author))]);
      if (rows.length > limit) res.setHeader('X-Next-Cursor', encodeCursor(page.at(-1)));
      return json(res, page.map(comment => ({ ...comment, profile: authors.get(comment.author) })));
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
        const body = clean((await payload(req)).body, 1000);
        if (!body) throw problem(400, 'Введите комментарий.');
        const comment = randomUUID();
        db.prepare('INSERT INTO comments VALUES (?, ?, ?, ?, ?)').run(comment, id, member, body, Date.now());
        return json(res, { ok: true, id: comment }, 201);
      }
      if (!action && ['PATCH', 'DELETE'].includes(method)) {
        if (post.author !== member) throw problem(403, 'Изменения доступны автору.');
        if (method === 'DELETE') await posts.remove(post);
        else posts.update(member, post, await payload(req));
        return json(res, { ok: true });
      }
    }
  }

  if (resource === 'profiles' && !id && method === 'GET') {
    // CZ-PERF-002: фильтр и LIMIT в SQL, отметки участника — пакетно.
    const query = (url.searchParams.get('q') || '').toLocaleLowerCase('ru');
    if (query.length > 100) throw problem(400, 'Слишком длинный запрос.');
    const people = db.prepare(`SELECT * FROM profiles
      WHERE :q = '' OR instr(ru_lower(name), :q) > 0 OR instr(ru_lower(handle), :q) > 0
      ORDER BY name LIMIT 60`).all({ q: query });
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
    if (!action && method === 'GET') {
      const theme = acePages.get('profile', id);
      return json(res, { ...target, passportId: passports.profileId(id, publicOrigin), ...(theme && { aceTheme: theme }) });
    }
    if (action === 'appearance' && method === 'PUT' && path.length === 3) {
      needMember(member);
      if (id !== member) throw problem(403, 'Оформление может менять только владелец профиля.');
      const input = await payload(req, 8192);
      return json(res, acePages.set('profile', id, input.theme));
    }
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
    return json(res, db.prepare('SELECT * FROM groups ORDER BY rowid DESC LIMIT 60').all().map(group => groupSummary(group, member)));
  }
  if (resource === 'groups' && !id && method === 'POST') {
    needMember(member);
    const input = await payload(req);
    const name = clean(input.name, 65);
    if (!name) throw problem(400, 'Введите название сообщества.');
    const group = randomUUID();
    transaction(() => {
      db.prepare('INSERT INTO groups VALUES (?, ?, ?, ?, ?, ?)').run(group, member, name, clean(input.bio, 400), 'mint', Number(input.closed === true));
      db.prepare('INSERT INTO memberships (member, group_id) VALUES (?, ?)').run(member, group);
    });
    return json(res, { id: group }, 201);
  }
  if (resource === 'groups' && id) {
    const group = getGroup(id);
    if (!group) throw problem(404, 'Сообщество не найдено.');
    if (!action && method === 'GET') {
      const summary = groupSummary(group, member);
      const theme = !group.closed || summary.membership === 'member' || member === group.owner ? acePages.get('group', id) : null;
      return json(res, theme ? { ...summary, aceTheme: theme } : summary);
    }
    if (action === 'appearance' && method === 'PUT' && path.length === 3) {
      needMember(member);
      if (member !== group.owner) throw problem(403, 'Оформление может менять только владелец сообщества.');
      const input = await payload(req, 8192);
      return json(res, acePages.set('group', id, input.theme));
    }
    if (action === 'wiki' && method === 'GET') return json(res, wiki.groupView(member, id));
    if (action === 'wiki' && method === 'POST') { const input = await payload(req); return json(res, transaction(() => wiki.groupSettings(member, id, input))); }
    if (action === 'wiki-log' && method === 'GET') return json(res, wiki.groupLog(member, id));
    if (action === 'join' && method === 'POST') {
      needMember(member);
      const input = await payload(req);
      if (input.active) {
        db.prepare('INSERT OR IGNORE INTO memberships VALUES (?, ?, ?)').run(member, id, group.closed ? 'pending' : 'member');
      } else if (group.owner !== member) {
        transaction(() => {
          db.prepare('DELETE FROM memberships WHERE member = ? AND group_id = ?').run(member, id);
          wiki.left(member, id);
        });
      }
      return json(res, groupSummary(group, member));
    }
    if (action === 'members' && method === 'POST' && member === group.owner) {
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
    : ['/socials', '/socials/'].includes(url.pathname) ? '/index.html'
    : ['/santa', '/santa/'].includes(url.pathname) ? '/santa.html'
    : decodeURIComponent(url.pathname);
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
  res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' blob:; media-src 'self' blob:" + (filateronShare ? " " + filateronShare.origins.join(" ") : "") + "; style-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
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
