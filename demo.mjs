// Деморежим и демонстрационные данные (CZ-SEC-001, укрепление после PR #1).
//
// 1. demoStartupProblems(env) — сервер с CEZEOS_ALLOW_DEMO=1 не запускается,
//    если окружение похоже на публичное развёртывание.
// 2. demoRequestAllowed(req)   — деморегистрация только для запроса, который
//    действительно пришёл с этой машины напрямую, а не через обратный прокси.
// 3. sampleCatalog / purgeSampleData — операторская очистка старых демоданных,
//    записанных в production-базы до PR #1.

const loopbackNames = new Set(['127.0.0.1', '::1', '[::1]', 'localhost']);
const loopbackHost = /^(localhost|127\.0\.0\.1)(:\d+)?$/;
const loopbackPeers = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

// Заголовки, которые добавляют обратные прокси (Caddy, nginx с proxy_set_header,
// Traefik, HAProxy, Cloudflare и т. п.). Сервер не доверяет их значениям и не
// пытается по ним восстановить адрес клиента: само их наличие означает, что
// TCP-соединение с loopback принадлежит прокси, а не человеку за этой машиной.
export const forwardingHeaders = [
  'forwarded', 'x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto', 'x-forwarded-port',
  'x-real-ip', 'x-client-ip', 'x-cluster-client-ip', 'true-client-ip', 'cf-connecting-ip',
  'fastly-client-ip', 'x-original-forwarded-for', 'via'
];

export function demoRequested(env) {
  return env.CEZEOS_ALLOW_DEMO === '1';
}

// CEZEOS_SAMPLE_DATA=1 тоже записывает демоданные в базу — проверяется так же.
export function sampleDataRequested(env) {
  return demoRequested(env) || env.CEZEOS_SAMPLE_DATA === '1';
}

export function demoStartupProblems(env) {
  if (!sampleDataRequested(env)) return [];
  const problems = [];
  if (env.NODE_ENV === 'production') problems.push('NODE_ENV=production (так запускается образ Docker)');
  const bind = env.CEZEOS_BIND || '127.0.0.1';
  if (!loopbackNames.has(bind)) problems.push(`CEZEOS_BIND=${bind} принимает соединения не только с этой машины`);
  if (env.CEZEOS_PUBLIC_ORIGIN) {
    let hostname = null;
    try { hostname = new URL(env.CEZEOS_PUBLIC_ORIGIN).hostname; } catch {}
    if (!loopbackNames.has(hostname)) problems.push(`CEZEOS_PUBLIC_ORIGIN=${env.CEZEOS_PUBLIC_ORIGIN} — публичный адрес`);
  }
  if (env.CEZEOS_TELEGRAM_CLIENT_ID || env.CEZEOS_TELEGRAM_CLIENT_SECRET) {
    problems.push('настроен вход через Telegram — это сервер с настоящими участниками');
  }
  return problems;
}

export function assertDemoStartupSafe(env) {
  const problems = demoStartupProblems(env);
  if (!problems.length) return;
  throw new Error('CEZEOS_ALLOW_DEMO=1 и CEZEOS_SAMPLE_DATA=1 разрешены только для локального запуска на машине разработчика. ' +
    'Сервер не запущен: ' + problems.join('; ') + '. Уберите эти переменные или задайте им значение 0.');
}

export function proxied(headers) {
  return forwardingHeaders.some(name => headers[name] !== undefined);
}

export function demoRequestAllowed(allowed, { headers, socket }) {
  return Boolean(allowed) && loopbackHost.test(headers.host || '') &&
    loopbackPeers.has(socket.remoteAddress) && !proxied(headers);
}

// Точные подписи демоданных из store.mjs (seed). Строка удаляется, только если
// совпадают и идентификатор, и второй признак (handle, владелец, автор): так
// очистка не заденет настоящую запись, даже если её ID случайно совпал.
export const sampleCatalog = {
  profiles: [['liza', 'liza.moroz'], ['misha', 'nord'], ['anya', 'vetrova']],
  groups: [['quiet-frame', 'anya'], ['low-frequency', 'misha'], ['archive', 'liza']],
  posts: [['after-rain', 'liza'], ['nord-track', 'misha'], ['archive-note', 'anya']],
  comments: [['sample-comment', 'anya']],
  wiki: [['cezeos', 1, 'anya']]
};

function tableExists(db, name) {
  return Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name));
}

function tableHasColumn(db, table, column) {
  return db.prepare(`SELECT 1 FROM pragma_table_info('${table}') WHERE name = ?`).get(column) !== undefined;
}

function list(values) {
  return '(' + values.map(() => '?').join(',') + ')';
}

// Находит демоданные и всё, что от них зависит. Ничего не меняет.
export function inspectSampleData(db) {
  const profiles = sampleCatalog.profiles
    .filter(([id, handle]) => db.prepare('SELECT 1 FROM profiles WHERE id = ? AND handle = ?').get(id, handle))
    .map(([id]) => id);
  const groups = profiles.length ? sampleCatalog.groups
    .filter(([id, owner]) => profiles.includes(owner) && db.prepare('SELECT 1 FROM groups WHERE id = ? AND owner = ?').get(id, owner))
    .map(([id]) => id) : [];
  const P = profiles.length ? list(profiles) : '(NULL)';
  const G = groups.length ? list(groups) : '(NULL)';
  const count = (sql, ...values) => db.prepare(sql).get(...values).n;
  const realPostsInGroups = db.prepare(`SELECT id, author, group_id FROM posts
    WHERE group_id IN ${G} AND author NOT IN ${P}`).all(...groups, ...profiles);
  const report = {
    profiles, groups,
    demoPosts: count(`SELECT count(*) AS n FROM posts WHERE author IN ${P}`, ...profiles),
    demoComments: count(`SELECT count(*) AS n FROM comments WHERE author IN ${P}`, ...profiles),
    demoReactions: count(`SELECT count(*) AS n FROM reactions WHERE member IN ${P}`, ...profiles),
    demoWikiRevisions: count(`SELECT count(*) AS n FROM wiki WHERE author IN ${P}`, ...profiles),
    realCommentsOnDemoPosts: count(`SELECT count(*) AS n FROM comments c JOIN posts p ON p.id = c.post
      WHERE p.author IN ${P} AND c.author NOT IN ${P}`, ...profiles, ...profiles),
    realReactionsOnDemoPosts: count(`SELECT count(*) AS n FROM reactions r JOIN posts p ON p.id = r.post
      WHERE p.author IN ${P} AND r.member NOT IN ${P}`, ...profiles, ...profiles),
    realBookmarksOnDemoPosts: count(`SELECT count(*) AS n FROM bookmarks b JOIN posts p ON p.id = b.post
      WHERE p.author IN ${P} AND b.member NOT IN ${P}`, ...profiles, ...profiles),
    realRepostsOfDemoPosts: tableHasColumn(db, 'posts', 'repost_of') ? count(`SELECT count(*) AS n FROM posts
      WHERE repost_of IN (SELECT id FROM posts WHERE author IN ${P} OR group_id IN ${G}) AND author NOT IN ${P}`, ...profiles, ...groups, ...profiles) : 0,
    realMembershipsInDemoGroups: count(`SELECT count(*) AS n FROM memberships
      WHERE group_id IN ${G} AND member NOT IN ${P}`, ...groups, ...profiles),
    realFollowsOfDemoProfiles: count(`SELECT count(*) AS n FROM follows
      WHERE target IN ${P} AND member NOT IN ${P}`, ...profiles, ...profiles),
    realWikiRevisionsOnDemoArticles: count(`SELECT count(*) AS n FROM wiki
      WHERE id IN (SELECT id FROM wiki WHERE author IN ${P}) AND author NOT IN ${P}`, ...profiles, ...profiles),
    realPostsInDemoGroups: realPostsInGroups.length,
    // Профили, созданные через /api/session/demo: handle author.<8 hex> и нет
    // привязки Telegram. Их нельзя отличить от людей наверняка, поэтому они
    // только показываются оператору и автоматически не удаляются.
    possibleDemoSessionAccounts: db.prepare(`SELECT id, name, handle FROM profiles
      WHERE handle GLOB 'author.[0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f]'
      ${tableExists(db, 'telegram_accounts') ? 'AND id NOT IN (SELECT profile FROM telegram_accounts)' : ''}`).all()
  };
  return { ...report, realPostsInGroupsList: realPostsInGroups };
}

// Удаляет демоданные одной транзакцией. Без detachPosts отказывается, если в
// демосообществах есть записи настоящих участников: решение за оператором.
export function purgeSampleData(db, { detachPosts = false } = {}) {
  const found = inspectSampleData(db);
  const { profiles, groups } = found;
  if (!profiles.length) return { ...found, removed: false };
  if (found.realPostsInDemoGroups && !detachPosts) {
    throw Object.assign(new Error(`В демосообществах ${found.realPostsInDemoGroups} записей настоящих участников. ` +
      'Повторите с --detach-posts, чтобы перенести их на стены авторов, или разберите вручную.'), { report: found });
  }
  const P = list(profiles), G = groups.length ? list(groups) : '(NULL)';
  const run = (sql, ...values) => db.prepare(sql).run(...values).changes;
  const removed = {};
  db.exec('BEGIN IMMEDIATE');
  try {
    if (detachPosts) removed.detachedPosts = run(`UPDATE posts SET group_id = NULL
      WHERE group_id IN ${G} AND author NOT IN ${P}`, ...groups, ...profiles);
    // Версия 2.0: репосты демозаписей (ссылка repost_of), доски, блокировки, медиа.
    if (tableHasColumn(db, 'posts', 'repost_of')) {
      removed.reposts = run(`DELETE FROM posts WHERE repost_of IN (SELECT id FROM posts WHERE author IN ${P} OR group_id IN ${G})`, ...profiles, ...groups);
    }
    removed.posts = run(`DELETE FROM posts WHERE author IN ${P} OR group_id IN ${G}`, ...profiles, ...groups);
    if (tableExists(db, 'boards')) {
      removed.boards = run(`DELETE FROM boards WHERE owner IN ${P}`, ...profiles);
      removed.collection_settings = run(`DELETE FROM collection_settings WHERE member IN ${P}`, ...profiles);
    }
    if (tableExists(db, 'blocks')) removed.blocks = run(`DELETE FROM blocks WHERE member IN ${P} OR target IN ${P}`, ...profiles, ...profiles);
    if (tableExists(db, 'post_media')) removed.post_media = run(`DELETE FROM post_media WHERE owner IN ${P}`, ...profiles);
    removed.comments = run(`DELETE FROM comments WHERE author IN ${P}`, ...profiles);
    removed.reactions = run(`DELETE FROM reactions WHERE member IN ${P}`, ...profiles);
    removed.bookmarks = run(`DELETE FROM bookmarks WHERE member IN ${P}`, ...profiles);
    if (tableExists(db, 'wiki_pages')) {
      // Wiki creates page metadata for legacy revisions. Remove only pages whose
      // complete revision and suggestion histories belong to sample profiles.
      removed.wiki_pages = run(`DELETE FROM wiki_pages WHERE author IN ${P}
        AND EXISTS (SELECT 1 FROM wiki w WHERE w.id=wiki_pages.id)
        AND NOT EXISTS (SELECT 1 FROM wiki w WHERE w.id=wiki_pages.id AND w.author NOT IN ${P})
        AND NOT EXISTS (SELECT 1 FROM wiki_suggestions s WHERE s.page=wiki_pages.id AND s.author NOT IN ${P})`,
        ...profiles, ...profiles, ...profiles);
    }
    removed.memberships = run(`DELETE FROM memberships WHERE member IN ${P} OR group_id IN ${G}`, ...profiles, ...groups);
    removed.groups = groups.length ? run(`DELETE FROM groups WHERE id IN ${G}`, ...groups) : 0;
    removed.follows = run(`DELETE FROM follows WHERE member IN ${P} OR target IN ${P}`, ...profiles, ...profiles);
    removed.friendships = run(`DELETE FROM friendships WHERE requester IN ${P} OR recipient IN ${P}`, ...profiles, ...profiles);
    removed.wiki = run(`DELETE FROM wiki WHERE author IN ${P}`, ...profiles);
    removed.sessions = run(`DELETE FROM sessions WHERE member IN ${P}`, ...profiles);
    for (const table of ['aquamarine_link_requests', 'aquamarine_links']) {
      if (tableExists(db, table)) removed[table] = run(`DELETE FROM ${table} WHERE member IN ${P}`, ...profiles);
    }
    removed.profiles = run(`DELETE FROM profiles WHERE id IN ${P}`, ...profiles);
    const broken = db.prepare('PRAGMA foreign_key_check').all();
    if (broken.length) throw new Error('Нарушены внешние ключи: ' + JSON.stringify(broken.slice(0, 5)));
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  return { ...found, removed };
}
