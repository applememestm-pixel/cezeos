// Operator procedure for databases created before PR #1, which got sample
// people, groups, posts, a Wiki article, a comment and reactions written in:
// `node operator.mjs purge-demo` (dry run) and `--apply --backup <file>`.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const root = dirname(fileURLToPath(import.meta.url));
const run = promisify(execFile);
const { openStore } = await import('./store.mjs');

// An "old production" database: seeded, then used by real people.
async function legacyDatabase({ realPostInDemoGroup = false } = {}) {
  const directory = await mkdtemp(resolve(root, 'data-test-purge-'));
  const previous = process.env.CEZEOS_SAMPLE_DATA;
  process.env.CEZEOS_SAMPLE_DATA = '1';
  const db = openStore(resolve(directory, 'cezeos.sqlite'));
  if (previous === undefined) delete process.env.CEZEOS_SAMPLE_DATA; else process.env.CEZEOS_SAMPLE_DATA = previous;
  const now = Date.now();
  db.prepare('INSERT INTO profiles (id, name, handle, bio, color) VALUES (?, ?, ?, ?, ?)').run('real-1', 'Настоящий', 'author.real-1-full-uuid', '', 'mint');
  db.prepare('INSERT INTO profiles (id, name, handle, bio, color) VALUES (?, ?, ?, ?, ?)').run('maybe-demo', 'Гость', 'author.0a1b2c3d', '', 'mint');
  db.prepare(`INSERT INTO posts (id, author, body, created) VALUES ('real-post', 'real-1', 'Моя запись', ?)`).run(now);
  db.prepare(`INSERT INTO comments (id, post, author, body, created) VALUES ('real-comment', 'after-rain', 'real-1', 'Красиво', ?)`).run(now);
  db.prepare(`INSERT INTO comments (id, post, author, body, created) VALUES ('demo-on-real', 'real-post', 'anya', 'Демоответ', ?)`).run(now);
  db.prepare(`INSERT INTO reactions (member, post) VALUES ('real-1', 'after-rain')`).run();
  db.prepare(`INSERT INTO reactions (member, post) VALUES ('misha', 'real-post')`).run();
  db.prepare(`INSERT INTO bookmarks VALUES ('real-1', 'nord-track', ?)`).run(now);
  db.prepare(`INSERT INTO memberships (member, group_id) VALUES ('real-1', 'quiet-frame')`).run();
  db.prepare(`INSERT INTO follows (member, target) VALUES ('real-1', 'liza')`).run();
  db.prepare(`INSERT INTO wiki VALUES ('cezeos', 2, 'CeZeOs', 'Сообщество', 'Правка участника', 'real-1', ?)`).run(now);
  if (realPostInDemoGroup) {
    db.prepare(`INSERT INTO posts (id, author, group_id, body, created) VALUES ('real-in-group', 'real-1', 'archive', 'В сообществе', ?)`).run(now);
  }
  db.close();
  return directory;
}

function operator(directory, ...args) {
  return run(process.execPath, ['operator.mjs', 'purge-demo', ...args], {
    cwd: root, env: { ...process.env, CEZEOS_DATA_DIR: directory, CEZEOS_ALLOW_DEMO: '', CEZEOS_SAMPLE_DATA: '' }
  });
}

function counts(file) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const n = sql => db.prepare(sql).get().n;
    return {
      sampleProfiles: n("SELECT count(*) AS n FROM profiles WHERE id IN ('liza','misha','anya')"),
      sampleGroups: n("SELECT count(*) AS n FROM groups WHERE id IN ('quiet-frame','low-frequency','archive')"),
      samplePosts: n("SELECT count(*) AS n FROM posts WHERE id IN ('after-rain','nord-track','archive-note')"),
      sampleComments: n("SELECT count(*) AS n FROM comments WHERE author IN ('liza','misha','anya')"),
      sampleReactions: n("SELECT count(*) AS n FROM reactions WHERE member IN ('liza','misha','anya')"),
      sampleWiki: n("SELECT count(*) AS n FROM wiki WHERE author IN ('liza','misha','anya')"),
      realProfiles: n("SELECT count(*) AS n FROM profiles WHERE id IN ('real-1','maybe-demo')"),
      realPost: n("SELECT count(*) AS n FROM posts WHERE id = 'real-post'"),
      realWiki: n("SELECT count(*) AS n FROM wiki WHERE author = 'real-1'"),
      foreignKeyProblems: db.prepare('PRAGMA foreign_key_check').all().length
    };
  } finally { db.close(); }
}

test('dry run reports demo data and changes nothing', async () => {
  const directory = await legacyDatabase();
  try {
    const file = resolve(directory, 'cezeos.sqlite');
    const before = counts(file);
    const { stdout } = await operator(directory);
    assert.match(stdout, /"mode": "dry-run"/);
    assert.match(stdout, /"realCommentsOnDemoPosts": 1/);
    assert.match(stdout, /"realWikiRevisionsOnDemoArticles": 1/);
    assert.match(stdout, /author\.0a1b2c3d/, 'possible demo-session accounts are listed');
    assert.deepEqual(counts(file), before);
    assert.equal(before.sampleProfiles, 3);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('--apply needs a fresh backup file', async () => {
  const directory = await legacyDatabase();
  try {
    await assert.rejects(operator(directory, '--apply'), /--backup/);
    await assert.rejects(operator(directory, '--apply', '--backup', resolve(directory, 'cezeos.sqlite')), /отдельный файл|уже существует/);
    assert.equal(counts(resolve(directory, 'cezeos.sqlite')).sampleProfiles, 3);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('--apply backs up, removes every sample row and keeps real people', async () => {
  const directory = await legacyDatabase();
  try {
    const file = resolve(directory, 'cezeos.sqlite');
    const snapshot = resolve(directory, 'backups', 'before-purge.sqlite');
    await operator(directory, '--apply', '--backup', snapshot);
    assert.ok(existsSync(snapshot));
    assert.equal(counts(snapshot).sampleProfiles, 3, 'the backup still has everything');
    assert.deepEqual(counts(file), {
      sampleProfiles: 0, sampleGroups: 0, samplePosts: 0, sampleComments: 0, sampleReactions: 0, sampleWiki: 0,
      realProfiles: 2, realPost: 1, realWiki: 1, foreignKeyProblems: 0
    });
    const { stdout } = await operator(directory);
    assert.match(stdout, /Демоданных не найдено/, 'second run is a no-op');
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('real posts inside demo groups block --apply unless --detach-posts', async () => {
  const directory = await legacyDatabase({ realPostInDemoGroup: true });
  try {
    const file = resolve(directory, 'cezeos.sqlite');
    await assert.rejects(operator(directory, '--apply', '--backup', resolve(directory, 'a.sqlite')), /--detach-posts/);
    assert.equal(counts(file).sampleGroups, 3, 'nothing removed');
    await operator(directory, '--apply', '--backup', resolve(directory, 'b.sqlite'), '--detach-posts');
    const db = new DatabaseSync(file, { readOnly: true });
    try {
      assert.deepEqual({ ...db.prepare("SELECT author, group_id FROM posts WHERE id = 'real-in-group'").get() },
        { author: 'real-1', group_id: null }, 'moved to the author wall');
    } finally { db.close(); }
    assert.equal(counts(file).sampleGroups, 0);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('purge refuses to run while demo or sample data is switched on', async () => {
  const directory = await legacyDatabase();
  try {
    for (const flag of ['CEZEOS_ALLOW_DEMO', 'CEZEOS_SAMPLE_DATA']) {
      await assert.rejects(run(process.execPath, ['operator.mjs', 'purge-demo'], {
        cwd: root, env: { ...process.env, CEZEOS_DATA_DIR: directory, [flag]: '1' }
      }), /Уберите/);
    }
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('purge removes reposts of demo posts, demo boards and blocks (2.0 tables) and keeps the rest', async () => {
  const directory = await legacyDatabase();
  try {
    const file = resolve(directory, 'cezeos.sqlite');
    const db = new DatabaseSync(file);
    const now = Date.now();
    db.prepare("INSERT INTO posts (id, author, body, kind, created, repost_of) VALUES ('repost-of-demo', 'real-1', 'смотрите', 'repost', ?, 'after-rain')").run(now);
    db.prepare("INSERT INTO boards (id, owner, title, created) VALUES ('demo-board', 'anya', 'Демо', ?), ('real-board', 'real-1', 'Моя', ?)").run(now, now);
    db.prepare("INSERT INTO board_items (board, post, added) VALUES ('real-board', 'after-rain', ?), ('real-board', 'real-post', ?)").run(now, now);
    db.prepare("INSERT INTO blocks (member, target, created) VALUES ('real-1', 'liza', ?)").run(now);
    db.close();
    const { stdout } = await operator(directory);
    assert.match(stdout, /"realRepostsOfDemoPosts": 1/);
    await operator(directory, '--apply', '--backup', resolve(directory, 'b.sqlite'));
    const after = new DatabaseSync(file, { readOnly: true });
    try {
      const n = sql => after.prepare(sql).get().n;
      assert.equal(n("SELECT count(*) AS n FROM posts WHERE id = 'repost-of-demo'"), 0, 'repost of a demo post is gone');
      assert.equal(n("SELECT count(*) AS n FROM boards WHERE id = 'demo-board'"), 0);
      assert.equal(n("SELECT count(*) AS n FROM boards WHERE id = 'real-board'"), 1);
      assert.equal(n("SELECT count(*) AS n FROM board_items WHERE board = 'real-board'"), 1, 'only the real post stays on the real board');
      assert.equal(n('SELECT count(*) AS n FROM blocks'), 0);
      assert.equal(n("SELECT count(*) AS n FROM posts WHERE id = 'real-post'"), 1);
      assert.equal(after.prepare('PRAGMA foreign_key_check').all().length, 0);
    } finally { after.close(); }
  } finally { await rm(directory, { recursive: true, force: true }); }
});
