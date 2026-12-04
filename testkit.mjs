// Общие помощники тестов: запуск сервера на временной базе и HTTP-клиент.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = dirname(fileURLToPath(import.meta.url));
const clean = { CEZEOS_ALLOW_DEMO: '1', CEZEOS_SAMPLE_DATA: '', NODE_ENV: '', CEZEOS_BIND: '', CEZEOS_PUBLIC_ORIGIN: '',
  CEZEOS_TELEGRAM_CLIENT_ID: '', CEZEOS_TELEGRAM_CLIENT_SECRET: '', CEZEOS_TRUSTED_PROXIES: '' };

export async function start(env = {}) {
  const directory = await mkdtemp(resolve(root, 'data-test-'));
  const server = spawn(process.execPath, ['server.mjs'], {
    cwd: root, env: { ...process.env, ...clean, ...env, CEZEOS_DATA_DIR: directory, CEZEOS_PORT: '0' }
  });
  let stderr = '';
  server.stderr.on('data', chunk => { stderr += chunk; });
  const failed = once(server, 'exit').then(([code]) => { throw new Error('exit ' + code + '\n' + stderr); });
  const received = once(server.stdout, 'data').then(([chunk]) => String(chunk).match(/http:\/\/127\.0\.0\.1:\d+\//)?.[0]);
  const url = await Promise.race([received, failed]);
  return {
    url, directory,
    async halt() { if (server.exitCode === null) { const exited = once(server, 'exit'); server.kill(); await exited; } },
    async stop() { await this.halt(); await rm(directory, { recursive: true, force: true }); }
  };
}

export function client(base) {
  async function call(cookie, path, method = 'GET', body, headers = {}) {
    const response = await fetch(base + 'api/' + path, {
      method, headers: { 'Content-Type': 'application/json', ...(cookie ? { cookie } : {}), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    const type = response.headers.get('content-type') || '';
    return { status: response.status, data: type.includes('json') ? await response.json() : null, next: response.headers.get('x-next-cursor'), headers: response.headers };
  }
  async function user(name) {
    const r = await fetch(base + 'api/session/demo', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }) });
    const { profile } = await r.json();
    return { cookie: r.headers.get('set-cookie').split(';')[0], id: profile.id, name };
  }
  async function upload(cookie, bytes, { type = '', purpose = 'attachment', name = 'file' } = {}) {
    const response = await fetch(base + 'api/uploads?purpose=' + purpose + '&name=' + encodeURIComponent(name), {
      method: 'PUT', headers: { ...(type ? { 'Content-Type': type } : {}), ...(cookie ? { cookie } : {}) }, body: bytes
    });
    return { status: response.status, data: await response.json() };
  }
  async function raw(cookie, path, headers = {}, method = 'GET') {
    const response = await fetch(base + path, { method, headers: { ...(cookie ? { cookie } : {}), ...headers } });
    return { status: response.status, headers: response.headers, bytes: new Uint8Array(await response.arrayBuffer()) };
  }
  return { call, user, upload, raw };
}

// Минимальные корректные образцы файлов (сигнатуры проверяются сервером).
export const samples = {
  png: (extra = 0) => Buffer.concat([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64'), Buffer.alloc(extra, 7)]),
  jpeg: () => Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xd9]),
  mp3: () => Buffer.concat([Buffer.from('ID3'), Buffer.from([4, 0, 0, 0, 0, 0, 0]), Buffer.alloc(64, 1)]),
  mp4: () => Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypisom'), Buffer.alloc(80, 2)]),
  pdf: () => Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\n%%EOF\n'),
  html: () => Buffer.from('<!doctype html><script>alert(1)</script>'),
  exe: () => Buffer.concat([Buffer.from('MZ'), Buffer.alloc(100, 3)])
};
