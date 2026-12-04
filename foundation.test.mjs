// Этап 0.5: миграции, единое правило видимости, лента с курсором,
// поиск в SQL, закрепление в сообществах, адрес клиента и лимиты.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { migrate, latestVersion, schemaVersion } from './db/migrations.mjs';
import { openStore } from './store.mjs';
import { createAccess, visibleSql, decodeCursor, encodeCursor } from './lib/access.mjs';
import { createAddressing, createLimiter, trustedProxies, limitClass } from './lib/limits.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const clean = { CEZEOS_ALLOW_DEMO: '', CEZEOS_SAMPLE_DATA: '', NODE_ENV: '', CEZEOS_BIND: '', CEZEOS_PUBLIC_ORIGIN: '',
  CEZEOS_TELEGRAM_CLIENT_ID: '', CEZEOS_TELEGRAM_CLIENT_SECRET: '', CEZEOS_TRUSTED_PROXIES: '' };

async function start(env = {}) {
  const directory = await mkdtemp(resolve(root, 'data-test-'));
  const server = spawn(process.execPath, ['server.mjs'], {
    cwd: root, env: { ...process.env, ...clean, CEZEOS_ALLOW_DEMO: '1', ...env, CEZEOS_DATA_DIR: directory, CEZEOS_PORT: '0' }
  });
  let stderr = '';
  server.stderr.on('data', chunk => { stderr += chunk; });
  const failed = once(server, 'exit').then(([code]) => { throw new Error('exit ' + code + '\n' + stderr); });
  const received = once(server.stdout, 'data').then(([chunk]) => String(chunk).match(/http:\/\/127\.0\.0\.1:\d+\//)?.[0]);
  const url = await Promise.race([received, failed]);
  return {
    url, directory,
    async stop() { const exited = once(server, 'exit'); server.kill(); await exited; await rm(directory, { recursive: true, force: true }); }
  };
}

function client(base) {
  async function call(cookie, path, method = 'GET', body, headers = {}) {
    const response = await fetch(base + 'api/' + path, {
      method, headers: { 'Content-Type': 'application/json', ...(cookie ? { cookie } : {}), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    return { status: response.status, data: await response.json(), next: response.headers.get('x-next-cursor'), headers: response.headers };
  }
  async function user(name) {
    const r = await fetch(base + 'api/session/demo', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }) });
    const { profile } = await r.json();
    return { cookie: r.headers.get('set-cookie').split(';')[0], id: profile.id };
  }
  return { call, user };
}

// ---------- Миграции ----------

function legacyDatabase(file) {
  // Схема v0.2 (до миграций): user_version = 0, без индексов и поиска.
  const db = new DatabaseSync(file);
  db.exec(`
    CREATE TABLE profiles (id TEXT PRIMARY KEY, name TEXT NOT NULL, handle TEXT NOT NULL UNIQUE, bio TEXT NOT NULL DEFAULT '', color TEXT NOT NULL);
    CREATE TABLE sessions (token TEXT PRIMARY KEY, member TEXT NOT NULL REFERENCES profiles, expires INTEGER NOT NULL);
    CREATE TABLE groups (id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES profiles, name TEXT NOT NULL, bio TEXT NOT NULL, color TEXT NOT NULL, closed INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE memberships (member TEXT REFERENCES profiles, group_id TEXT REFERENCES groups, status TEXT NOT NULL DEFAULT 'member', PRIMARY KEY (member, group_id));
    CREATE TABLE follows (member TEXT REFERENCES profiles, target TEXT REFERENCES profiles, PRIMARY KEY (member, target));
    CREATE TABLE friendships (requester TEXT REFERENCES profiles, recipient TEXT REFERENCES profiles, status TEXT NOT NULL, PRIMARY KEY (requester, recipient));
    CREATE TABLE posts (id TEXT PRIMARY KEY, author TEXT NOT NULL REFERENCES profiles, group_id TEXT REFERENCES groups,
      body TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'text', title TEXT NOT NULL DEFAULT '', credit TEXT NOT NULL DEFAULT '',
      work_type TEXT NOT NULL DEFAULT 'Оригинал', media_path TEXT, media_mime TEXT, visibility TEXT NOT NULL DEFAULT 'public',
      created INTEGER NOT NULL, pinned INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE reactions (member TEXT REFERENCES profiles, post TEXT REFERENCES posts ON DELETE CASCADE, PRIMARY KEY (member, post));
    CREATE TABLE bookmarks (member TEXT NOT NULL REFERENCES profiles, post TEXT NOT NULL REFERENCES posts ON DELETE CASCADE, saved INTEGER NOT NULL, PRIMARY KEY (member,post));
    CREATE TABLE comments (id TEXT PRIMARY KEY, post TEXT REFERENCES posts ON DELETE CASCADE, author TEXT REFERENCES profiles, body TEXT NOT NULL, created INTEGER NOT NULL);
    INSERT INTO profiles VALUES ('a', 'Аня', 'anna', '', 'mint');
    INSERT INTO posts (id, author, body, title, created) VALUES ('old-1', 'a', 'Старая ЗАПИСЬ про Эмбиент', '', 1);
  `);
  return db;
}

test('migrations upgrade a v0.2 database, are idempotent and refuse a newer schema', async () => {
  const directory = await mkdtemp(resolve(root, 'data-test-migrate-'));
  let db;
  try {
    db = legacyDatabase(resolve(directory, 'old.sqlite'));
    assert.equal(schemaVersion(db), 0);
    assert.deepEqual(migrate(db), Array.from({ length: latestVersion }, (_, index) => index + 1));
    assert.equal(schemaVersion(db), latestVersion);
    assert.deepEqual(migrate(db), [], 'second run changes nothing');
    const hits = db.prepare(`SELECT p.id FROM posts p WHERE p.rowid IN (SELECT rowid FROM posts_search WHERE posts_search MATCH '"эмбиент"')`).all();
    assert.deepEqual(hits.map(row => row.id), ['old-1'], 'existing posts are indexed for search');
    assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'posts_author_created'").get());
    assert.equal(db.prepare('SELECT count(*) AS n FROM posts').get().n, 1, 'data kept');
    db.exec('PRAGMA user_version = 999');
    assert.throws(() => migrate(db), /новее/);
  } finally {
    try { db.close(); } catch {}
    await rm(directory, { recursive: true, force: true });
  }
});

test('search index follows inserts, edits and deletes', async () => {
  const directory = await mkdtemp(resolve(root, 'data-test-migrate-'));
  try {
    const db = openStore(resolve(directory, 'cezeos.sqlite'));
    const find = text => db.prepare(`SELECT id FROM posts WHERE rowid IN (SELECT rowid FROM posts_search WHERE posts_search MATCH ?)`)
      .all('"' + text + '"').map(row => row.id);
    db.exec(`INSERT INTO profiles (id, name, handle, bio, color) VALUES ('a', 'A', 'a', '', 'mint');
      INSERT INTO posts (id, author, body, created) VALUES ('p', 'a', 'первый текст', 1)`);
    assert.deepEqual(find('первый'), ['p']);
    db.exec(`UPDATE posts SET body = 'второй текст' WHERE id = 'p'`);
    assert.deepEqual(find('первый'), []);
    assert.deepEqual(find('ВТОРОЙ'), ['p']);
    db.exec(`DELETE FROM posts WHERE id = 'p'`);
    assert.deepEqual(find('второй'), []);
    db.close();
  } finally { await rm(directory, { recursive: true, force: true }); }
});

// ---------- Видимость: SQL и canRead совпадают ----------

test('SQL visibility predicate matches canRead for every post and viewer', async () => {
  const directory = await mkdtemp(resolve(root, 'data-test-access-'));
  try {
    const db = openStore(resolve(directory, 'cezeos.sqlite'));
    const people = ['u0', 'u1', 'u2', 'u3', 'u4'];
    for (const id of people) db.prepare('INSERT INTO profiles (id, name, handle, bio, color) VALUES (?, ?, ?, ?, ?)').run(id, id, id, '', 'mint');
    db.exec(`INSERT INTO groups (id, owner, name, bio, color, closed) VALUES ('open', 'u0', 'o', '', 'mint', 0), ('closed', 'u1', 'c', '', 'mint', 1);
      INSERT INTO memberships (member, group_id, status) VALUES ('u1', 'closed', 'member'), ('u2', 'closed', 'pending'), ('u3', 'open', 'member');
      INSERT INTO friendships VALUES ('u0', 'u1', 'accepted'), ('u2', 'u0', 'accepted'), ('u3', 'u4', 'pending');`);
    let n = 0;
    for (const author of people) for (const group of [null, 'open', 'closed', 'missing'])
      for (const visibility of ['public', 'members', 'friends', 'private']) {
        db.prepare('INSERT INTO posts (id, author, group_id, body, visibility, created) VALUES (?, ?, ?, ?, ?, ?)')
          .run('p' + n, author, group === 'missing' ? null : group, 'x', visibility, n++);
      }
    db.exec('PRAGMA foreign_keys = OFF');
    db.prepare("UPDATE posts SET group_id = 'ghost' WHERE id = 'p3'").run();
    // Удалённые записи не видны никому, блокировка скрывает записи в обе стороны.
    db.prepare("UPDATE posts SET deleted = 1 WHERE id IN ('p0', 'p20')").run();
    db.exec("INSERT INTO blocks (member, target, created) VALUES ('u0', 'u3', 1), ('u4', 'u1', 1)");
    const { canRead } = createAccess(db);
    const visible = db.prepare(`SELECT p.id FROM posts p WHERE ${visibleSql('p')}`);
    const posts = db.prepare('SELECT * FROM posts').all();
    for (const viewer of [null, ...people]) {
      const sql = new Set(visible.all({ viewer }).map(row => row.id));
      for (const post of posts) {
        assert.equal(sql.has(post.id), canRead(post, viewer ?? undefined), `${post.id} for ${viewer}`);
      }
    }
    db.close();
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('cursor encoding round-trips and rejects garbage', () => {
  assert.deepEqual(decodeCursor(encodeCursor({ created: 1700000000000, id: 'a-b:c' })), { created: 1700000000000, id: 'a-b:c' });
  assert.equal(decodeCursor(''), null);
  for (const bad of ['%%%', Buffer.from('x:y').toString('base64url'), Buffer.from(':id').toString('base64url'), 'a'.repeat(300)]) {
    assert.equal(decodeCursor(bad), undefined, bad);
  }
});

// ---------- API ----------

test('feed pages by cursor without gaps or duplicates and hides private posts', async () => {
  const s = await start();
  try {
    const { call, user } = client(s.url);
    const author = await user('Автор'), reader = await user('Читатель');
    const ids = [];
    for (let i = 0; i < 7; i++) ids.push((await call(author.cookie, 'posts', 'POST', { body: 'запись ' + i })).data.id);
    await call(author.cookie, 'posts', 'POST', { body: 'секрет', visibility: 'private' });
    const seen = [];
    let cursor = '', pages = 0;
    do {
      // Деморежим добавляет демозаписи — смотрим ленту одного автора.
      const page = await call(reader.cookie, 'posts?limit=3&author=' + author.id + (cursor ? '&cursor=' + cursor : ''));
      assert.equal(page.status, 200);
      seen.push(...page.data.map(post => post.id));
      cursor = page.next;
      pages++;
    } while (cursor && pages < 10);
    assert.deepEqual(seen, [...ids].reverse(), 'newest first, every post once, private one hidden');
    assert.equal(pages, 3);
    assert.equal((await call(reader.cookie, 'posts?cursor=%25%25')).status, 400);
    const own = await call(author.cookie, 'posts?author=' + author.id);
    assert.equal(own.data.length, 8, 'author sees own private post');
  } finally { await s.stop(); }
});

test('post and profile search runs in SQL, Cyrillic case-insensitive, short queries too', async () => {
  const s = await start();
  try {
    const { call, user } = client(s.url);
    const author = await user('Зарисовка Север');
    await call(author.cookie, 'posts', 'POST', { body: 'Полевые записи у МОРЯ' });
    await call(author.cookie, 'posts', 'POST', { body: 'Только для меня: море', visibility: 'private' });
    const other = await user('Посторонний');
    const hits = await call(other.cookie, 'posts?q=' + encodeURIComponent('полевые'));
    assert.deepEqual(hits.data.map(post => post.body), ['Полевые записи у МОРЯ']);
    const sea = await call(other.cookie, 'posts?q=' + encodeURIComponent('море'));
    assert.equal(sea.data.length, 0, 'private post is not found by others');
    const short = await call(other.cookie, 'posts?author=' + author.id + '&q=' + encodeURIComponent('мо'));
    assert.deepEqual(short.data.map(post => post.body), ['Полевые записи у МОРЯ'], 'two letters use the fallback');
    const people = await call(other.cookie, 'profiles?q=' + encodeURIComponent('СЕВЕР'));
    assert.deepEqual(people.data.map(person => person.name), ['Зарисовка Север']);
    assert.equal(people.data[0].following, false);
    await call(other.cookie, 'profiles/' + author.id + '/follow', 'POST', { active: true });
    assert.equal((await call(other.cookie, 'profiles?q=' + encodeURIComponent('север'))).data[0].following, true);
    assert.equal((await call(other.cookie, 'posts?q=' + 'x'.repeat(101))).status, 400);
  } finally { await s.stop(); }
});

test('CZ-GRP-001: only the community owner pins on the community wall', async () => {
  const s = await start();
  try {
    const { call, user } = client(s.url);
    const owner = await user('Владелец'), member = await user('Участник');
    const group = (await call(owner.cookie, 'groups', 'POST', { name: 'Сообщество' })).data.id;
    await call(member.cookie, 'groups/' + group + '/join', 'POST', { active: true });
    const ownerPost = (await call(owner.cookie, 'posts', 'POST', { body: 'от владельца', group })).data.id;
    const spam = (await call(member.cookie, 'posts', 'POST', { body: 'спам', group })).data.id;
    await call(member.cookie, 'posts', 'POST', { body: 'новее', group });
    assert.equal((await call(member.cookie, 'posts/' + spam, 'PATCH', { pinned: true })).status, 403);
    assert.equal((await call(member.cookie, 'posts/' + spam, 'PATCH', { body: 'правка' })).status, 200, 'text edits still work');
    // Закрепление, оставшееся в старой базе, на стене не действует.
    const db = new DatabaseSync(resolve(s.directory, 'cezeos.sqlite'));
    db.prepare('UPDATE posts SET pinned = 1 WHERE id = ?').run(spam);
    db.close();
    assert.equal((await call(owner.cookie, 'posts?group=' + group)).data[0].body, 'новее', 'legacy member pin ignored');
    assert.equal((await call(owner.cookie, 'posts/' + ownerPost, 'PATCH', { pinned: true })).status, 200);
    const wall = (await call(member.cookie, 'posts?group=' + group)).data;
    assert.deepEqual(wall.map(post => post.body), ['от владельца', 'новее', 'правка']);
    const ownerWall = (await call(owner.cookie, 'posts?author=' + owner.id)).data;
    assert.equal(ownerWall[0].body, 'от владельца', 'still listed on the author wall');
  } finally { await s.stop(); }
});

// ---------- Адрес клиента и лимиты ----------

test('trusted proxy list: CIDR, IPv6, "private", mapped IPv4', () => {
  const trusted = trustedProxies('10.1.0.0/16, 2001:db8::/32, 192.0.2.7');
  assert.equal(trusted('10.1.200.3'), true);
  assert.equal(trusted('10.2.0.1'), false);
  assert.equal(trusted('::ffff:192.0.2.7'), true);
  assert.equal(trusted('2001:db8:1::5'), true);
  assert.equal(trusted('2001:db9::5'), false);
  const local = trustedProxies('private');
  for (const address of ['127.0.0.1', '::1', '172.18.0.4', '192.168.1.1', 'fd00::1']) assert.equal(local(address), true, address);
  for (const address of ['8.8.8.8', '172.32.0.1', '2001:db8::1']) assert.equal(local(address), false, address);
  assert.equal(trustedProxies('')('127.0.0.1'), false, 'nothing trusted by default');
  assert.throws(() => trustedProxies('not-an-ip'));
  assert.throws(() => trustedProxies('10.0.0.0/40'));
});

test('client address ignores X-Forwarded-For from untrusted peers', () => {
  const req = (remoteAddress, xff) => ({ socket: { remoteAddress }, headers: xff ? { 'x-forwarded-for': xff } : {} });
  const direct = createAddressing({});
  assert.equal(direct(req('203.0.113.9', '1.1.1.1')), '203.0.113.9');
  const caddy = createAddressing({ CEZEOS_TRUSTED_PROXIES: '127.0.0.1' });
  assert.equal(caddy(req('127.0.0.1', '198.51.100.4')), '198.51.100.4');
  assert.equal(caddy(req('127.0.0.1', '6.6.6.6, 198.51.100.4')), '198.51.100.4', 'spoofed left entries are skipped');
  assert.equal(caddy(req('127.0.0.1', 'garbage')), '127.0.0.1');
  assert.equal(caddy(req('203.0.113.9', '198.51.100.4')), '203.0.113.9', 'header from a stranger is ignored');
});

test('token bucket refills over time and evicts old keys', () => {
  let clock = 0;
  const take = createLimiter({ classes: { t: [2, 1000] }, maxKeys: 2, now: () => clock });
  assert.equal(take('t', 'a'), 0);
  assert.equal(take('t', 'a'), 0);
  assert.ok(take('t', 'a') >= 1, 'third call waits');
  clock = 500;
  assert.equal(take('t', 'a'), 0, 'one token back after half the window');
  take('t', 'b'); take('t', 'c');
  assert.equal(take('t', 'a'), 0, 'evicted key starts with a full bucket');
  assert.equal(limitClass('POST', 'session', 'demo'), 'auth');
  assert.equal(limitClass('GET', 'auth', 'telegram', 'start'), 'auth');
  assert.equal(limitClass('POST', 'posts', undefined, undefined, true), 'bulk');
  assert.equal(limitClass('PUT', 'uploads'), 'upload');
  assert.equal(limitClass('POST', 'posts', 'x', 'like'), 'react');
  assert.equal(limitClass('POST', 'wiki'), 'write');
});

test('sign-in attempts are rate limited per client; spoofed X-Forwarded-For does not help', async () => {
  const s = await start();
  try {
    const attempt = headers => fetch(s.url + 'api/session/demo', {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify({ name: 'x' })
    }).then(async r => { await r.arrayBuffer(); return r; });
    const statuses = [];
    for (let i = 0; i < 21; i++) statuses.push((await attempt({ 'X-Forwarded-For': '198.51.100.' + i })).status);
    assert.deepEqual(statuses.slice(0, 20).filter(code => code === 429), []);
    assert.equal(statuses[20], 429, 'the 21st attempt from one address is refused');
    const refused = await attempt({});
    assert.equal(refused.status, 429);
    assert.ok(Number(refused.headers.get('retry-after')) >= 1);
    assert.equal((await fetch(s.url + 'api/posts')).status, 200, 'reading is a separate budget');
  } finally { await s.stop(); }
});

test('behind a trusted proxy each forwarded client has its own budget', async () => {
  const s = await start({ CEZEOS_TRUSTED_PROXIES: '127.0.0.1,::1' });
  try {
    const attempt = xff => fetch(s.url + 'api/session/demo', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': xff }, body: JSON.stringify({ name: 'x' })
    }).then(async r => { await r.arrayBuffer(); return r.status; });
    for (let i = 0; i < 25; i++) assert.equal(await attempt('198.51.100.' + i), 404, 'demo refused behind proxy, but not rate limited');
    const same = [];
    for (let i = 0; i < 21; i++) same.push(await attempt('203.0.113.50'));
    assert.equal(same[20], 429);
  } finally { await s.stop(); }
});
