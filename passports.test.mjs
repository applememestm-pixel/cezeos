import { exportAcePackage } from './public/ace-package.js';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { DatabaseSync } from 'node:sqlite';
import { generateKeyPairSync, sign, createHash } from 'node:crypto';
import { request as httpRequest } from 'node:http';
import { join } from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { root, start } from './testkit.mjs';

test('Official CeZeOs ID requires a verified link, stays stable, and only exposes an explicitly public passport', async t => {
  const origin = 'https://id.example.test';
  const issuer = 'https://aqua.example.test';
  const keys = generateKeyPairSync('ed25519');
  const app = await start({
    CEZEOS_ALLOW_DEMO: '0',
    CEZEOS_PUBLIC_ORIGIN: origin,
    CEZEOS_ID_ORIGIN: origin,
    CEZEOS_AQUAMARINE_ISSUER: issuer,
    CEZEOS_AQUAMARINE_PUBLIC_KEY: JSON.stringify(keys.publicKey.export({ format: 'jwk' }))
  });
  t.after(() => app.stop());
  const db = new DatabaseSync(join(app.directory, 'cezeos.sqlite'));
  const token = 'a'.repeat(64);
  const cookie = 'cezeos=' + token;
  try {
    db.prepare(`INSERT INTO profiles (id,name,handle,color) VALUES ('author','Автор','author','mint')`).run();
    db.prepare('INSERT INTO sessions VALUES (?,?,?)')
      .run(createHash('sha256').update(token).digest('hex'), 'author', Date.now() + 60000);
  } finally { db.close(); }
  function api(path, method, body, session = cookie) {
    return new Promise((resolve, reject) => {
      const request = httpRequest(new URL('api/' + path, app.url), {
        method, headers: { Host: new URL(origin).host, 'Content-Type': 'application/json', Cookie: session ?? '' }
      }, async response => {
        try {
          const chunks = [];
          for await (const chunk of response) chunks.push(chunk);
          const bytes = Buffer.concat(chunks);
          const data = response.headers['content-type'] === 'application/zip' ? bytes : JSON.parse(bytes);
          resolve({ status: response.statusCode, data });
        } catch (error) { reject(error); }
      });
      request.once('error', reject);
      request.end(body === undefined ? undefined : JSON.stringify(body));
    });
  }
  const form = { name: 'Паспорт автора', bio: '', public: false };
  assert.equal((await api('passports', 'POST', form)).status, 403);
  async function linkAccount() {
    const { data: request } = await api('ecosystem/aquamarine/start', 'POST', {});
    const body = Buffer.from(JSON.stringify({
      iss: issuer, aud: origin, sub: 'stable-aqua-account',
      purpose: 'link', challenge: request.challenge, exp: Date.now() + 60000
    })).toString('base64url');
    const signature = sign(null, Buffer.from('aquamarine-cezeos-link-v1.' + body), keys.privateKey).toString('base64url');
    assert.equal((await api('ecosystem/aquamarine/finish', 'POST', { proof: body + '.' + signature })).status, 200);
  }
  await linkAccount();

  const first = await api('passports', 'POST', form);
  assert.equal(first.status, 200);
  const { id } = first.data;
  const operator = (...args) => promisify(execFile)(process.execPath, ['operator.mjs', ...args], {
    cwd: root, env: { ...process.env, CEZEOS_DATA_DIR: app.directory }
  });
  const credit = ['czo-adjust', id, '15', 'test.cosmetic', 'passport-test-1'];
  await operator(...credit);
  await operator(...credit);
  assert.equal((await api('passports', 'GET')).data.czo, 15);
  assert.deepEqual(JSON.parse((await operator('czo-audit', id)).stdout), { expected: 15, recorded: 15, consistent: true });
  assert.equal((await api('passports', 'GET', undefined, null)).data.czo, undefined);
  assert.equal((await api('passports/' + id, 'GET', undefined, null)).status, 404);
  assert.equal((await api('profiles/author', 'GET', undefined, null)).data.passportId, undefined);

  const updated = await api('passports', 'POST', { ...form, public: true });
  assert.equal(updated.data.id, id);
  const published = await api('passports/' + id, 'GET', undefined, null);
  assert.deepEqual(Object.keys(published.data).sort(), ['bio', 'created', 'id', 'name']);
  assert.equal((await api('profiles/author', 'GET', undefined, null)).data.passportId, id);

  const archive = Buffer.from(await exportAcePackage('Янтарный тест', { palette: 'amber' }).arrayBuffer());
  const submission = { category: 'general', data: archive.toString('base64') };
  assert.equal((await api('ace-catalog', 'POST', submission, null)).status, 401);
  assert.equal((await api('ace-catalog', 'POST', { ...submission, data: 'YWJjZA==' })).status, 400);
  const createdTheme = await api('ace-catalog', 'POST', submission);
  assert.equal(createdTheme.status, 201);
  const themePath = 'ace-catalog/' + createdTheme.data.id;
  assert.equal((await api(themePath, 'GET', undefined, null)).status, 404);
  assert.deepEqual((await api('ace-catalog', 'GET', undefined, null)).data, []);
  assert.equal((await api('ace-catalog/mine', 'GET')).data[0].status, 'pending');
  await operator('ace-review', createdTheme.data.id, 'published');
  const results = await api('ace-catalog?q=' + encodeURIComponent('янтарный') + '&category=general', 'GET', undefined, null);
  assert.equal(results.data[0].id, createdTheme.data.id);
  assert.deepEqual((await api(themePath, 'GET', undefined, null)).data, archive);
  assert.equal((await api(themePath + '/rating', 'POST', { value: 5 }, null)).status, 401);
  assert.equal((await api(themePath + '/rating', 'POST', { value: 8 })).status, 400);
  assert.equal((await api(themePath + '/rating', 'POST', { value: 4 })).status, 200);
  assert.equal((await api(themePath + '/rating', 'POST', { value: 5 })).status, 200);
  assert.equal((await api(themePath + '/favorite', 'POST', { value: true })).status, 200);
  const favorite = (await api('ace-catalog?favorites=1&sort=popular', 'GET')).data[0];
  assert.deepEqual([favorite.id, favorite.rating, favorite.ratings, favorite.ownRating], [createdTheme.data.id, 5, 1, 5]);
  assert.deepEqual((await api('ace-catalog?favorites=1', 'GET', undefined, null)).data, []);
  assert.equal((await api(themePath + '/report', 'POST', { value: 'Проверить публикацию' })).status, 200);
  assert.equal(JSON.parse((await operator('ace-reports')).stdout)[0].theme, createdTheme.data.id);

  assert.equal((await api(themePath + '/subscribe', 'POST', { value: true })).status, 200);
  const updatedArchive = Buffer.from(await exportAcePackage('Янтарный тест 2', { palette: 'amber', corners: 'square' }).arrayBuffer());
  const release = await api(themePath + '/releases', 'POST', { data: updatedArchive.toString('base64'), notes: 'Новые углы' });
  assert.equal(release.status, 201);
  assert.equal(release.data.version, 2);
  assert.equal((await api(themePath + '?version=2', 'GET', undefined, null)).status, 404);
  assert.deepEqual((await api(themePath, 'GET', undefined, null)).data, archive);
  assert.deepEqual((await api('ace-catalog?updates=1', 'GET')).data, []);
  await operator('ace-review', release.data.id, 'published');
  assert.deepEqual((await api(themePath, 'GET', undefined, null)).data, updatedArchive);
  assert.deepEqual((await api(themePath + '?version=1', 'GET', undefined, null)).data, archive);
  const history = await api(themePath + '/history', 'GET', undefined, null);
  assert.deepEqual(history.data.releases.map(item => item.version), [2, 1]);
  assert.equal(history.data.releases[0].notes, 'Новые углы');
  assert.equal((await api('ace-catalog?updates=1', 'GET')).data[0].version, 2);
  assert.equal((await api(themePath + '/seen', 'POST', { value: 2 })).status, 200);
  assert.deepEqual((await api('ace-catalog?updates=1', 'GET')).data, []);

  await operator('ace-review', createdTheme.data.id, 'rejected');
  assert.equal((await api(themePath, 'GET', undefined, null)).status, 404);

  assert.equal((await api('ecosystem/aquamarine/unlink', 'POST', {})).status, 200);
  assert.equal((await api('passports/' + id, 'GET', undefined, null)).status, 404);
  await linkAccount();
  const restored = await api('passports', 'GET');
  assert.equal(restored.data.passport.id, id);
  assert.equal(restored.data.passport.public, 0);
  assert.equal(restored.data.czo, 15);
});
