import { createHash, randomUUID } from 'node:crypto';
import { acePackageLimit, importAcePackage } from '../public/ace-package.js';
import { problem, transaction } from './posts.mjs';

export const packageLimit = acePackageLimit;
const full = 'id, name, author, created, status';
const categories = ['general', 'contrast', 'minimal'];

export function createAceCatalog(db) {
  const countByOwner = db.prepare('SELECT count(*) AS total FROM ace_catalog WHERE owner=?');
  const countAll = db.prepare('SELECT count(*) AS total FROM ace_catalog');
  const insert = db.prepare(`INSERT INTO ace_catalog (id,owner,name,author,category,created,package)
    VALUES (?,?,?,?,?,?,?) RETURNING ${full}, category`);
  const owned = db.prepare(`SELECT ${full}, category FROM ace_catalog WHERE owner=? ORDER BY created DESC, id LIMIT 5`);
  const list = db.prepare(`SELECT t.id,COALESCE(latest.name,t.name) AS name,t.author,t.owner AS authorId,t.category,t.created,
      COALESCE(latest.version,1) AS version, COALESCE(sub.seen_version,0) AS seenVersion,
      round(avg(f.rating),1) AS rating, count(f.rating) AS ratings,
      COALESCE(viewer.favorite,0) AS favorite, viewer.rating AS ownRating
    FROM ace_catalog t
    LEFT JOIN ace_catalog_releases latest ON latest.id=(
      SELECT r.id FROM ace_catalog_releases r WHERE r.theme=t.id AND r.status='published' ORDER BY r.version DESC LIMIT 1
    )
    LEFT JOIN ace_catalog_subscriptions sub ON sub.theme=t.id AND sub.member=$viewer
    LEFT JOIN ace_catalog_feedback viewer ON viewer.theme=t.id AND viewer.member=$viewer
    LEFT JOIN ace_catalog_feedback f ON f.theme=t.id
    WHERE t.status='published' AND (?='' OR t.category=?) AND
      (?='' OR instr(ru_lower(COALESCE(latest.name,t.name)),ru_lower(?))>0 OR instr(ru_lower(t.author),ru_lower(?))>0) AND
      (?=0 OR viewer.favorite=1) AND (?='' OR t.owner=?) AND
      (?=0 OR (sub.member IS NOT NULL AND sub.seen_version<COALESCE(latest.version,1)))
    GROUP BY t.id
    ORDER BY CASE WHEN ?='popular' THEN count(f.rating) END DESC, t.created DESC, t.id LIMIT 50`);
  const favorite = db.prepare(`INSERT INTO ace_catalog_feedback (theme,member,favorite) VALUES (?,?,?)
    ON CONFLICT(theme,member) DO UPDATE SET favorite=excluded.favorite`);
  const rating = db.prepare(`INSERT INTO ace_catalog_feedback (theme,member,rating) VALUES (?,?,?)
    ON CONFLICT(theme,member) DO UPDATE SET rating=excluded.rating`);
  const report = db.prepare(`INSERT INTO ace_catalog_reports VALUES (?,?,?,?)
    ON CONFLICT(theme,member) DO UPDATE SET reason=excluded.reason,created=excluded.created`);
  const reports = db.prepare(`SELECT r.theme,r.reason,r.created,t.name
    FROM ace_catalog_reports r JOIN ace_catalog t ON r.theme=t.id
    WHERE t.status='published' ORDER BY r.created DESC LIMIT 100`);
  const download = db.prepare(`SELECT coalesce(pool.bytes,t.package) AS package FROM ace_catalog t
    LEFT JOIN ace_public_packages pool ON pool.hash=t.package_hash WHERE t.id=? AND t.status='published'`);
  const change = db.prepare("UPDATE ace_catalog SET status=? WHERE id=? RETURNING id,status");
  const pending = db.prepare(`SELECT ${full}, category FROM ace_catalog WHERE status='pending' ORDER BY created, id LIMIT 100`);
  const moderatorDownload = db.prepare('SELECT package,package_hash FROM ace_catalog WHERE id=?');
  const sharedPackage = db.prepare('SELECT bytes FROM ace_public_packages WHERE hash=?');
  const sharePackage = db.prepare('INSERT OR IGNORE INTO ace_public_packages VALUES (?,?)');
  const attachPackage = db.prepare("UPDATE ace_catalog SET package_hash=?,package=X'' WHERE id=?");
  const attachRelease = db.prepare("UPDATE ace_catalog_releases SET package_hash=?,package=X'' WHERE id=?");


  const published = db.prepare("SELECT 1 FROM ace_catalog WHERE id=? AND status='published'");
  const baseRelease = db.prepare("SELECT id,name,author,owner AS authorId,created FROM ace_catalog WHERE id=? AND status='published'");
  const releaseHistory = db.prepare(`SELECT version,name,notes,created FROM ace_catalog_releases
    WHERE theme=? AND status='published' ORDER BY version DESC`);
  const latestRelease = db.prepare(`SELECT r.version,coalesce(pool.bytes,r.package) AS package
    FROM ace_catalog_releases r JOIN ace_catalog t ON t.id=r.theme
    LEFT JOIN ace_public_packages pool ON pool.hash=r.package_hash
    WHERE r.theme=? AND r.status='published' AND t.status='published' ORDER BY r.version DESC LIMIT 1`);
  const oneRelease = db.prepare(`SELECT coalesce(pool.bytes,r.package) AS package
    FROM ace_catalog_releases r JOIN ace_catalog t ON t.id=r.theme
    LEFT JOIN ace_public_packages pool ON pool.hash=r.package_hash
    WHERE r.theme=? AND r.version=? AND r.status='published' AND t.status='published'`);
  const releaseForReview = db.prepare('SELECT package,package_hash FROM ace_catalog_releases WHERE id=?');
  const legacyPublishedReleases = db.prepare(`SELECT id,package,package_hash FROM ace_catalog_releases
    WHERE theme=? AND status='published' AND package_hash IS NULL`);
  const pendingReleases = db.prepare(`SELECT r.id,r.theme,r.name,r.version,r.notes,r.created,r.status,t.author,t.category
    FROM ace_catalog_releases r JOIN ace_catalog t ON t.id=r.theme WHERE r.status='pending' ORDER BY r.created,r.id LIMIT 100`);
  const ownedReleases = db.prepare(`SELECT r.id,r.theme,r.version,r.name,r.status FROM ace_catalog_releases r
    JOIN ace_catalog t ON t.id=r.theme WHERE t.owner=? ORDER BY r.created DESC,r.id LIMIT 100`);
  const releaseVersion = db.prepare('SELECT COALESCE(MAX(version),1) AS version FROM ace_catalog_releases WHERE theme=?');
  const pendingRelease = db.prepare("SELECT 1 FROM ace_catalog_releases WHERE theme=? AND status='pending'");
  const releaseOwner = db.prepare("SELECT owner FROM ace_catalog WHERE id=? AND status='published'");
  const insertRelease = db.prepare(`INSERT INTO ace_catalog_releases (id,theme,version,name,notes,created,package)
    VALUES (?,?,?,?,?,?,?) RETURNING id,theme,version,name,notes,created,status`);
  const reviewRelease = db.prepare(`UPDATE ace_catalog_releases SET status=?
    WHERE id=? AND EXISTS (SELECT 1 FROM ace_catalog WHERE id=theme AND status='published')
    RETURNING id,theme,version,status`);
  const releaseExists = db.prepare('SELECT 1 FROM ace_catalog_releases WHERE id=?');
  const subscription = db.prepare(`INSERT INTO ace_catalog_subscriptions VALUES (?,?,?)
    ON CONFLICT(theme,member) DO NOTHING`);
  const unsubscribe = db.prepare('DELETE FROM ace_catalog_subscriptions WHERE theme=? AND member=?');
  const seen = db.prepare(`UPDATE ace_catalog_subscriptions SET seen_version=max(seen_version,?)
    WHERE theme=? AND member=?`);

  async function decode(data) {
    if (typeof data !== 'string' || data.length > Math.ceil(packageLimit / 3) * 4 ||
        !/^[A-Za-z0-9+/]+={0,2}$/.test(data) || data.length % 4 !== 0) {
      throw problem(400, 'Приложите пакет .aqtheme.');
    }
    const bytes = Buffer.from(data, 'base64');
    if (bytes.length > packageLimit || bytes.toString('base64') !== data) throw problem(400, 'Недопустимый размер или формат пакета.');
    try {
      return { bytes, theme: await importAcePackage(new Blob([bytes])) };
    } catch (error) {
      throw problem(400, error.message);
    }
  }

  function packageBytes(record) {
    return record?.package_hash ? sharedPackage.get(record.package_hash)?.bytes : record?.package;
  }

  function storePublicPackage(id, record, attach) {
    if (record.package_hash) return;
    const bytes = record.package;
    const hash = createHash('sha256').update(bytes).digest('hex');
    sharePackage.run(hash, bytes);
    attach.run(hash, id);
  }

  return {
    list(query, category, member, favorites, sort, author = '', updates = false) {
      if (category && !categories.includes(category)) throw problem(400, 'Неизвестная категория.');
      return list.all({ $viewer: member ?? null }, category, category, query, query, query, Number(favorites),
        author, author, Number(updates), sort);
    },
    feedback(id, member, action, value) {
      return transaction(db, () => {
        if (!published.get(id)) throw problem(404, 'Тема недоступна.');
        if (action === 'favorite' && typeof value === 'boolean') favorite.run(id, member, Number(value));
        else if (action === 'rating' && Number.isInteger(value) && value >= 1 && value <= 5) rating.run(id, member, value);
        else if (action === 'subscribe' && value === true) subscription.run(id, member, latestRelease.get(id)?.version ?? 1);
        else if (action === 'subscribe' && value === false) unsubscribe.run(id, member);
        else if (action === 'seen' && Number.isInteger(value) && value >= 1 && (value === 1 || oneRelease.get(id, value))) {
          seen.run(value, id, member);
        }
        else if (action === 'report' && typeof value === 'string' && value.trim() && value.trim().length <= 500) {
          report.run(id, member, value.trim(), Date.now());
        } else throw problem(400, 'Некорректный отклик на тему.');
        return { saved: true };
      });
    },
    reports() { return reports.all(); },
    owned(owner) {
      const releases = ownedReleases.all(owner);
      return owned.all(owner).map(item => ({ ...item, releases: releases.filter(release => release.theme === item.id) }));
    },
    pending() { return [...pending.all(), ...pendingReleases.all()].sort((a, b) => a.created - b.created); },
    history(id) {
      const base = baseRelease.get(id);
      if (!base) throw problem(404, 'Тема недоступна.');
      return { ...base, releases: [...releaseHistory.all(id), { version: 1, name: base.name, notes: '', created: base.created }] };
    },
    package(id, moderator = false, version) {
      if (moderator) return packageBytes(releaseForReview.get(id) ?? moderatorDownload.get(id));
      if (version === 1) return download.get(id)?.package;
      if (version !== undefined) return oneRelease.get(id, version)?.package;
      return latestRelease.get(id)?.package ?? download.get(id)?.package;
    },
    review(id, status) {
      if (!['published', 'rejected'].includes(status)) throw problem(400, 'Укажите published или rejected.');
      return transaction(db, () => {
        const release = Boolean(releaseExists.get(id));
        const item = release ? reviewRelease.get(status, id) : change.get(status, id);
        if (!item) throw problem(404, 'Тема не найдена.');
        if (status === 'published') {
          if (release) storePublicPackage(id, releaseForReview.get(id), attachRelease);
          else {
            storePublicPackage(id, moderatorDownload.get(id), attachPackage);
            for (const previous of legacyPublishedReleases.all(id)) storePublicPackage(previous.id, previous, attachRelease);
          }
        }
        return item;
      });
    },
    async submitRelease(id, owner, { notes, data }) {
      if (releaseOwner.get(id)?.owner !== owner) throw problem(404, 'Тема недоступна.');
      if (typeof notes !== 'string' || !notes.trim() || notes.trim().length > 1000) {
        throw problem(400, 'Укажите изменения версии, до 1000 символов.');
      }
      const { bytes, theme } = await decode(data);
      return transaction(db, () => {
        if (releaseOwner.get(id)?.owner !== owner) throw problem(404, 'Тема недоступна.');
        const version = releaseVersion.get(id).version + 1;
        if (version > 20 || pendingRelease.get(id)) throw problem(409, 'Достигнут лимит версий или одна версия уже проверяется.');
        return insertRelease.get(randomUUID(), id, version, theme.name.trim(), notes.trim(), Date.now(), bytes);
      });
    },
    async submit(owner, author, { category, data }) {
      if (!categories.includes(category)) throw problem(400, 'Выберите категорию.');
      const { bytes, theme } = await decode(data);
      return transaction(db, () => {
        if (countByOwner.get(owner).total >= 5 || countAll.get().total >= 1000) {
          throw problem(409, 'Достигнут лимит тем в каталоге.');
        }
        return insert.get(randomUUID(), owner, theme.name.trim(), author, category, Date.now(), bytes);
      });
    }
  };
}
