import { createHash, createPublicKey, randomBytes, verify } from 'node:crypto';
import { problem, text } from './posts.mjs';

function parseHost(entry, requirePassport) {
  const { origin, passportId, publicKey } = entry;
  const url = new URL(origin);
  if (url.origin !== origin || url.protocol !== 'https:' ||
      !/^(?:[a-z0-9.-]+|\[[0-9a-f:]+\])(?::\d+)?$/i.test(url.host) ||
      (requirePassport && (typeof passportId !== 'string' || !/^[\w-]{1,128}$/.test(passportId))) ||
      publicKey?.kty !== 'OKP' || publicKey.crv !== 'Ed25519' || Object.hasOwn(publicKey, 'd')) {
    throw new Error();
  }
  const key = createPublicKey({ key: publicKey, format: 'jwk' });
  const fingerprint = createHash('sha256').update(key.export({ type: 'spki', format: 'der' })).digest('base64url');
  return { origin, passportId, key, fingerprint, enrollment: requirePassport && entry.enrollment === true };
}

export function createFilateronShare({ env, regionOrigin, passports, db }) {
  const legacyOrigin = env.CEZEOS_FILATERON_SHARE_ORIGIN;
  const legacyKey = env.CEZEOS_FILATERON_SHARE_PUBLIC_KEY;
  const hosts = new Map();
  try {
    const entries = JSON.parse(env.CEZEOS_FILATERON_HOSTS || '[]');
    if (!Array.isArray(entries) || entries.length > 50) throw new Error();
    for (const entry of entries) {
      const host = parseHost(entry, true);
      if (hosts.has(host.origin)) throw new Error();
      hosts.set(host.origin, host);
    }
    if (legacyOrigin || legacyKey) {
      const host = parseHost({ origin: legacyOrigin, publicKey: JSON.parse(legacyKey) }, false);
      if (hosts.has(host.origin)) throw new Error();
      hosts.set(host.origin, host);
    }
    if (hosts.size && !regionOrigin?.startsWith('https:')) throw new Error();
    if (!db && [...hosts.values()].some(host => host.enrollment)) throw new Error();
  } catch {
    throw new Error('Проверьте HTTPS-адреса, паспорта и публичные ключи Ed25519 в настройках Filateron.');
  }
  if (!hosts.size) return null;

  const enrollment = db?.prepare('SELECT * FROM filateron_host_enrollment WHERE origin=?');
  const begin = db?.prepare(`INSERT INTO filateron_host_enrollment (origin,passport_id,fingerprint,nonce,expires,linked)
    VALUES (?,?,?,?,?,0) ON CONFLICT(origin) DO UPDATE SET passport_id=excluded.passport_id,
      fingerprint=excluded.fingerprint,nonce=excluded.nonce,expires=excluded.expires,linked=0`);
  const finish = db?.prepare(`UPDATE filateron_host_enrollment SET nonce=NULL,linked=1
    WHERE origin=? AND passport_id=? AND fingerprint=? AND nonce=? AND expires>? AND linked=0`);
  function active(host) {
    if (!host.enrollment) return true;
    const row = enrollment.get(host.origin);
    return row?.linked === 1 && row.passport_id === host.passportId && row.fingerprint === host.fingerprint;
  }
  function ownPassport(member, requestOrigin) {
    if (requestOrigin !== regionOrigin) throw problem(403, 'Filateron доступен на официальном адресе региона.');
    const passport = passports.own(member, requestOrigin).passport;
    if (!passport) throw problem(403, 'Сначала выпустите действующий CeZeOs ID.');
    return passport.id;
  }
  function ownedHost(member, requestOrigin, origin) {
    const passportId = ownPassport(member, requestOrigin);
    const host = hosts.get(origin);
    if (!host?.enrollment || host.passportId !== passportId) throw problem(404, 'Host для этого паспорта не найден.');
    return host;
  }
  function startEnrollment(member, requestOrigin, origin) {
    const host = ownedHost(member, requestOrigin, origin);
    if (active(host)) throw problem(409, 'Host уже подключён.');
    const nonce = randomBytes(24).toString('base64url');
    const exp = Date.now() + 300000;
    begin.run(origin, host.passportId, host.fingerprint, nonce, exp);
    return Buffer.from(JSON.stringify({ origin, audience: regionOrigin, passportId: host.passportId, nonce, exp })).toString('base64url');
  }
  function completeEnrollment(member, requestOrigin, origin, proof) {
    const host = ownedHost(member, requestOrigin, origin);
    const row = enrollment.get(origin);
    const now = Date.now();
    if (!row?.nonce || row.expires <= now || row.passport_id !== host.passportId || row.fingerprint !== host.fingerprint) {
      throw problem(409, 'Запросите новый код подключения.');
    }
    const challenge = Buffer.from(JSON.stringify({ origin, audience: regionOrigin, passportId: host.passportId,
      nonce: row.nonce, exp: row.expires })).toString('base64url');
    if (typeof proof !== 'string' || !/^[\w-]{86}$/.test(proof.trim()) ||
        !verify(null, Buffer.from('filateron-cezeos-bind-v1.' + challenge), host.key, Buffer.from(proof.trim(), 'base64url'))) {
      throw problem(403, 'Подпись Host не прошла проверку.');
    }
    if (!finish.run(origin, host.passportId, host.fingerprint, row.nonce, now).changes) {
      throw problem(409, 'Запросите новый код подключения.');
    }
    return { origin, connected: true };
  }

  function share(member, requestOrigin, input) {
    const passportId = ownPassport(member, requestOrigin);
    const proof = input?.proof;
    if (typeof proof !== 'string' || proof.length > 4096) throw problem(400, 'Нужно подтверждение Filateron Share.');
    let claims, host;
    try {
      const parts = proof.trim().split('.');
      if (parts.length !== 2 || !/^[\w-]+$/.test(parts[0]) || !/^[\w-]{86}$/.test(parts[1])) throw new Error();
      claims = JSON.parse(Buffer.from(parts[0], 'base64url'));
      host = hosts.get(claims?.iss);
      if (!host || !verify(null, Buffer.from('filateron-cezeos-share-v1.' + parts[0]), host.key,
        Buffer.from(parts[1], 'base64url'))) throw new Error();
    } catch { throw problem(403, 'Подпись Filateron Share не прошла проверку.'); }
    const now = Date.now();
    if (claims.aud !== regionOrigin || claims.sub !== passportId || !active(host) ||
        (host.passportId && host.passportId !== passportId) ||
        claims.scope !== 'share.public.attach' || claims.access !== 'public' ||
        typeof claims.resourceId !== 'string' || !/^[A-Za-z0-9_-]{20,128}$/.test(claims.resourceId) ||
        !Number.isSafeInteger(claims.exp) || claims.exp <= now || claims.exp > now + 600000) {
      throw problem(403, 'Ресурс не подтверждён для публичного прикрепления этим паспортом.');
    }
    const url = new URL('/share/' + claims.resourceId, host.origin);
    return { url: url.href, domain: url.hostname, title: text(input.title, 120), description: text(input.description, 300),
      resourceId: claims.resourceId, service: 'filateron-share-v1',
      ...(['video', 'audio'].includes(claims.mediaKind) ? { mediaKind: claims.mediaKind } : {}) };
  }
  share.origins = [...hosts.keys()];
  share.enrollmentHosts = (member, requestOrigin) => {
    if (requestOrigin !== regionOrigin) return [];
    const passportId = ownPassport(member, requestOrigin);
    return [...hosts.values()].filter(host => host.enrollment && host.passportId === passportId)
      .map(host => ({ origin: host.origin, connected: active(host) }));
  };
  share.startEnrollment = startEnrollment;
  share.completeEnrollment = completeEnrollment;
  return share;
}
