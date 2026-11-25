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
