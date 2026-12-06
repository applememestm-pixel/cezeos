import test from 'node:test';
import assert from 'node:assert/strict';
import { createAquamarineLogin } from './lib/aquamarine-login.mjs';

test('Aquamarine browser login binds approval to the browser and consumes it once', () => {
  const calls = [];
  const login = createAquamarineLogin({
    issuer: 'https://aqua.example', audience: 'https://cezeos.example',
    problem: (status, message) => Object.assign(new Error(message), { status }),
    authenticate(challenge, proof) {
      calls.push({ challenge, proof });
      if (proof !== challenge) throw new Error('Invalid challenge');
      return 'cezeos=session; Secure';
    }
  });
  const a = login.start(), b = login.start();
  assert.match(a.cookie, /Secure; HttpOnly; SameSite=Strict/);
  const cookie = a.cookie.split(';')[0];
  assert.throws(() => login.finish('', a.details.challenge), { status: 400 });
  assert.throws(() => login.finish(cookie, b.details.challenge), /Invalid challenge/);
  const [expired, session] = login.finish(cookie, a.details.challenge);
  assert.match(expired, /Max-Age=0/);
  assert.match(session, /^cezeos=/);
  assert.equal(calls.length, 2);
  assert.throws(() => login.finish(cookie, a.details.challenge), { status: 400 });
});

test('the Aquamarine sign-in API creates a session and preserves the same CeZeOs ID', async t => {
  const { start } = await import('./testkit.mjs');
  const { generateKeyPairSync, sign } = await import('node:crypto');
  const { request } = await import('node:http');
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const origin = 'https://cezeos.example.test', issuer = 'https://aqua.example.test';
  const app = await start({
    CEZEOS_ALLOW_DEMO: '0',
    CEZEOS_PUBLIC_ORIGIN: origin, CEZEOS_ID_ORIGIN: origin,
    CEZEOS_AQUAMARINE_DIRECT_LOGIN: '1', CEZEOS_AQUAMARINE_ISSUER: issuer,
    CEZEOS_AQUAMARINE_PUBLIC_KEY: JSON.stringify(publicKey.export({ format: 'jwk' }))
  });
  t.after(() => app.stop());
  function api(path, body, cookie) {
    return new Promise((resolve, reject) => {
      const req = request(new URL(path, app.url), {
        method: body === undefined ? 'GET' : 'POST',
        headers: { Host: new URL(origin).host, 'Content-Type': 'application/json', ...(cookie && { Cookie: cookie }) }
      }, async response => {
        try {
          const chunks = [];
          for await (const chunk of response) chunks.push(chunk);
          resolve({ status: response.statusCode, data: JSON.parse(Buffer.concat(chunks).toString()),
            cookies: response.headers['set-cookie'] });
        } catch (error) { reject(error); }
      });
      req.on('error', reject);
      req.end(body === undefined ? undefined : JSON.stringify(body));
    });
  }
  async function login(device) {
    const started = await api('/api/auth/aquamarine/start', {});
    assert.equal(started.status, 200);
    const subject = 'm'.repeat(43);
    const payload = Buffer.from(JSON.stringify({ iss: issuer, aud: origin,
      sub: device, purpose: 'link', handle: 'owner', challenge: started.data.challenge, exp: Date.now() + 30000,
      account: { subject, subjects: [subject, device] }
    })).toString('base64url');
    const proof = payload + '.' + sign(null, Buffer.from('aquamarine-cezeos-link-v1.' + payload), privateKey).toString('base64url');
    const browser = started.cookies[0].split(';')[0];
    const completed = await api('/api/auth/aquamarine/finish', { proof }, browser);
    assert.equal(completed.status, 200);
    assert.equal((await api('/api/auth/aquamarine/finish', { proof }, browser)).status, 400);
    return completed.cookies[1].split(';')[0];
  }
  const first = await api('/api/passports', undefined, await login('a'.repeat(43)));
  const second = await api('/api/passports', undefined, await login('b'.repeat(43)));
  assert.equal(first.status, 200);
  assert.ok(first.data.passport.id);
  assert.equal(second.data.passport.id, first.data.passport.id);
  assert.equal(second.data.passport.public, 0);
});
