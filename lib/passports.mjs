import { randomUUID } from 'node:crypto';

export function createPassports(db, { origin, regionOrigin, aquamarineIssuer, problem }) {
  if (origin && (new URL(origin).origin !== origin || !origin.startsWith('https://') ||
      origin !== regionOrigin || !aquamarineIssuer)) {
    throw new Error('Для CeZeOs ID требуется HTTPS origin этого региона и настроенный издатель Aquamarine.');
  }

  const fields = 'id, name, bio, created';
  const bySubject = db.prepare('SELECT ' + fields + ', public FROM passports WHERE issuer=? AND subject=?');
  const publicById = db.prepare('SELECT ' + fields + ' FROM passports WHERE id=? AND issuer=? AND public=1');
  const profileLink = db.prepare(`SELECT p.id FROM passports p JOIN aquamarine_links a
    ON a.issuer=p.issuer AND a.subject=p.subject WHERE a.member=? AND p.issuer=? AND p.public=1`);
  const linked = db.prepare('SELECT subject FROM aquamarine_links WHERE member=? AND issuer=?');
  const save = db.prepare(`INSERT INTO passports (id, issuer, subject, name, bio, public, created)
    VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(issuer,subject)
    DO UPDATE SET name=excluded.name,bio=excluded.bio,public=excluded.public
    RETURNING id,name,bio,created,public`);

  return {
    profileId(member, requestOrigin) {
      return origin && requestOrigin === origin ? profileLink.get(member, aquamarineIssuer)?.id : undefined;
    },
    own(member, requestOrigin) {
      if (!origin || requestOrigin !== origin) return { available: false };
      const link = member && linked.get(member, aquamarineIssuer);
      return { available: true, eligible: Boolean(link), passport: link ? bySubject.get(aquamarineIssuer, link.subject) ?? null : null };
    },
    get(id, requestOrigin) {
      return origin && requestOrigin === origin ? publicById.get(id, aquamarineIssuer) : undefined;
    },
    save(member, requestOrigin, { name, bio, public: visible }) {
      if (!origin || requestOrigin !== origin) throw problem(404, 'Издатель CeZeOs ID недоступен.');
      const link = linked.get(member, aquamarineIssuer);
      if (!link) throw problem(403, 'Сначала подтвердите аккаунт Aquamarine.');
      if (typeof name !== 'string' || !name.trim() || name.trim().length > 100 ||
          typeof bio !== 'string' || bio.trim().length > 1000 || typeof visible !== 'boolean') {
        throw problem(400, 'Проверьте имя, описание и видимость паспорта.');
      }
      return save.get(randomUUID(), aquamarineIssuer, link.subject, name.trim(), bio.trim(), Number(visible), Date.now());
    },
    hideFor(member) {
      db.prepare(`UPDATE passports SET public=0 WHERE (issuer, subject) =
        (SELECT issuer, subject FROM aquamarine_links WHERE member=?)`).run(member);
    }
  };
}
