import { once } from 'node:events';
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { migrations } from './db/migrations.mjs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { openRegion } from './region.mjs';
import { createFilateronShare } from './lib/filateron-share.mjs';

test('Federation uses the local Filateron port and verifies the remote Region', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'cezeos-filateron-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const origin = 'https://region.invalid';
  const remote = openRegion(directory, { CEZEOS_PUBLIC_ORIGIN: origin });
  const requests = [];
  const listener = createServer((request, response) => {
    requests.push({ path: request.url, host: request.headers.host });
    response.end(JSON.stringify(remote.publicFeed([])));
  });
  listener.listen(0, '127.0.0.1');
  await once(listener, 'listening');
  t.after(() => new Promise(resolve => listener.close(resolve)));
  const filateronPort = listener.address().port;
  const local = openRegion(directory, {
    CEZEOS_PEERS: JSON.stringify([
      { origin, id: remote.descriptor.id, filateronPort },
      { origin, id: 'A'.repeat(43), filateronPort }
    ])
  });

  const { peers } = await local.list();
  assert.deepEqual(peers.map(peer => peer.available), [true, false]);
  assert.deepEqual(requests, Array(2).fill({ path: '/api/federation/public-feed', host: 'region.invalid' }));
  assert.ok(peers.every(peer => !Object.hasOwn(peer, 'filateronPort')));
});
test('Filateron Share recognizes a public resource owned by the active passport', () => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const issuer = 'https://share.invalid';
  const regionOrigin = 'https://region.invalid';
  const share = createFilateronShare({ regionOrigin,
    env: { CEZEOS_FILATERON_SHARE_ORIGIN: issuer, CEZEOS_FILATERON_SHARE_PUBLIC_KEY: JSON.stringify(publicKey.export({ format: 'jwk' })) },
    passports: { own: member => ({ passport: { id: member === 'owner' ? 'passport-owner' : 'different-passport' } }) }
  });
  const resourceId = 'M'.repeat(43);
  const claims = { iss: issuer, aud: regionOrigin, sub: 'passport-owner', resourceId,
    scope: 'share.public.attach', access: 'public', exp: Date.now() + 60000 };
  const proof = patch => {
    const body = Buffer.from(JSON.stringify({ ...claims, ...patch })).toString('base64url');
    return body + '.' + sign(null, Buffer.from('filateron-cezeos-share-v1.' + body), privateKey).toString('base64url');
  };
  const input = { proof: proof(), title: 'Видео с устройства', original: 'must not be persisted' };
  assert.deepEqual(share('owner', regionOrigin, input), { url: issuer + '/share/' + resourceId,
    domain: 'share.invalid', title: 'Видео с устройства', description: '', resourceId, service: 'filateron-share-v1' });
  assert.throws(() => share('other', regionOrigin, input), { status: 403 });
  assert.throws(() => share('owner', null, input), { status: 403 });
  assert.throws(() => share('owner', regionOrigin, { proof: proof({ access: 'private' }) }), { status: 403 });
  assert.throws(() => share('owner', regionOrigin, { proof: proof({ exp: Date.now() - 1 }) }), { status: 403 });
});

test('Each configured Filateron Host can publish only for its bound passport', () => {
  const regionOrigin = 'https://region.invalid';
  const owners = ['owner-a', 'owner-b'].map((passportId, index) => {
    const keys = generateKeyPairSync('ed25519');
    return { passportId, origin: 'https://host' + index + '.invalid',
      publicKey: keys.publicKey.export({ format: 'jwk' }), privateKey: keys.privateKey };
  });
  const entries = owners.map(({ privateKey, ...entry }) => entry);
  const share = createFilateronShare({ regionOrigin,
    env: { CEZEOS_FILATERON_HOSTS: JSON.stringify(entries) },
    passports: { own: member => ({ passport: { id: member } }) }
  });
  assert.deepEqual(share.origins, owners.map(owner => owner.origin));

  function prove(owner, subject = owner.passportId, origin = owner.origin) {
    const resourceId = 'M'.repeat(43);
    const claims = { iss: origin, aud: regionOrigin, sub: subject, resourceId, mediaKind: 'video',
      scope: 'share.public.attach', access: 'public', exp: Date.now() + 60000 };
    const body = Buffer.from(JSON.stringify(claims)).toString('base64url');
    return { proof: body + '.' + sign(null, Buffer.from('filateron-cezeos-share-v1.' + body), owner.privateKey).toString('base64url') };
  }
  for (const owner of owners) {
    assert.equal(new URL(share(owner.passportId, regionOrigin, prove(owner)).url).origin, owner.origin);
  }
  const [a, b] = owners;
  assert.throws(() => share(b.passportId, regionOrigin, prove(a, b.passportId)), { status: 403 });
  assert.throws(() => share(b.passportId, regionOrigin, prove(a, b.passportId, b.origin)), { status: 403 });
  assert.throws(() => createFilateronShare({ regionOrigin,
    env: { CEZEOS_FILATERON_HOSTS: JSON.stringify([entries[0], entries[0]]) }
  }), /настройках Filateron/);
});

test('An approved Host must sign the current enrollment code before its passport can publish', t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(migrations.find(migration => migration.name === 'filateron-host-enrollment').up);
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const origin = 'https://files.invalid';
  const regionOrigin = 'https://cezeos.invalid';
  const owner = 'owner-passport';
  const share = createFilateronShare({ regionOrigin, db, env: {
    CEZEOS_FILATERON_HOSTS: JSON.stringify([{ origin, passportId: owner, enrollment: true,
      publicKey: publicKey.export({ format: 'jwk' }) }])
  }, passports: { own: member => ({ passport: { id: member } }) } });
  const signCode = (prefix, code) => sign(null, Buffer.from(prefix + '.' + code), privateKey).toString('base64url');
  const data = Buffer.from(JSON.stringify({ iss: origin, aud: regionOrigin, sub: owner, scope: 'share.public.attach',
    access: 'public', resourceId: 'n'.repeat(32), exp: Date.now() + 60000 })).toString('base64url');
  const proof = { proof: data + '.' + signCode('filateron-cezeos-share-v1', data) };
  assert.deepEqual(share.enrollmentHosts(owner, regionOrigin), [{ origin, connected: false }]);
  assert.throws(() => share(owner, regionOrigin, proof), { status: 403 });
  assert.throws(() => share.startEnrollment('other', regionOrigin, origin), { status: 404 });
  const obsolete = share.startEnrollment(owner, regionOrigin, origin);
  const current = share.startEnrollment(owner, regionOrigin, origin);
  const signature = signCode('filateron-cezeos-bind-v1', current);
  assert.throws(() => share.completeEnrollment('other', regionOrigin, origin, signature), { status: 404 });
  assert.throws(() => share.completeEnrollment(owner, regionOrigin, origin,
    signCode('filateron-cezeos-bind-v1', obsolete)), { status: 403 });
  assert.deepEqual(share.completeEnrollment(owner, regionOrigin, origin, signature), { origin, connected: true });
  assert.deepEqual(share.enrollmentHosts(owner, regionOrigin), [{ origin, connected: true }]);
  assert.throws(() => share.completeEnrollment(owner, regionOrigin, origin, signature), { status: 409 });
  assert.equal(share(owner, regionOrigin, proof).url, origin + '/share/' + 'n'.repeat(32));
});
