import { tagsIn } from '../lib/tags.mjs';

// Пронумерованные миграции схемы CeZeOs (CZ-DB-001).
//
// Версия хранится в PRAGMA user_version. Базовая схема v0 — таблицы из
// store.mjs (CREATE TABLE IF NOT EXISTS), поэтому базы любого возраста
// приходят сюда в одинаковом виде. Каждая миграция выполняется в своей
// транзакции и только добавляет объекты: таблицы и данные не удаляются.
// Перед обновлением production update.mjs уже делает снимок базы.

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
    name: 'threaded-comments',
    up: `
      ALTER TABLE comments ADD COLUMN parent TEXT REFERENCES comments(id) ON DELETE CASCADE;
      ALTER TABLE comments ADD COLUMN root TEXT REFERENCES comments(id) ON DELETE CASCADE;
      ALTER TABLE comments ADD COLUMN depth INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE comments ADD COLUMN deleted INTEGER;
      ALTER TABLE comments ADD COLUMN likes INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE comments ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0;
      CREATE INDEX comments_parent_created ON comments (parent, created, id);
      CREATE INDEX comments_root ON comments (root);
      CREATE INDEX comments_post_roots_new ON comments (post, pinned DESC, created DESC, id DESC) WHERE parent IS NULL;
      CREATE INDEX comments_post_roots_top ON comments (post, pinned DESC, likes DESC, created DESC, id DESC) WHERE parent IS NULL;
      CREATE UNIQUE INDEX comments_one_pin ON comments (post) WHERE pinned = 1;
      CREATE TABLE comment_likes (
        member TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
        comment TEXT NOT NULL REFERENCES comments(id) ON DELETE CASCADE, PRIMARY KEY (member, comment)
      );
      CREATE INDEX comment_likes_comment ON comment_likes (comment);
      CREATE TABLE comment_reports (
        member TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
        comment TEXT NOT NULL REFERENCES comments(id) ON DELETE CASCADE,
        reason TEXT NOT NULL, created INTEGER NOT NULL, PRIMARY KEY (member, comment)
      );
      CREATE INDEX comment_reports_comment ON comment_reports (comment);
      CREATE TRIGGER comment_likes_insert AFTER INSERT ON comment_likes BEGIN
        UPDATE comments SET likes = likes + 1 WHERE id = new.comment; END;
      CREATE TRIGGER comment_likes_delete AFTER DELETE ON comment_likes BEGIN
        UPDATE comments SET likes = max(0, likes - 1) WHERE id = old.comment; END;
      DROP TRIGGER comments_count_delete;
      CREATE TRIGGER comments_count_delete AFTER DELETE ON comments WHEN old.deleted IS NULL BEGIN
        UPDATE posts SET comment_count = max(0, comment_count - 1) WHERE id = old.post; END;
      CREATE TRIGGER comments_count_tombstone AFTER UPDATE OF deleted ON comments
        WHEN old.deleted IS NULL AND new.deleted IS NOT NULL BEGIN
        UPDATE posts SET comment_count = max(0, comment_count - 1) WHERE id = old.post; END;
    `
  },
  {
    version: 9,
    name: 'community-roles',
    up: `
      ALTER TABLE memberships ADD COLUMN role TEXT NOT NULL DEFAULT 'member'
        CHECK (role IN ('member','editor','moderator','admin'));
      ALTER TABLE groups ADD COLUMN tabs TEXT;
      ALTER TABLE posts ADD COLUMN as_group INTEGER NOT NULL DEFAULT 0 CHECK (as_group IN (0,1));
      ALTER TABLE posts ADD COLUMN pinned_by TEXT REFERENCES profiles(id) ON DELETE SET NULL;
      CREATE TABLE community_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT, community TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
        actor TEXT REFERENCES profiles(id) ON DELETE SET NULL, action TEXT NOT NULL,
        target TEXT NOT NULL, created INTEGER NOT NULL
      );
      CREATE INDEX community_log_cursor ON community_log (community, id DESC);
    `
  },
  {
    version: 10,
    name: 'discovery',
    up: `
      CREATE VIRTUAL TABLE profiles_search USING fts5(name,handle,content='profiles',tokenize='trigram');
      CREATE VIRTUAL TABLE groups_search USING fts5(name,bio,content='groups',tokenize='trigram');
      INSERT INTO profiles_search(profiles_search) VALUES ('rebuild');
      INSERT INTO groups_search(groups_search) VALUES ('rebuild');
      CREATE TRIGGER profiles_search_insert AFTER INSERT ON profiles BEGIN
        INSERT INTO profiles_search(rowid,name,handle) VALUES(new.rowid,new.name,new.handle); END;
      CREATE TRIGGER profiles_search_delete AFTER DELETE ON profiles BEGIN
        INSERT INTO profiles_search(profiles_search,rowid,name,handle) VALUES('delete',old.rowid,old.name,old.handle); END;
      CREATE TRIGGER profiles_search_update AFTER UPDATE OF name,handle ON profiles BEGIN
        INSERT INTO profiles_search(profiles_search,rowid,name,handle) VALUES('delete',old.rowid,old.name,old.handle);
        INSERT INTO profiles_search(rowid,name,handle) VALUES(new.rowid,new.name,new.handle); END;
      CREATE TRIGGER groups_search_insert AFTER INSERT ON groups BEGIN
        INSERT INTO groups_search(rowid,name,bio) VALUES(new.rowid,new.name,new.bio); END;
      CREATE TRIGGER groups_search_delete AFTER DELETE ON groups BEGIN
        INSERT INTO groups_search(groups_search,rowid,name,bio) VALUES('delete',old.rowid,old.name,old.bio); END;
      CREATE TRIGGER groups_search_update AFTER UPDATE OF name,bio ON groups BEGIN
        INSERT INTO groups_search(groups_search,rowid,name,bio) VALUES('delete',old.rowid,old.name,old.bio);
        INSERT INTO groups_search(rowid,name,bio) VALUES(new.rowid,new.name,new.bio); END;
      CREATE TABLE trending (post TEXT PRIMARY KEY REFERENCES posts(id) ON DELETE CASCADE, score INTEGER NOT NULL);
      CREATE INDEX trending_rank ON trending(score DESC,post DESC);
      CREATE TABLE notifications (
        id INTEGER PRIMARY KEY AUTOINCREMENT, recipient TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
        actor TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE, type TEXT NOT NULL, object TEXT NOT NULL,
        count INTEGER NOT NULL, updated INTEGER NOT NULL, read_at INTEGER
      );
      CREATE UNIQUE INDEX notifications_unread ON notifications(recipient,type,object) WHERE read_at IS NULL;
      CREATE INDEX notifications_recipient ON notifications(recipient,updated DESC,id DESC);
      CREATE TABLE notification_jobs (
        id INTEGER PRIMARY KEY AUTOINCREMENT, recipient TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
        actor TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE, type TEXT NOT NULL,
        object TEXT NOT NULL, created INTEGER NOT NULL
      );
      CREATE TRIGGER notify_comment AFTER INSERT ON comments BEGIN
        INSERT INTO notification_jobs (recipient,actor,type,object,created)
        SELECT coalesce(parent.author,p.author),new.author,'comment',p.id,new.created FROM posts p
          LEFT JOIN comments parent ON parent.id=new.parent
          WHERE p.id=new.post AND coalesce(parent.author,p.author)<>new.author; END;
      CREATE TRIGGER notify_like AFTER INSERT ON reactions WHEN new.created IS NOT NULL BEGIN
        INSERT INTO notification_jobs (recipient,actor,type,object,created)
        SELECT author,new.member,'like',id,new.created FROM posts WHERE id=new.post AND author<>new.member; END;
      CREATE TRIGGER notify_follow AFTER INSERT ON follows WHEN new.created IS NOT NULL AND new.target<>new.member BEGIN
        INSERT INTO notification_jobs (recipient,actor,type,object,created) VALUES(new.target,new.member,'follow',new.target,new.created); END;
      CREATE TRIGGER notify_repost AFTER INSERT ON posts WHEN new.repost_of IS NOT NULL BEGIN
        INSERT INTO notification_jobs (recipient,actor,type,object,created)
        SELECT author,new.author,'repost',id,new.created FROM posts WHERE id=new.repost_of AND author<>new.author; END;
    `
  },
  {
    version: 11,
    name: 'hashtags',
    up: `
      CREATE TABLE hashtags (
        tag TEXT NOT NULL, post TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
        PRIMARY KEY (tag,post)
      );
      CREATE INDEX hashtags_post ON hashtags(post,tag);
      INSERT INTO hashtags (tag,post)
        SELECT j.value,p.id FROM posts p,json_each(cezeos_tags(p.title||' '||p.body)) j WHERE p.deleted IS NULL;
      CREATE TRIGGER hashtags_insert AFTER INSERT ON posts WHEN new.deleted IS NULL BEGIN
        INSERT INTO hashtags(tag,post) SELECT value,new.id FROM json_each(cezeos_tags(new.title||' '||new.body)); END;
      CREATE TRIGGER hashtags_update AFTER UPDATE OF title,body,deleted ON posts BEGIN
        DELETE FROM hashtags WHERE post=old.id;
        INSERT INTO hashtags(tag,post) SELECT value,new.id FROM json_each(cezeos_tags(new.title||' '||new.body)) WHERE new.deleted IS NULL; END;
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
  db.function('cezeos_tags', {deterministic:true},value=>JSON.stringify(tagsIn(value)));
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
