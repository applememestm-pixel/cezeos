import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign, verify } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { createEcosystem } from './ecosystem.mjs';
import { createPassports } from './lib/passports.mjs';

test('a verified Telegram link reuses the Aquamarine profile and passport and rejects conflicts', async t => {
  const cezeos = 'https://cezeos.example.test', aqua = 'https://aqua.example.test';
  const cezeosKeys = generateKeyPairSync('ed25519'), aquaKeys = generateKeyPairSync('ed25519');
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec('CREATE TABLE profiles(id TEXT PRIMARY KEY); CREATE TABLE passports(id TEXT PRIMARY KEY,issuer TEXT,subject TEXT,name TEXT,bio TEXT,public INTEGER,created INTEGER,UNIQUE(issuer,subject));');
  db.exec("INSERT INTO profiles VALUES ('old'),('other')");
  const bodyFor = data => Buffer.from(JSON.stringify(data)).toString('base64url');
  function signed(domain, data, key) {
    const body = bodyFor(data);
    return body + '.' + sign(null, Buffer.from(domain + '.' + body), key).toString('base64url');
  }
  const ecosystem = createEcosystem(db, {
    descriptor: { origin: cezeos },
    telegramLookup: claims => signed('cezeos-aquamarine-telegram-lookup-v1', claims, cezeosKeys.privateKey)
  }, {
    CEZEOS_ID_ORIGIN: cezeos, CEZEOS_AQUAMARINE_ISSUER: aqua, CEZEOS_AQUAMARINE_TELEGRAM_BRIDGE: '1',
    CEZEOS_AQUAMARINE_PUBLIC_KEY: JSON.stringify(aquaKeys.publicKey.export({ format: 'jwk' }))
  });
  const primary = 'a'.repeat(43), secondary = 'b'.repeat(43);
  let link = { handle: 'owner', subject: primary, subjects: [primary, secondary] };
  let wrongNonce = false;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, aqua + '/v1/cezeos/telegram-lookup');
    const [body, signature] = JSON.parse(options.body).intent.split('.');
    assert.ok(verify(null, Buffer.from('cezeos-aquamarine-telegram-lookup-v1.' + body), cezeosKeys.publicKey, Buffer.from(signature, 'base64url')));
    const request = JSON.parse(Buffer.from(body, 'base64url'));
    assert.equal(request.telegram_id, '987654321');
    return Response.json({ proof: signed('aquamarine-cezeos-telegram-link-v1', {
      iss: aqua, aud: cezeos, nonce: wrongNonce ? 'wrong' : request.nonce, telegram_id: request.telegram_id,
      exp: Date.now() + 20000, account: link
    }, aquaKeys.privateKey) });
  });
  db.prepare('INSERT INTO aquamarine_links VALUES (?,?,?,?)').run('old', aqua, secondary, Date.now());
  const passports = createPassports(db, { origin: cezeos, regionOrigin: cezeos, aquamarineIssuer: aqua });
  const original = passports.save('old', cezeos, { name: 'Owner', bio: '', public: false });
  const account = await ecosystem.telegramAccount('987654321');
  const member = ecosystem.inheritTelegram(null, account, () => assert.fail('duplicate account'));
  assert.equal(member, 'old');
  assert.equal(passports.own(member, cezeos).passport.id, original.id);
  assert.throws(() => ecosystem.inheritTelegram('other', account, assert.fail), { status: 409 });

  wrongNonce = true;
  await assert.rejects(ecosystem.telegramAccount('987654321'), { status: 403 });
  wrongNonce = false;
  link = null;
  assert.equal(await ecosystem.telegramAccount('987654321'), null);
  assert.throws(() => ecosystem.inheritTelegram('old', null, assert.fail), { status: 403 });
  assert.equal(ecosystem.inheritTelegram('other', null, assert.fail), 'other');
});
