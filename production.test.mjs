// CZ-SEC-001: a server started without CEZEOS_ALLOW_DEMO=1 (production) has
// no demo sign-in — not even with a spoofed `Host: localhost` — and no sample
// people, groups, posts, Wiki articles, comments or reactions. With
// CEZEOS_ALLOW_DEMO=1 the server refuses to start on a public-looking setup,
// and demo sign-in is refused to anything that came through a reverse proxy.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer, request } from 'node:http';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { demoRequestAllowed, demoStartupProblems, forwardingHeaders, sampleCatalog } from './demo.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const clean = {
  CEZEOS_ALLOW_DEMO: '', CEZEOS_SAMPLE_DATA: '', NODE_ENV: '', CEZEOS_BIND: '', CEZEOS_PUBLIC_ORIGIN: '',
  CEZEOS_TELEGRAM_CLIENT_ID: '', CEZEOS_TELEGRAM_CLIENT_SECRET: ''
};

function spawnServer(env, directory) {
  return spawn(process.execPath, ['server.mjs'], {
    cwd: root, env: { ...process.env, ...clean, ...env, CEZEOS_DATA_DIR: directory, CEZEOS_PORT: '0' }
  });
}

async function start(env) {
  const directory = await mkdtemp(resolve(root, 'data-test-'));
  const server = spawnServer(env, directory);
  let stderr = '';
  server.stderr.on('data', chunk => { stderr += chunk; });
  const failed = once(server, 'exit').then(([code]) => { throw new Error('Server exited before ready: ' + code + '\n' + stderr); });
  const received = once(server.stdout, 'data').then(([chunk]) => String(chunk).match(/http:\/\/127\.0\.0\.1:\d+\//)?.[0]);
  const url = await Promise.race([received, failed]);
  assert.ok(url);
  return {
    url, directory,
    async halt() { const exited = once(server, 'exit'); server.kill(); await exited; },
    async stop() { if (server.exitCode === null && server.signalCode === null) await this.halt(); await rm(directory, { recursive: true, force: true }); }
  };
}

const sampleTables = ['profiles', 'groups', 'memberships', 'posts', 'reactions', 'comments', 'wiki', 'bookmarks', 'follows', 'friendships'];

async function assertNoSampleData(s) {
  const get = async path => {
    const r = await fetch(s.url + 'api/' + path);
    return { status: r.status, body: await r.json() };
  };
  assert.deepEqual((await get('posts')).body, [], 'no sample posts in the feed');
  assert.deepEqual((await get('profiles')).body, [], 'no sample profiles');
  assert.deepEqual((await get('groups')).body, [], 'no sample groups');
  assert.deepEqual((await get('wiki')).body, [], 'no sample Wiki articles');
  for (const [id] of sampleCatalog.profiles) assert.equal((await get('profiles/' + id)).status, 404, 'profile ' + id);
  for (const [id] of sampleCatalog.groups) assert.equal((await get('groups/' + id)).status, 404, 'group ' + id);
  for (const [id] of sampleCatalog.posts) {
    assert.equal((await get('posts/' + id)).status, 404, 'post ' + id);
    assert.equal((await get('posts/' + id + '/comments')).status, 404, 'comments of ' + id);
  }
  for (const [id] of sampleCatalog.wiki) assert.equal((await get('wiki/' + id)).status, 404, 'wiki ' + id);
  // The API hides rows it cannot reach; the database itself must be empty too.
  await s.halt();
  const db = new DatabaseSync(resolve(s.directory, 'cezeos.sqlite'), { readOnly: true });
  try {
    for (const table of sampleTables) {
      assert.equal(db.prepare(`SELECT count(*) AS n FROM ${table}`).get().n, 0, 'table ' + table + ' is empty');
    }
  } finally { db.close(); }
}

async function demoSignIn(url, headers = {}) {
  const r = await fetch(url + 'api/session/demo', {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify({ name: 'Intruder' })
  });
  await r.arrayBuffer();
  return r;
}

test('production: no demo sign-in and no sample data', async () => {
  const s = await start({});
  try {
    const session = await (await fetch(s.url + 'api/session')).json();
    assert.equal(session.providers.demo, false);
    for (const host of [undefined, 'localhost', '127.0.0.1']) {
      const r = await demoSignIn(s.url, host ? { Host: host } : {});
      assert.equal(r.status, 404, 'demo sign-in refused with Host ' + host);
      assert.equal(r.headers.get('set-cookie'), null);
    }
    await assertNoSampleData(s);
  } finally { await s.stop(); }
});

test('production-like setup (NODE_ENV, public origin, Telegram) has no sample data', async () => {
  const s = await start({
    NODE_ENV: 'production', CEZEOS_PUBLIC_ORIGIN: 'https://cezeos.example',
    CEZEOS_TELEGRAM_CLIENT_ID: '12345', CEZEOS_TELEGRAM_CLIENT_SECRET: 'test-only'
  });
  try {
    assert.equal((await demoSignIn(s.url)).status, 404);
    await assertNoSampleData(s);
  } finally { await s.stop(); }
});

test('demo stays available when explicitly allowed, from this machine', async () => {
  const s = await start({ CEZEOS_ALLOW_DEMO: '1' });
  try {
    const session = await (await fetch(s.url + 'api/session')).json();
    assert.equal(session.providers.demo, true);
    assert.equal((await demoSignIn(s.url)).status, 201);
  } finally { await s.stop(); }
});

for (const [label, env] of [
  ['NODE_ENV=production (Docker image)', { NODE_ENV: 'production' }],
  ['CEZEOS_BIND=0.0.0.0', { CEZEOS_BIND: '0.0.0.0' }],
  ['CEZEOS_BIND=::', { CEZEOS_BIND: '::' }],
  ['public CEZEOS_PUBLIC_ORIGIN', { CEZEOS_PUBLIC_ORIGIN: 'https://cezeos.pw' }],
  ['Telegram sign-in configured', { CEZEOS_TELEGRAM_CLIENT_ID: '12345', CEZEOS_TELEGRAM_CLIENT_SECRET: 'test-only' }]
]) {
  for (const flag of ['CEZEOS_ALLOW_DEMO', 'CEZEOS_SAMPLE_DATA']) {
    test(`${flag}=1 refuses to start: ${label}`, async () => {
      const directory = await mkdtemp(resolve(root, 'data-test-'));
      try {
        const server = spawnServer({ [flag]: '1', ...env }, directory);
        let stderr = '';
        server.stderr.on('data', chunk => { stderr += chunk; });
        const timer = setTimeout(() => server.kill(), 5000);
        const [code] = await once(server, 'exit');
        clearTimeout(timer);
        assert.notEqual(code, 0);
        assert.match(stderr, /разрешены только для локального запуска/);
        assert.equal(existsSync(resolve(directory, 'cezeos.sqlite')), false, 'no database (and no sample data) written');
      } finally { await rm(directory, { recursive: true, force: true }); }
    });
  }
}

test('loopback origin and bind keep the developer demo working', () => {
  for (const env of [{}, { CEZEOS_BIND: '127.0.0.1' }, { CEZEOS_BIND: '::1' }, { CEZEOS_PUBLIC_ORIGIN: 'http://127.0.0.1:4173' },
    { CEZEOS_PUBLIC_ORIGIN: 'http://localhost:4173' }]) {
    assert.deepEqual(demoStartupProblems({ CEZEOS_ALLOW_DEMO: '1', ...env }), [], JSON.stringify(env));
  }
  assert.deepEqual(demoStartupProblems({ NODE_ENV: 'production', CEZEOS_BIND: '0.0.0.0' }), [], 'no checks while demo is off');
});

test('demo decision never trusts forwarding headers', () => {
  const req = (remoteAddress, headers) => ({ socket: { remoteAddress }, headers: { host: 'localhost:4173', ...headers } });
  assert.equal(demoRequestAllowed(true, req('127.0.0.1', {})), true);
  assert.equal(demoRequestAllowed(true, req('::1', {})), true);
  assert.equal(demoRequestAllowed(false, req('127.0.0.1', {})), false, 'off unless allowed');
  assert.equal(demoRequestAllowed(true, req('127.0.0.1', { host: 'cezeos.pw' })), false, 'public Host');
  assert.equal(demoRequestAllowed(true, req('203.0.113.7', {})), false, 'external peer with Host: localhost');
  for (const value of ['127.0.0.1', '::1', 'localhost']) {
    assert.equal(demoRequestAllowed(true, req('203.0.113.7', { 'x-forwarded-for': value })), false,
      'X-Forwarded-For from an unknown peer does not make it local: ' + value);
    assert.equal(demoRequestAllowed(true, req('203.0.113.7', { 'x-real-ip': value })), false);
  }
  for (const name of forwardingHeaders) {
    assert.equal(demoRequestAllowed(true, req('127.0.0.1', { [name]: '127.0.0.1' })), false,
      'loopback peer that forwards (' + name + ') is a proxy');
  }
});

test('demo sign-in through a local reverse proxy (Caddy-like) is refused', async () => {
  const s = await start({ CEZEOS_ALLOW_DEMO: '1' });
  const upstream = new URL(s.url);
  // Behaves like Caddy's reverse_proxy: keeps the client's Host and adds
  // X-Forwarded-For/Proto/Host. The app's TCP peer is then 127.0.0.1.
  const proxy = createServer((incoming, outgoing) => {
    const forwarded = request({
      host: upstream.hostname, port: upstream.port, path: incoming.url, method: incoming.method,
      headers: { ...incoming.headers, 'x-forwarded-for': '198.51.100.20', 'x-forwarded-proto': 'https', 'x-forwarded-host': incoming.headers.host }
    }, answer => { outgoing.writeHead(answer.statusCode, answer.headers); answer.pipe(outgoing); });
    incoming.pipe(forwarded);
  }).listen(0, '127.0.0.1');
  await once(proxy, 'listening');
  try {
    const via = `http://127.0.0.1:${proxy.address().port}/`;
    for (const host of [undefined, 'localhost', '127.0.0.1:' + upstream.port]) {
      const r = await demoSignIn(via, host ? { Host: host } : {});
      assert.equal(r.status, 404, 'proxied demo sign-in refused with Host ' + host);
      assert.equal(r.headers.get('set-cookie'), null);
    }
    const session = await (await fetch(via + 'api/session')).json();
    assert.equal(session.providers.demo, false, 'the button is hidden behind a proxy');
    assert.equal((await demoSignIn(s.url, { 'X-Forwarded-For': '127.0.0.1' })).status, 404, 'spoofed X-Forwarded-For');
    assert.equal((await demoSignIn(s.url, { Forwarded: 'for=127.0.0.1' })).status, 404, 'spoofed Forwarded');
  } finally {
    proxy.close();
    await s.stop();
  }
});
