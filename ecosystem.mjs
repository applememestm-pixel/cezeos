import { aquaNickname, validAquaNickname } from './governance.mjs';
import { createHash, createPublicKey, randomBytes, verify } from 'node:crypto';

function fail(status,message) { throw Object.assign(new Error(message),{status}); }
function hash(value) { return createHash('sha256').update(value).digest('hex'); }
function fitProfileField(value, limit) {
  const clean = value.trim();
  return { value: clean.slice(0, limit).replace(/[\uD800-\uDBFF]$/, '').trimEnd(), shortened: clean.length > limit };
}

export function createEcosystem(db, region, env, onLink = () => {}) {
  const issuer=env.CEZEOS_AQUAMARINE_ISSUER;
  const encodedKey=env.CEZEOS_AQUAMARINE_PUBLIC_KEY;
  const active=Boolean(issuer && encodedKey && region.descriptor.origin);
  const telegramBridge = env.CEZEOS_AQUAMARINE_TELEGRAM_BRIDGE === '1';
  if (telegramBridge && (!active || env.CEZEOS_ID_ORIGIN !== region.descriptor.origin)) {
    throw new Error('Для переноса Telegram требуется доверенный Aquamarine и CeZeOs ID на этом регионе.');
  }
  let key;
  if (active) {
    const url=new URL(issuer);
    if (url.protocol!=='https:' || url.origin!==issuer) throw new Error('CEZEOS_AQUAMARINE_ISSUER должен быть HTTPS origin.');
    key=createPublicKey({key:JSON.parse(encodedKey),format:'jwk'});
    if (key.asymmetricKeyType!=='ed25519') throw new Error('Требуется публичный ключ Ed25519 Aquamarine.');
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS aquamarine_links (
      member TEXT PRIMARY KEY REFERENCES profiles, issuer TEXT NOT NULL, subject TEXT NOT NULL,
      linked_at INTEGER NOT NULL, UNIQUE(issuer,subject)
    );
    CREATE TABLE IF NOT EXISTS aquamarine_telegram_inherited (
      member TEXT PRIMARY KEY REFERENCES profiles ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS aquamarine_link_requests (
      member TEXT PRIMARY KEY REFERENCES profiles, challenge TEXT NOT NULL, expires INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS aquamarine_profile_copies (
      member TEXT PRIMARY KEY REFERENCES profiles, challenge TEXT NOT NULL, expires INTEGER NOT NULL,
      applied_proof TEXT, applied_fields INTEGER
    );
    CREATE TABLE IF NOT EXISTS aquamarine_community_requests (
      group_id TEXT PRIMARY KEY REFERENCES groups ON DELETE CASCADE,
      member TEXT NOT NULL REFERENCES profiles, challenge TEXT NOT NULL,
      handle TEXT NOT NULL, expires INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS aquamarine_community_bindings (
      group_id TEXT PRIMARY KEY REFERENCES groups ON DELETE CASCADE,
      member TEXT NOT NULL REFERENCES profiles, issuer TEXT NOT NULL, subject TEXT NOT NULL,
      community TEXT NOT NULL, handle TEXT NOT NULL, proof TEXT NOT NULL, linked_at INTEGER NOT NULL,
      UNIQUE(issuer,community)
    );
    CREATE TABLE IF NOT EXISTS aquamarine_crossposts (
      group_id TEXT NOT NULL REFERENCES groups ON DELETE CASCADE,
      operation TEXT NOT NULL, binding TEXT NOT NULL, body_hash TEXT NOT NULL,
      post_id TEXT NOT NULL, created INTEGER NOT NULL,
      PRIMARY KEY (group_id,operation)
    );
    CREATE INDEX IF NOT EXISTS aquamarine_crossposts_by_time ON aquamarine_crossposts (group_id,created);
  `);

  function linkFor(member) {
    return member ? db.prepare('SELECT issuer,subject,linked_at FROM aquamarine_links WHERE member=?').get(member) : null;
  }

  function verified(proof, domain) {
    if (!active) fail(503,'Подтверждение Aquamarine не настроено.');
    if (typeof proof !== 'string' || proof.length > 8192) fail(400,'Требуется подписанное подтверждение.');
    try {
      const parts = proof.split('.');
      if (parts.length !== 2 || !/^[\w-]+$/.test(parts[0]) || !/^[\w-]{86}$/.test(parts[1]) ||
          !verify(null,Buffer.from(domain+'.'+parts[0]),key,Buffer.from(parts[1],'base64url'))) throw new Error();
      const claims = JSON.parse(Buffer.from(parts[0],'base64url'));
      if (!claims || typeof claims !== 'object') throw new Error();
      return claims;
    } catch { fail(400,'Подпись Aquamarine не прошла проверку.'); }
  }

  function copyProfile(member, proof) {
    const link = linkFor(member);
    if (!link || link.issuer !== issuer) fail(403, 'Сначала подключите Aquamarine.');
    const claims = verified(proof, 'aquamarine-cezeos-profile-copy-v1');
    const request = db.prepare('SELECT * FROM aquamarine_profile_copies WHERE member=?').get(member);
    const now = Date.now();
    if (claims.iss !== issuer || claims.aud !== region.descriptor.origin || claims.sub !== link.subject ||
        claims.purpose !== 'profile-copy' || !Number.isSafeInteger(claims.exp) || claims.exp <= now ||
        claims.exp > now + 120000 || typeof claims.challenge !== 'string' || !/^[\w-]{43}$/.test(claims.challenge) ||
        !request || request.expires <= now || request.challenge !== hash(claims.challenge) ||
        typeof claims.profile?.name !== 'string' || typeof claims.profile?.bio !== 'string') {
      fail(403, 'Подтверждение не подходит к текущему запросу копирования.');
    }
    const name = fitProfileField(claims.profile.name, 45);
    if (!name.value) fail(400, 'В профиле Aquamarine нет имени.');
    return { request, name, bio: fitProfileField(claims.profile.bio, 350) };
  }

  function ownCommunity(group, member) {
    if (!member || !db.prepare('SELECT 1 FROM groups WHERE id=? AND owner=?').get(group, member)) {
      fail(403, 'Управлять связью может только владелец сообщества.');
    }
  }

  function bindingFor(group) {
    return db.prepare('SELECT * FROM aquamarine_community_bindings WHERE group_id=?').get(group);
  }

  function linkedSubject(proof, requestOrigin, domain, scopes) {
    const claims = verified(proof, domain);
    const now = Date.now();
    if (requestOrigin !== region.descriptor.origin || claims.iss !== issuer ||
        claims.aud !== requestOrigin || !scopes.includes(claims.scope) ||
        typeof claims.sub !== 'string' || !/^[A-Za-z0-9:_-]{1,128}$/.test(claims.sub) ||
        typeof claims.nonce !== 'string' || !/^[\w-]{43}$/.test(claims.nonce) ||
        !Number.isSafeInteger(claims.exp) || claims.exp <= now || claims.exp > now + 90000) {
      fail(403, 'Подписанный запрос недействителен.');
    }
    const member = db.prepare('SELECT member FROM aquamarine_links WHERE issuer=? AND subject=?').get(issuer,claims.sub)?.member;
    return { member, subject: claims.sub, nonce: claims.nonce, audience: issuer, scope: claims.scope };
  }

  function bindVerifiedAccount(existingMember, account, createMember) {
    const find = db.prepare('SELECT member FROM aquamarine_links WHERE issuer=? AND subject=?');
    const owners = new Set(account.subjects.map(subject => find.get(issuer, subject)?.member).filter(Boolean));
    if (owners.size > 1 || existingMember && owners.size && !owners.has(existingMember)) {
      fail(409, 'Обнаружены разные профили CeZeOs. Требуется подтверждение владельца.');
    }
    const member = existingMember ?? owners.values().next().value ?? createMember();
    const current = linkFor(member);
    if (current && (current.issuer !== issuer || !account.subjects.includes(current.subject))) {
      fail(409, 'Этот профиль подключён к другому аккаунту Aquamarine.');
    }
    if (!current) {
      db.prepare('INSERT INTO aquamarine_links VALUES (?,?,?,?)').run(member, issuer, account.subject, Date.now());
      onLink(issuer, account.subject, account.handle);
    }
    return member;
  }

  return {
    loginAccount(challenge, proof, createMember) {
      const claims = verified(proof, 'aquamarine-cezeos-link-v1');
      const now = Date.now();
      if (claims.iss !== issuer || claims.aud !== region.descriptor.origin ||
          claims.purpose !== 'link' || claims.challenge !== challenge || !validAquaNickname(claims.handle) ||
          typeof claims.sub !== 'string' || !/^[\w-]{43}$/.test(claims.sub) ||
          !Number.isSafeInteger(claims.exp) || claims.exp <= now || claims.exp > now + 300000) {
        fail(403, 'Подтверждение Aquamarine не подходит к запросу входа.');
      }
      const account = claims.account ?? { subject: claims.sub, subjects: [claims.sub] };
      if (!Array.isArray(account.subjects) || account.subjects[0] !== account.subject ||
          !account.subjects.includes(claims.sub) || account.subjects.length > 12 ||
          account.subjects.some(subject => typeof subject !== 'string' || !/^[\w-]{43}$/.test(subject))) {
        fail(403, 'Aquamarine передал некорректный аккаунт.');
      }
      return bindVerifiedAccount(null, { ...account, handle: claims.handle }, () => createMember(claims.handle));
    },
    async telegramAccount(telegramId) {
      if (!telegramBridge) return undefined;
      if (!telegramId) fail(403, 'Telegram не передал подтверждённый ID аккаунта.');
      const nonce = randomBytes(24).toString('base64url');
      const audience = region.descriptor.origin;
      const intent = region.telegramLookup({ iss: audience, aud: issuer, nonce, telegram_id: telegramId, exp: Date.now() + 30000 });
      const response = await fetch(issuer + '/v1/cezeos/telegram-lookup', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ intent }), redirect: 'error', signal: AbortSignal.timeout(5000)
      });
      if (!response.ok) fail(502, 'Aquamarine не подтвердил привязку Telegram.');
      const { proof } = await response.json();
      const claims = verified(proof, 'aquamarine-cezeos-telegram-link-v1');
      const now = Date.now();
      if (claims.iss !== issuer || claims.aud !== audience || claims.nonce !== nonce ||
          claims.telegram_id !== telegramId || !Number.isSafeInteger(claims.exp) ||
          claims.exp <= now || claims.exp > now + 30000) fail(403, 'Ответ Aquamarine не соответствует запросу.');
      if (claims.account === null) return null;
      const { handle, subject, subjects } = claims.account ?? {};
      if (!validAquaNickname(handle) || !Array.isArray(subjects) || subjects[0] !== subject || subjects.length > 12 ||
          subjects.some(entry => typeof entry !== 'string' || !/^[\w-]{43}$/.test(entry))) {
        fail(403, 'Некорректная привязка Aquamarine.');
      }
      return { handle, subject, subjects };
    },
    inheritTelegram(existingMember, account, createMember) {
      if (!account) {
        if (existingMember && db.prepare('SELECT 1 FROM aquamarine_telegram_inherited WHERE member=?').get(existingMember)) {
          fail(403, 'Аккаунт Telegram больше не подтверждён в Aquamarine.');
        }
        return existingMember ?? createMember();
      }
      const member = bindVerifiedAccount(existingMember, account, createMember);
      db.prepare('INSERT OR IGNORE INTO aquamarine_telegram_inherited VALUES (?)').run(member);
      return member;
    },
    communityBinding(member, group) {
      ownCommunity(group, member);
      const current = bindingFor(group);
      return { available: active && Boolean(linkFor(member)), binding: current ? { handle: current.handle } : null };
    },
    startCommunityBinding(member, group, handle) {
      ownCommunity(group, member);
      const link = linkFor(member);
      if (!active || link?.issuer !== issuer) fail(403, 'Сначала подключите Aquamarine.');
      if (bindingFor(group)) fail(409, 'Сообщество уже связано.');
      if (typeof handle !== 'string') fail(400, 'Укажите публичное имя сообщества Aquamarine.');
      const community = handle.trim().replace(/^@/, '').toLowerCase();
      if (!validAquaNickname(community)) fail(400, 'Укажите публичное имя сообщества Aquamarine.');
      const challenge = randomBytes(32).toString('base64url');
      db.prepare(`INSERT INTO aquamarine_community_requests (group_id,member,challenge,handle,expires) VALUES (?,?,?,?,?)
        ON CONFLICT(group_id) DO UPDATE SET member=excluded.member,challenge=excluded.challenge,
          handle=excluded.handle,expires=excluded.expires`).run(group, member, hash(challenge), community, Date.now() + 300000);
      return { purpose: 'community-bind', challenge, audience: region.descriptor.origin, issuer,
        group, community, expiresIn: 300 };
    },
    finishCommunityBinding(member, group, proof) {
      ownCommunity(group, member);
      const claims = verified(proof, 'aquamarine-cezeos-community-bind-v1');
      const link = linkFor(member);
      const now = Date.now();
      if (link?.issuer !== issuer || claims.iss !== issuer || claims.aud !== region.descriptor.origin ||
          claims.sub !== link.subject || claims.purpose !== 'community-bind' || claims.group !== group ||
          typeof claims.community !== 'string' || !/^grp_[A-Za-z0-9_-]{1,60}$/.test(claims.community) ||
          typeof claims.handle !== 'string' || !validAquaNickname(claims.handle) ||
          typeof claims.challenge !== 'string' || !/^[\w-]{43}$/.test(claims.challenge) ||
          !Number.isSafeInteger(claims.exp) || claims.exp <= now || claims.exp > now + 120000) {
        fail(403, 'Подтверждение связи недействительно.');
      }
      const digest = hash(proof);
      const current = bindingFor(group);
      if (current?.proof === digest) return { binding: { handle: current.handle } };
      if (current) fail(409, 'Сообщество уже связано.');
      const request = db.prepare('SELECT * FROM aquamarine_community_requests WHERE group_id=?').get(group);
      if (!request || request.expires <= now || request.member !== member || request.handle !== claims.handle ||
          request.challenge !== hash(claims.challenge)) fail(403, 'Подтверждение не соответствует запросу.');
      if (db.prepare('SELECT 1 FROM aquamarine_community_bindings WHERE issuer=? AND community=?').get(issuer, claims.community)) {
        fail(409, 'Это сообщество Aquamarine уже связано.');
      }
      db.prepare(`INSERT INTO aquamarine_community_bindings
        (group_id,member,issuer,subject,community,handle,proof,linked_at) VALUES (?,?,?,?,?,?,?,?)`)
        .run(group, member, issuer, link.subject, claims.community, claims.handle, digest, now);
      db.prepare('DELETE FROM aquamarine_community_requests WHERE group_id=?').run(group);
      return { binding: { handle: claims.handle } };
    },
    removeCommunityBinding(member, group) {
      ownCommunity(group, member);
      db.prepare('DELETE FROM aquamarine_community_bindings WHERE group_id=?').run(group);
      db.prepare('DELETE FROM aquamarine_community_requests WHERE group_id=?').run(group);
      return { binding: null };
    },
    prepareCrosspost(member, group) {
      ownCommunity(group, member);
      const current = bindingFor(group);
      const link = linkFor(member);
      if (!current || current.member !== member || current.issuer !== issuer || current.subject !== link?.subject) {
        fail(403, 'Сначала свяжите сообщества.');
      }
      const destination = db.prepare('SELECT name,closed FROM groups WHERE id=?').get(group);
      if (destination.closed) fail(403, 'Кросспостинг доступен только в открытое сообщество.');
      const request = { purpose: 'community-crosspost', audience: region.descriptor.origin, issuer,
        group, community: current.handle, communityId: current.community, binding: current.proof,
        challenge: randomBytes(32).toString('base64url'), destination: destination.name, closed: Boolean(destination.closed),
        exp: Date.now() + 600000 };
      return { ...request, intent: region.crosspostIntent({ ...request, subject: link.subject }) };
    },
    publishCrosspost(proof, body, requestOrigin, create) {
      const claims = verified(proof, 'aquamarine-cezeos-community-crosspost-v1');
      const now = Date.now();
      if (requestOrigin !== region.descriptor.origin || claims.iss !== issuer || claims.aud !== requestOrigin ||
          claims.purpose !== 'community-crosspost' || typeof claims.group !== 'string' ||
          typeof claims.operation !== 'string' || !/^[\w-]{43}$/.test(claims.operation) ||
          typeof body !== 'string' || !body.trim() || body.length > 4000 || hash(body) !== claims.bodyHash ||
          !Number.isSafeInteger(claims.exp) || claims.exp <= now || claims.exp > now + 90000) {
        fail(403, 'Подтверждение публикации недействительно.');
      }
      const current = bindingFor(claims.group);
      if (!current || current.issuer !== issuer || current.subject !== claims.sub ||
          current.community !== claims.community || current.proof !== claims.binding || linkFor(current.member)?.subject !== claims.sub) {
        fail(403, 'Связь сообществ отозвана или изменилась.');
      }
      ownCommunity(claims.group, current.member);
      const group = db.prepare('SELECT closed FROM groups WHERE id=?').get(claims.group);
      if (group.closed || claims.closed !== false) fail(409, 'Кросспостинг доступен только для публичных записей.');
      const receipt = db.prepare('SELECT * FROM aquamarine_crossposts WHERE group_id=? AND operation=?').get(claims.group, claims.operation);
      if (receipt) {
        if (receipt.binding !== claims.binding || receipt.body_hash !== claims.bodyHash) fail(409, 'Запрос уже использован для другой записи.');
        if (!db.prepare('SELECT 1 FROM posts WHERE id=? AND deleted IS NULL').get(receipt.post_id)) fail(410, 'Публикация удалена.');
        return { post: receipt.post_id, created: false };
      }
      const count = db.prepare('SELECT count(*) AS total FROM aquamarine_crossposts WHERE group_id=? AND created>?')
        .get(claims.group, now - 3600000).total;
      if (count >= 30) fail(429, 'Достигнут часовой лимит кросспостинга.');
      const post = create(current.member, claims.group, body);
      db.prepare('INSERT INTO aquamarine_crossposts VALUES (?,?,?,?,?,?)')
        .run(claims.group, claims.operation, claims.binding, claims.bodyHash, post, now);
      return { post, created: true };
    },
    startProfileCopy(member) {
      const link = linkFor(member);
      if (!active || !link || link.issuer !== issuer) fail(403, 'Сначала подключите Aquamarine.');
      const challenge = randomBytes(32).toString('base64url');
      db.prepare(`INSERT INTO aquamarine_profile_copies (member,challenge,expires) VALUES (?,?,?)
        ON CONFLICT(member) DO UPDATE SET challenge=excluded.challenge,expires=excluded.expires,
          applied_proof=NULL,applied_fields=NULL`).run(member, hash(challenge), Date.now() + 300000);
      return { challenge, audience: region.descriptor.origin, issuer, expiresIn: 300, purpose: 'profile-copy' };
    },
    previewProfileCopy(member, proof) {
      const { request, name, bio } = copyProfile(member, proof);
      if (request.applied_proof) fail(409, 'Запрос уже применён.');
      return { name: name.value, bio: bio.value, shortened: name.shortened || bio.shortened };
    },
    applyProfileCopy(member, proof, fields) {
      if (!Array.isArray(fields) || !fields.length || fields.length > 2 ||
          fields.some(field => field !== 'name' && field !== 'bio') || new Set(fields).size !== fields.length) {
        fail(400, 'Выберите имя, описание или оба поля.');
      }
      const { request, name, bio } = copyProfile(member, proof);
      const selected = Number(fields.includes('name')) + 2 * Number(fields.includes('bio'));
      const digest = hash(proof);
      if (request.applied_proof) {
        if (request.applied_proof !== digest || request.applied_fields !== selected) fail(409, 'Запрос уже применён.');
        return { applied: true };
      }
      db.prepare('UPDATE profiles SET name=coalesce(?,name),bio=coalesce(?,bio) WHERE id=?')
        .run(selected & 1 ? name.value : null, selected & 2 ? bio.value : null, member);
      db.prepare('UPDATE aquamarine_profile_copies SET applied_proof=?,applied_fields=? WHERE member=?')
        .run(digest, selected, member);
      return { applied: true };
    },
    entitlementSubject(proof, requestOrigin) {
      return linkedSubject(proof,requestOrigin,'aquamarine-cezeos-entitlements-v1',['ace.cosmetics.read','ace.entitlements.read']);
    },
    shareSubject(proof, requestOrigin) {
      return linkedSubject(proof,requestOrigin,'aquamarine-cezeos-share-v1',['share.public.verify']);
    },
    view(member) { return {available:active, issuer:active?issuer:null, linked:Boolean(linkFor(member))}; },
    start(member) {
      if(!active) fail(503,'Подтверждение Aquamarine не настроено.');
      const challenge=randomBytes(32).toString('base64url');
      db.prepare(`INSERT INTO aquamarine_link_requests VALUES (?,?,?) ON CONFLICT(member)
        DO UPDATE SET challenge=excluded.challenge,expires=excluded.expires`).run(member,hash(challenge),Date.now()+300000);
      return {challenge,audience:region.descriptor.origin,issuer,expiresIn:300};
    },
    finish(member, proof) {
      const claims=verified(proof,'aquamarine-cezeos-link-v1');
      const request=db.prepare('SELECT challenge,expires FROM aquamarine_link_requests WHERE member=?').get(member);
      const now=Date.now();
      if(!claims || claims.iss!==issuer || claims.aud!==region.descriptor.origin || claims.purpose!=='link' ||
        typeof claims.sub!=='string' || !/^[A-Za-z0-9:_-]{1,128}$/.test(claims.sub) ||
        !Number.isSafeInteger(claims.exp) || claims.exp<=now || claims.exp>now+300000 ||
        typeof claims.challenge!=='string' || !/^[\w-]{43}$/.test(claims.challenge) ||
        !request || request.expires<=now || request.challenge!==hash(claims.challenge)) fail(400,'Подтверждение не подходит к текущему запросу.');
      const nickname=aquaNickname(claims.handle);
      if (claims.handle!==undefined && !validAquaNickname(nickname)) fail(400,'Некорректный ник Aquamarine.');
      const existing=linkFor(member);
      const owner=db.prepare('SELECT member FROM aquamarine_links WHERE issuer=? AND subject=?').get(issuer,claims.sub);
      if ((existing && (existing.issuer!==issuer || existing.subject!==claims.sub)) || (owner && owner.member!==member)) {
        fail(409,'Этот аккаунт уже подключён к другому профилю или требуется отключить предыдущую привязку.');
      }
      if (!existing) db.prepare('INSERT INTO aquamarine_links VALUES (?,?,?,?)').run(member,issuer,claims.sub,now);
      onLink(issuer,claims.sub,nickname);
      db.prepare('DELETE FROM aquamarine_link_requests WHERE member=?').run(member);
      return {linked:true};
    },
    unlink(member) {
      db.prepare('DELETE FROM aquamarine_links WHERE member=?').run(member);
      db.prepare('DELETE FROM aquamarine_link_requests WHERE member=?').run(member);
      db.prepare('DELETE FROM aquamarine_profile_copies WHERE member=?').run(member);
      db.prepare('DELETE FROM aquamarine_community_bindings WHERE member=?').run(member);
      db.prepare('DELETE FROM aquamarine_community_requests WHERE member=?').run(member);
      return {linked:false};
    },
    grant(member, challenge) {
      const link=linkFor(member);
      if(!active || !link || link.issuer!==issuer) fail(403,'Сначала подключите Aquamarine.');
      if(typeof challenge!=='string' || !/^[\w-]{43}$/.test(challenge)) fail(400,'Требуется запрос от Aquamarine.');
      return region.ecosystemGrant({
        iss:region.descriptor.origin, aud:issuer, sub:member, aquamarineSubject:link.subject,
        challenge, exp:Date.now()+60000, permissions:['cezeos.badge','cezeos.profile'],
        profile:region.descriptor.origin+'/socials#profile/'+encodeURIComponent(member)
      });
    }
  };
}
