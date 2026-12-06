// Пронумерованные миграции схемы CeZeOs (CZ-DB-001).
//
// Версия хранится в PRAGMA user_version. Базовая схема v0 — таблицы из
// store.mjs (CREATE TABLE IF NOT EXISTS), поэтому базы любого возраста
// приходят сюда в одинаковом виде. Каждая миграция выполняется в своей
// транзакции и только добавляет объекты: таблицы и данные не удаляются.
// Перед обновлением production update.mjs уже делает снимок базы.

import { createHash } from 'node:crypto';

export const migrations = [
  {
    version: 1,
    name: 'indexes',
    up: `
      CREATE INDEX IF NOT EXISTS posts_created_id ON posts (created DESC, id DESC);
      CREATE INDEX IF NOT EXISTS posts_author_created ON posts (author, created DESC, id DESC);
      CREATE INDEX IF NOT EXISTS posts_group_created ON posts (group_id, created DESC, id DESC);
      CREATE INDEX IF NOT EXISTS posts_kind_created ON posts (kind, created DESC, id DESC);
      CREATE INDEX IF NOT EXISTS reactions_post ON reactions (post);
      CREATE INDEX IF NOT EXISTS follows_target ON follows (target);
      CREATE INDEX IF NOT EXISTS memberships_group ON memberships (group_id, status);
      CREATE INDEX IF NOT EXISTS friendships_recipient ON friendships (recipient, status);
      CREATE INDEX IF NOT EXISTS sessions_expires ON sessions (expires);
    `
  },
  {
    version: 2,
    name: 'post-search',
    // Полнотекстовый поиск записей (CZ-PERF-003). Триграммы дают поиск
    // подстроки без учёта регистра, в том числе для кириллицы.
    up: `
      CREATE VIRTUAL TABLE IF NOT EXISTS posts_search USING fts5(
        body, title, credit, content='posts', content_rowid='rowid', tokenize='trigram'
      );
      INSERT INTO posts_search (posts_search) VALUES ('rebuild');
      CREATE TRIGGER IF NOT EXISTS posts_search_insert AFTER INSERT ON posts BEGIN
        INSERT INTO posts_search (rowid, body, title, credit) VALUES (new.rowid, new.body, new.title, new.credit);
      END;
      CREATE TRIGGER IF NOT EXISTS posts_search_delete AFTER DELETE ON posts BEGIN
        INSERT INTO posts_search (posts_search, rowid, body, title, credit) VALUES ('delete', old.rowid, old.body, old.title, old.credit);
      END;
      CREATE TRIGGER IF NOT EXISTS posts_search_update AFTER UPDATE OF body, title, credit ON posts BEGIN
        INSERT INTO posts_search (posts_search, rowid, body, title, credit) VALUES ('delete', old.rowid, old.body, old.title, old.credit);
        INSERT INTO posts_search (rowid, body, title, credit) VALUES (new.rowid, new.body, new.title, new.credit);
      END;
    `
  },
  {
    version: 3,
    name: 'posts-2',
    // Мягкое удаление, репосты и цитаты, счётчики без пересчёта (ТЗ §4.3, §5).
    // Счётчики поддерживаются триггерами в той же транзакции, что и действие.
    up: `
      ALTER TABLE posts ADD COLUMN updated INTEGER;
      ALTER TABLE posts ADD COLUMN deleted INTEGER;
      ALTER TABLE posts ADD COLUMN repost_of TEXT REFERENCES posts(id);
      ALTER TABLE posts ADD COLUMN via TEXT;
      ALTER TABLE posts ADD COLUMN quote INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE posts ADD COLUMN like_count INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE posts ADD COLUMN comment_count INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE posts ADD COLUMN repost_count INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE posts ADD COLUMN save_count INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE reactions ADD COLUMN created INTEGER;
      UPDATE posts SET
        like_count = (SELECT count(*) FROM reactions WHERE post = posts.id),
        comment_count = (SELECT count(*) FROM comments WHERE post = posts.id),
        save_count = (SELECT count(*) FROM bookmarks WHERE post = posts.id);
      CREATE UNIQUE INDEX posts_simple_repost ON posts (author, repost_of)
        WHERE repost_of IS NOT NULL AND quote = 0 AND deleted IS NULL;
      CREATE INDEX posts_repost_of ON posts (repost_of) WHERE repost_of IS NOT NULL;
      CREATE INDEX reactions_member_created ON reactions (member, created DESC);
      CREATE TRIGGER reactions_count_insert AFTER INSERT ON reactions BEGIN
        UPDATE posts SET like_count = like_count + 1 WHERE id = new.post; END;
      CREATE TRIGGER reactions_count_delete AFTER DELETE ON reactions BEGIN
        UPDATE posts SET like_count = max(0, like_count - 1) WHERE id = old.post; END;
      CREATE TRIGGER comments_count_insert AFTER INSERT ON comments BEGIN
        UPDATE posts SET comment_count = comment_count + 1 WHERE id = new.post; END;
      CREATE TRIGGER comments_count_delete AFTER DELETE ON comments BEGIN
        UPDATE posts SET comment_count = max(0, comment_count - 1) WHERE id = old.post; END;
      CREATE TRIGGER bookmarks_count_insert AFTER INSERT ON bookmarks BEGIN
        UPDATE posts SET save_count = save_count + 1 WHERE id = new.post; END;
      CREATE TRIGGER bookmarks_count_delete AFTER DELETE ON bookmarks BEGIN
        UPDATE posts SET save_count = max(0, save_count - 1) WHERE id = old.post; END;
      CREATE TRIGGER reposts_count_insert AFTER INSERT ON posts WHEN new.repost_of IS NOT NULL AND new.deleted IS NULL BEGIN
        UPDATE posts SET repost_count = repost_count + 1 WHERE id = new.repost_of; END;
      CREATE TRIGGER reposts_count_deleted AFTER UPDATE OF deleted ON posts
        WHEN new.repost_of IS NOT NULL AND old.deleted IS NULL AND new.deleted IS NOT NULL BEGIN
        UPDATE posts SET repost_count = max(0, repost_count - 1) WHERE id = new.repost_of; END;
      CREATE TRIGGER reposts_count_delete AFTER DELETE ON posts WHEN old.repost_of IS NOT NULL AND old.deleted IS NULL BEGIN
        UPDATE posts SET repost_count = max(0, repost_count - 1) WHERE id = old.repost_of; END;
    `
  },
  {
    version: 4,
    name: 'media',
    // Вложения записи (до 10), аватары, обложки и предпросмотры. Файлы лежат
    // на диске (data/media), в базе — метаданные. Старые BLOB из таблицы
    // attachments читаются как раньше и не копируются.
    up: `
      CREATE TABLE post_media (
        id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES profiles,
        post TEXT REFERENCES posts ON DELETE CASCADE, position INTEGER NOT NULL DEFAULT 0,
        purpose TEXT NOT NULL DEFAULT 'attachment',
        kind TEXT NOT NULL, mime TEXT, name TEXT NOT NULL DEFAULT '', size INTEGER NOT NULL DEFAULT 0,
        title TEXT NOT NULL DEFAULT '', meta TEXT NOT NULL DEFAULT '{}', preview TEXT,
        created INTEGER NOT NULL
      );
      CREATE INDEX post_media_post ON post_media (post, position);
      CREATE INDEX post_media_owner_staged ON post_media (owner, created) WHERE post IS NULL;
    `
  },
  {
    version: 5,
    name: 'profiles-2',
    up: `
      ALTER TABLE profiles ADD COLUMN created INTEGER;
      ALTER TABLE profiles ADD COLUMN avatar TEXT;
      ALTER TABLE profiles ADD COLUMN cover TEXT;
      ALTER TABLE follows ADD COLUMN created INTEGER;
      CREATE INDEX follows_target_created ON follows (target, created DESC);
      CREATE INDEX follows_member_created ON follows (member, created DESC);
    `
  },
  {
    version: 6,
    name: 'boards',
    // «Понравившееся» (reactions) и «Сохранённое» (bookmarks) — системные
    // коллекции без копирования данных; здесь только пользовательские доски
    // и настройки видимости системных.
    up: `
      CREATE TABLE boards (
        id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES profiles, title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '', visibility TEXT NOT NULL DEFAULT 'private'
          CHECK (visibility IN ('public','private')), created INTEGER NOT NULL
      );
      CREATE INDEX boards_owner ON boards (owner, created DESC);
      CREATE TABLE board_items (
        board TEXT NOT NULL REFERENCES boards ON DELETE CASCADE,
        post TEXT NOT NULL REFERENCES posts ON DELETE CASCADE,
        added INTEGER NOT NULL, PRIMARY KEY (board, post)
      );
      CREATE INDEX board_items_post ON board_items (post);
      CREATE INDEX board_items_added ON board_items (board, added DESC, post DESC);
      CREATE TABLE collection_settings (
        member TEXT NOT NULL REFERENCES profiles, kind TEXT NOT NULL CHECK (kind IN ('liked','saved')),
        visibility TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('public','private')),
        PRIMARY KEY (member, kind)
      );
    `
  },
  {
    version: 7,
    name: 'blocks',
    up: `
      CREATE TABLE blocks (
        member TEXT NOT NULL REFERENCES profiles, target TEXT NOT NULL REFERENCES profiles,
        created INTEGER NOT NULL, PRIMARY KEY (member, target)
      );
      CREATE INDEX blocks_target ON blocks (target);
    `
  },
  {
    version: 8,
    name: 'passports',
    up: `
      CREATE TABLE passports (
        id TEXT PRIMARY KEY, issuer TEXT NOT NULL, subject TEXT NOT NULL,
        name TEXT NOT NULL, bio TEXT NOT NULL, public INTEGER NOT NULL CHECK (public IN (0, 1)),
        created INTEGER NOT NULL, UNIQUE(issuer, subject)
      );
    `
  },
  {
    version: 9,
    name: 'czo-ledger',
    up: `
      CREATE TABLE czo_operations (
        sequence INTEGER PRIMARY KEY,
        operation_id TEXT NOT NULL UNIQUE,
        account_ref TEXT NOT NULL REFERENCES passports(id),
        delta INTEGER NOT NULL CHECK (delta BETWEEN -9007199254740991 AND 9007199254740991 AND delta <> 0),
        reason TEXT NOT NULL,
        timestamp INTEGER NOT NULL,
        idempotency_key TEXT NOT NULL,
        balance INTEGER NOT NULL CHECK (balance BETWEEN 0 AND 9007199254740991),
        UNIQUE (account_ref, idempotency_key)
      ) STRICT;
      CREATE INDEX czo_account_sequence ON czo_operations (account_ref, sequence DESC);
      CREATE INDEX czo_account_earnings ON czo_operations (account_ref, timestamp) WHERE delta > 0;
    `
  },
  {
    version: 10,
    name: 'ace-catalog',
    up: `
      CREATE TABLE ace_catalog (
        id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES profiles(id),
        name TEXT NOT NULL, author TEXT NOT NULL, category TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'published', 'rejected')),
        created INTEGER NOT NULL, package BLOB NOT NULL
      ) STRICT;
      CREATE INDEX ace_catalog_owner ON ace_catalog (owner, created DESC);
      CREATE INDEX ace_catalog_status ON ace_catalog (status, created DESC);
    `
  },
  {
    version: 11,
    name: 'ace-catalog-feedback',
    up: `
      CREATE TABLE ace_catalog_feedback (
        theme TEXT NOT NULL REFERENCES ace_catalog(id) ON DELETE CASCADE,
        member TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
        favorite INTEGER NOT NULL DEFAULT 0 CHECK (favorite IN (0,1)),
        rating INTEGER CHECK (rating BETWEEN 1 AND 5),
        PRIMARY KEY (theme, member)
      ) STRICT;
      CREATE INDEX ace_catalog_feedback_member ON ace_catalog_feedback (member, favorite);
      CREATE TABLE ace_catalog_reports (
        theme TEXT NOT NULL REFERENCES ace_catalog(id) ON DELETE CASCADE,
        member TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
        reason TEXT NOT NULL, created INTEGER NOT NULL,
        PRIMARY KEY (theme, member)
      ) STRICT;
    `
  },
  {
    version: 12,
    name: 'ace-catalog-releases',
    up: `
      CREATE TABLE ace_catalog_releases (
        id TEXT PRIMARY KEY, theme TEXT NOT NULL REFERENCES ace_catalog(id) ON DELETE CASCADE,
        version INTEGER NOT NULL CHECK (version BETWEEN 2 AND 20),
        name TEXT NOT NULL, notes TEXT NOT NULL, created INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'published', 'rejected')),
        package BLOB NOT NULL, UNIQUE (theme, version)
      ) STRICT;
      CREATE UNIQUE INDEX ace_release_one_pending ON ace_catalog_releases(theme) WHERE status='pending';
      CREATE INDEX ace_release_moderation ON ace_catalog_releases(status, created);
      CREATE TABLE ace_catalog_subscriptions (
        theme TEXT NOT NULL REFERENCES ace_catalog(id) ON DELETE CASCADE,
        member TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
        seen_version INTEGER NOT NULL CHECK (seen_version BETWEEN 1 AND 20),
        PRIMARY KEY (theme, member)
      ) STRICT;
      CREATE INDEX ace_subscription_member ON ace_catalog_subscriptions(member, theme);
    `
  },
  {
    version: 13,
    name: 'ace-sync',
    up: `
      CREATE TABLE ace_sync (
        member TEXT PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE,
        revision TEXT NOT NULL, envelope TEXT, changed INTEGER NOT NULL
      ) STRICT;
    `
  },
  {
    version: 14,
    name: 'czo-cosmetics',
    up: `
      CREATE TABLE czo_entitlements (
        account_ref TEXT NOT NULL REFERENCES passports(id), sku TEXT NOT NULL,
        operation_id TEXT NOT NULL UNIQUE REFERENCES czo_operations(operation_id),
        granted INTEGER NOT NULL, PRIMARY KEY (account_ref, sku)
      ) STRICT;
      CREATE TABLE czo_cosmetic_choices (
        account_ref TEXT NOT NULL REFERENCES passports(id), slot TEXT NOT NULL, sku TEXT NOT NULL,
        PRIMARY KEY (account_ref, slot),
        FOREIGN KEY (account_ref, sku) REFERENCES czo_entitlements(account_ref, sku) ON DELETE CASCADE
      ) STRICT;
    `
  },
  {
    version: 15,
    name: 'ace-page-themes',
    up: `
      CREATE TABLE ace_profile_themes (
        subject TEXT PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE,
        theme TEXT NOT NULL
      ) STRICT;
      CREATE TABLE ace_group_themes (
        subject TEXT PRIMARY KEY REFERENCES groups(id) ON DELETE CASCADE,
        theme TEXT NOT NULL
      ) STRICT;
    `
  },
  {
    version: 16,
    name: 'passport-premium',
    up: `
      CREATE TABLE passport_premium_operations (
        sequence INTEGER PRIMARY KEY, operation_id TEXT NOT NULL UNIQUE,
        account_ref TEXT NOT NULL REFERENCES passports(id), premium_until INTEGER,
        reason TEXT NOT NULL, created INTEGER NOT NULL, idempotency_key TEXT NOT NULL,
        UNIQUE (account_ref, idempotency_key),
        CHECK (premium_until IS NULL OR premium_until > created)
      ) STRICT;
      CREATE INDEX passport_premium_latest ON passport_premium_operations(account_ref, sequence DESC);
    `
  },
  {
    version: 17,
    name: 'public-ace-packages',
    up: `
      CREATE TABLE ace_public_packages (
        hash TEXT PRIMARY KEY, bytes BLOB NOT NULL CHECK (length(bytes) > 0)
      ) STRICT;
      ALTER TABLE ace_catalog ADD COLUMN package_hash TEXT REFERENCES ace_public_packages(hash);
      ALTER TABLE ace_catalog_releases ADD COLUMN package_hash TEXT REFERENCES ace_public_packages(hash);
      INSERT OR IGNORE INTO ace_public_packages (hash,bytes)
        SELECT ace_package_hash(package),package FROM ace_catalog WHERE status='published' AND length(package)>0;
      INSERT OR IGNORE INTO ace_public_packages (hash,bytes)
        SELECT ace_package_hash(r.package), r.package FROM ace_catalog_releases r
        JOIN ace_catalog t ON t.id=r.theme WHERE r.status='published' AND t.status='published' AND length(r.package)>0;
      UPDATE ace_catalog SET package_hash=ace_package_hash(package), package=X''
        WHERE status='published' AND length(package)>0;
      UPDATE ace_catalog_releases SET package_hash=ace_package_hash(package), package=X''
        WHERE status='published' AND length(package)>0
          AND EXISTS (SELECT 1 FROM ace_catalog WHERE id=theme AND status='published');
    `
  },
  {
    version: 18,
    name: 'filateron-host-enrollment',
    up: `
      CREATE TABLE filateron_host_enrollment (
        origin TEXT PRIMARY KEY,
        passport_id TEXT NOT NULL,
        fingerprint TEXT NOT NULL,
        nonce TEXT,
        expires INTEGER NOT NULL,
        linked INTEGER NOT NULL CHECK (linked IN (0,1))
      ) STRICT;
    `
  }
];

export const latestVersion = migrations.at(-1).version;

export function schemaVersion(db) {
  return db.prepare('PRAGMA user_version').get().user_version;
}

export function pendingMigrations(db) {
  const current = schemaVersion(db);
  if (current > latestVersion) {
    throw new Error(`База данных версии ${current} новее этой версии CeZeOs (${latestVersion}). Обновите приложение.`);
  }
  return migrations.filter(migration => migration.version > current);
}

export function migrate(db, log = () => {}) {
  db.function('ace_package_hash', { deterministic: true }, bytes => createHash('sha256').update(bytes).digest('hex'));
  const applied = [];
  for (const migration of pendingMigrations(db)) {
    db.exec('BEGIN IMMEDIATE');
    try {
      // Повторная проверка внутри блокировки: два процесса (сервер и
      // operator.mjs) могли начать одновременно.
      if (schemaVersion(db) >= migration.version) { db.exec('COMMIT'); continue; }
      db.exec(migration.up);
      db.exec(`PRAGMA user_version = ${migration.version}`);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw new Error(`Миграция ${migration.version} (${migration.name}) не выполнена: ${error.message}`);
    }
    applied.push(migration.version);
    log(`Схема обновлена до версии ${migration.version} (${migration.name}).`);
  }
  return applied;
}
