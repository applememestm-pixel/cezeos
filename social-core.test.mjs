// Этап 1 (Social Core): загрузки, вложения, мягкое удаление, репосты и
// цитаты, счётчики, доски, подписки, блокировки, профиль, комментарии.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { start, client, samples, root } from './testkit.mjs';
import { sniff, detect } from './lib/media.mjs';

const media = directory => {
  const found = [];
  const base = resolve(directory, 'media');
  if (!existsSync(base)) return found;
  for (const folder of readdirSync(base)) found.push(...readdirSync(resolve(base, folder)));
  return found;
};
const withDb = (s, action) => {
  const db = new DatabaseSync(resolve(s.directory, 'cezeos.sqlite'), { readOnly: true });
  try { return action(db); } finally { db.close(); }
};

// ---------- Сигнатуры и загрузки ----------

test('sniff recognises formats by content, not by name or declared type', () => {
  assert.equal(sniff(samples.png()).mime, 'image/png');
  assert.equal(sniff(samples.jpeg()).mime, 'image/jpeg');
  assert.equal(sniff(samples.mp3()).mime, 'audio/mpeg');
  assert.equal(sniff(samples.mp4(), 'video/mp4').mime, 'video/mp4');
  assert.equal(sniff(samples.mp4(), 'audio/mp4').kind, 'audio', 'mp4 container declared as audio');
  assert.equal(sniff(samples.pdf()).kind, 'file');
  assert.equal(sniff(samples.html()), null);
  assert.equal(sniff(samples.exe()), null);
  assert.equal(detect(Buffer.from('просто текст\n'), '', 'заметки.txt').mime, 'text/plain');
  assert.equal(detect(Buffer.from('просто текст\n'), '', 'run.exe'), null, 'text only for text extensions');
  assert.equal(detect(Buffer.from([0, 1, 2, 3]), '', 'a.txt'), null, 'binary data is not text');
});

test('uploads: type is verified by content, sizes are limited, staged files are private to the owner', async () => {
  const s = await start();
  try {
    const { call, user, upload, raw } = client(s.url);
    const a = await user('Автор'), b = await user('Другой');
    const ok = await upload(a.cookie, samples.png(), { type: 'image/png', name: 'кадр.png' });
    assert.equal(ok.status, 201);
    assert.deepEqual([ok.data.kind, ok.data.mime, ok.data.name], ['image', 'image/png', 'кадр.png']);
    assert.equal((await upload(a.cookie, samples.png(), { type: '' })).status, 201, 'empty declared type is accepted');
    assert.equal((await upload(a.cookie, samples.png(), { type: 'video/mp4' })).status, 415, 'png declared as video');
    assert.equal((await upload(a.cookie, samples.html(), { type: 'image/png' })).status, 415, 'html as image');
    assert.equal((await upload(a.cookie, samples.exe(), { type: 'application/octet-stream', name: 'x.exe' })).status, 415);
    assert.equal((await upload(a.cookie, samples.mp3(), { purpose: 'avatar', type: 'audio/mpeg' })).status, 415, 'avatar must be an image');
    assert.equal((await upload(a.cookie, samples.png(), { purpose: 'bogus' })).status, 400);
    assert.equal((await upload(undefined, samples.png())).status, 401);
    const big = await upload(a.cookie, Buffer.concat([samples.png(), Buffer.alloc(9 * 1024 * 1024)]), { purpose: 'avatar', type: 'image/png' });
    assert.equal(big.status, 413, 'avatar over 8 MiB');
    assert.equal(media(s.directory).length, 2, 'rejected uploads leave no files behind');
    assert.equal((await raw(a.cookie, 'api/m/' + ok.data.id)).status, 200, 'owner can preview a staged file');
    assert.equal((await raw(b.cookie, 'api/m/' + ok.data.id)).status, 404, 'others cannot');
    assert.equal((await call(b.cookie, 'uploads/' + ok.data.id, 'DELETE', {})).status, 404, 'others cannot delete it');
    const spare = (await upload(a.cookie, samples.png(11), { type: 'image/png' })).data.id;
    assert.equal((await call(a.cookie, 'uploads/' + spare, 'DELETE', {})).status, 200);
    assert.equal(media(s.directory).length, 2, 'deleted upload removed from disk');
    assert.equal((await raw(undefined, 'api/m/' + ok.data.id)).status, 404);
  } finally { await s.stop(); }
});

// ---------- Записи и вложения ----------

test('gallery, mixed, file and link posts: kinds, attachments, access and Range', async () => {
  const s = await start();
  try {
    const { call, user, upload, raw } = client(s.url);
    const a = await user('Автор'), b = await user('Читатель');
    const up = async (bytes, type, name) => (await upload(a.cookie, bytes, { type, name })).data.id;
    const [i1, i2, i3] = [await up(samples.png(1), 'image/png', '1.png'), await up(samples.png(2), 'image/png', '2.png'), await up(samples.jpeg(), 'image/jpeg', '3.jpg')];
    const gallery = await call(a.cookie, 'posts', 'POST', { body: 'серия', attachments: [{ upload: i1 }, { upload: i2 }, { upload: i3 }] });
    assert.equal(gallery.status, 201);
    const g = (await call(b.cookie, 'posts/' + gallery.data.id)).data;
    assert.equal(g.kind, 'gallery');
    assert.equal(g.attachments.length, 3);
    assert.deepEqual(g.attachments.map(item => item.kind), ['image', 'image', 'image']);
    assert.equal(g.credit, 'Автор неизвестен');
    assert.ok(g.media.startsWith('/api/m/'));
    for (const item of g.attachments) assert.equal((await raw(b.cookie, item.url.slice(1))).status, 200);
    // Загрузка использована один раз.
    assert.equal((await call(a.cookie, 'posts', 'POST', { body: 'ещё', attachments: [{ upload: i1 }] })).status, 400);
    // Чужую загрузку использовать нельзя.
    const theirs = await up(samples.png(3), 'image/png', 'x.png');
    assert.equal((await call(b.cookie, 'posts', 'POST', { body: 'угон', attachments: [{ upload: theirs }] })).status, 400);

    const audio = await up(samples.mp3(), 'audio/mpeg', 'Между станциями.mp3');
    const cover = (await upload(a.cookie, samples.png(4), { purpose: 'preview', type: 'image/png' })).data.id;
    const mixed = await call(a.cookie, 'posts', 'POST', {
      body: 'смешанная', credit: 'Я', attachments: [{ upload: audio, preview: cover, duration: 61.5, title: 'Трек' },
        { upload: await up(samples.png(5), 'image/png', 'c.png') }, { link: { url: 'https://example.org/a?b=1', title: 'Пример', description: 'Описание' } }]
    });
    const m = (await call(a.cookie, 'posts/' + mixed.data.id)).data;
    assert.equal(m.kind, 'mixed');
    assert.deepEqual(m.attachments.map(item => item.kind), ['audio', 'image', 'link']);
    assert.equal(m.attachments[0].meta.duration, 61.5);
    assert.equal(m.attachments[0].title, 'Трек');
    assert.ok(m.attachments[0].preview.startsWith('/api/m/'));
    assert.equal(m.attachments[2].domain, 'example.org');
    assert.equal((await raw(undefined, m.attachments[0].preview.slice(1))).status, 200, 'cover of a public post is public');
    assert.equal(m.title, 'Трек', 'audio post gets its title from the attachment');

    const pdf = await call(a.cookie, 'posts', 'POST', { body: '', attachments: [{ upload: await up(samples.pdf(), 'application/pdf', 'Отчёт 1.pdf') }] });
    const f = (await call(a.cookie, 'posts/' + pdf.data.id)).data;
    assert.equal(f.kind, 'file');
    const served = await raw(a.cookie, f.attachments[0].url.slice(1));
    assert.equal(served.headers.get('content-type'), 'application/octet-stream');
    assert.match(served.headers.get('content-disposition'), /^attachment; filename\*=UTF-8''/);
    assert.match(served.headers.get('content-security-policy'), /sandbox/);

    for (const bad of ['javascript:alert(1)', 'ftp://x.org/a', 'https://user:pw@x.org/', 'не ссылка']) {
      assert.equal((await call(a.cookie, 'posts', 'POST', { body: 'x', attachments: [{ link: { url: bad } }] })).status, 400, bad);
    }
    assert.equal((await call(a.cookie, 'posts', 'POST', { body: 'x', attachments: Array.from({ length: 11 }, () => ({ link: { url: 'https://x.org' } })) })).status, 400);
    assert.equal((await call(a.cookie, 'posts', 'POST', { body: '' })).status, 400);

    // Range и ETag
    const track = await raw(a.cookie, m.attachments[0].url.slice(1), { Range: 'bytes=0-2' });
    assert.equal(track.status, 206);
    assert.equal(Buffer.from(track.bytes).toString(), 'ID3');
    const etag = track.headers.get('etag');
    assert.equal((await raw(a.cookie, m.attachments[0].url.slice(1), { 'If-None-Match': etag })).status, 304);
    assert.equal((await raw(a.cookie, m.attachments[0].url.slice(1), { Range: 'bytes=999999-' })).status, 416);

    // Приватная запись: медиа недоступно другим.
    const secret = await call(a.cookie, 'posts', 'POST', { body: 'личное', visibility: 'private', attachments: [{ upload: await up(samples.png(6), 'image/png', 'p.png') }] });
    const secretUrl = (await call(a.cookie, 'posts/' + secret.data.id)).data.attachments[0].url.slice(1);
    assert.equal((await raw(a.cookie, secretUrl)).status, 200);
    assert.equal((await raw(b.cookie, secretUrl)).status, 404);
    assert.equal((await raw(undefined, secretUrl)).status, 404);

    // Старый формат (base64 в JSON) проходит ту же проверку и хранится как файл.
    const legacy = await call(a.cookie, 'posts', 'POST', { body: 'старый клиент', title: 'Фото', media: { mime: 'image/png', data: samples.png().toString('base64') } });
    assert.equal(legacy.status, 201);
    assert.equal((await call(a.cookie, 'posts/' + legacy.data.id)).data.kind, 'photo');
    assert.equal((await call(a.cookie, 'posts', 'POST', { body: 'x', media: { mime: 'image/png', data: samples.html().toString('base64') } })).status, 415);
    const viaOldUrl = await raw(a.cookie, 'api/media/' + legacy.data.id);
    assert.equal(viaOldUrl.status, 200, '/api/media/<post> still works');

    // Фильтры ленты
    const filters = async query => (await call(b.cookie, 'posts?author=' + a.id + '&' + query)).data.map(post => post.kind).sort();
    assert.deepEqual(await filters('kind=photo'), ['gallery', 'photo'], '"photo" covers galleries');
    assert.deepEqual(await filters('kind=file'), ['file']);
    assert.deepEqual(await filters('kind=mixed'), ['mixed']);
  } finally { await s.stop(); }
});

// ---------- Удаление, репосты, цитаты ----------

test('soft delete keeps reposts honest: tombstone, no media, counters', async () => {
  const s = await start();
  try {
    const { call, user, upload, raw } = client(s.url);
    const a = await user('Автор'), b = await user('Репостер'), c = await user('Третий');
    const file = (await upload(a.cookie, samples.png(), { type: 'image/png' })).data.id;
    const original = (await call(a.cookie, 'posts', 'POST', { body: 'оригинал', attachments: [{ upload: file }] })).data.id;
    const mediaUrl = (await call(a.cookie, 'posts/' + original)).data.attachments[0].url.slice(1);
    await call(c.cookie, 'posts/' + original + '/like', 'POST', { active: true });
    await call(c.cookie, 'posts/' + original + '/comments', 'POST', { body: 'коммент' });
    await call(c.cookie, 'posts/' + original + '/bookmark', 'POST', { active: true });

    const simple = await call(b.cookie, 'posts/' + original + '/repost', 'POST', {});
    assert.equal(simple.status, 201);
    assert.equal((await call(b.cookie, 'posts/' + original + '/repost', 'POST', {})).status, 200, 'second simple repost is idempotent');
    assert.equal((await call(b.cookie, 'posts/' + original + '/repost', 'POST', {})).data.id, simple.data.id);
    const quote = await call(c.cookie, 'posts/' + original + '/repost', 'POST', { quote: 'моё мнение' });
    assert.equal(quote.status, 201);
    const card = (await call(a.cookie, 'posts/' + simple.data.id)).data;
    assert.equal(card.kind, 'repost');
    assert.equal(card.quote, 0);
    assert.equal(card.original.id, original);
    assert.equal(card.original.attachments.length, 1);
    assert.equal(card.original.profile.id, a.id, 'authorship of the original is kept');
    assert.equal((await call(a.cookie, 'posts/' + original)).data.reposts, 2);
    assert.equal((await call(b.cookie, 'posts/' + original)).data.reposted, true);
    assert.equal((await call(c.cookie, 'posts/' + original)).data.reposted, false, 'a quote is not a simple repost');

    // Репост репоста указывает на исходник, цепочка хранится в via.
    const chained = await call(c.cookie, 'posts/' + simple.data.id + '/repost', 'POST', { quote: 'через Б' });
    assert.equal(chained.status, 201);
    const chainedCard = (await call(c.cookie, 'posts/' + chained.data.id)).data;
    assert.equal(chainedCard.repost_of, original);
    assert.equal(chainedCard.via, simple.data.id);
    assert.equal((await call(a.cookie, 'posts/' + original)).data.reposts, 3);

    // Удаление репоста не трогает оригинал.
    assert.equal((await call(b.cookie, 'posts/' + original + '/repost', 'DELETE', {})).status, 200);
    assert.equal((await call(a.cookie, 'posts/' + original)).data.reposts, 2);
    assert.equal((await call(a.cookie, 'posts/' + original)).status, 200);
    assert.equal((await call(b.cookie, 'posts/' + original + '/repost', 'DELETE', {})).status, 404, 'nothing left to undo');
    await call(b.cookie, 'posts/' + original + '/repost', 'POST', {});

    // Удаление оригинала.
    assert.equal(media(s.directory).length, 1);
    assert.equal((await call(a.cookie, 'posts/' + original, 'DELETE', {})).status, 200);
    assert.equal((await call(a.cookie, 'posts/' + original)).status, 404);
    assert.equal((await raw(a.cookie, mediaUrl)).status, 404, 'old media link stops working, even for the author');
    assert.equal(media(s.directory).length, 0, 'file removed from disk');
    const afterwards = (await call(c.cookie, 'posts/' + quote.data.id)).data;
    assert.deepEqual(afterwards.original, { id: original, deleted: true }, 'tombstone only — no content');
    assert.equal(afterwards.body, 'моё мнение', 'the quoter keeps their own words');
    assert.equal(JSON.stringify(afterwards).includes('оригинал'), false, 'no trace of the original text');
    withDb(s, db => {
      const row = db.prepare('SELECT body, title, deleted FROM posts WHERE id = ?').get(original);
      assert.equal(row.body, ''); assert.ok(row.deleted);
      assert.equal(db.prepare('SELECT count(*) AS n FROM reactions WHERE post = ?').get(original).n, 0);
      assert.equal(db.prepare('SELECT count(*) AS n FROM comments WHERE post = ?').get(original).n, 0);
    });
    assert.equal((await call(c.cookie, 'posts/' + original + '/repost', 'POST', {})).status, 404, 'deleted posts cannot be reposted');
    const feed = (await call(c.cookie, 'posts?author=' + b.id)).data;
    assert.ok(feed.some(post => post.original?.deleted), 'feed shows the repost with a tombstone');
  } finally { await s.stop(); }
});

test('reposts respect the privacy of the original', async () => {
  const s = await start();
  try {
    const { call, user } = client(s.url);
    const a = await user('Автор'), b = await user('Читатель'), c = await user('Друг');
    for (const visibility of ['members', 'friends', 'private']) {
      const post = (await call(a.cookie, 'posts', 'POST', { body: visibility, visibility })).data.id;
      assert.equal((await call(a.cookie, 'posts/' + post + '/repost', 'POST', {})).status, 403, visibility + ' cannot be reposted even by its author');
      // «Участники» видны любому вошедшему, но не распространяются; остальное зритель не видит вовсе.
      assert.equal((await call(b.cookie, 'posts/' + post + '/repost', 'POST', { quote: 'x' })).status, visibility === 'members' ? 403 : 404);
    }
    const closed = (await call(a.cookie, 'groups', 'POST', { name: 'Круг', closed: true })).data.id;
    const inside = (await call(a.cookie, 'posts', 'POST', { body: 'в круге', group: closed })).data.id;
    assert.equal((await call(a.cookie, 'posts/' + inside + '/repost', 'POST', {})).status, 403, 'closed community posts are not shared');
    assert.equal((await call(a.cookie, 'posts/' + 'nope' + '/repost', 'POST', {})).status, 404);
    assert.equal((await call(a.cookie, 'posts/x/repost', 'POST', { visibility: 'bogus' })).status, 404);

    // Оригинал стал недоступен зрителю (блокировка) — репост показывает заглушку без содержимого.
    const open = (await call(a.cookie, 'posts', 'POST', { body: 'открытая запись' })).data.id;
    const re = (await call(c.cookie, 'posts/' + open + '/repost', 'POST', { quote: 'смотрите' })).data.id;
    assert.equal((await call(b.cookie, 'posts/' + re)).data.original.body, 'открытая запись');
    await call(a.cookie, 'profiles/' + b.id + '/block', 'POST', { active: true });
    const hidden = (await call(b.cookie, 'posts/' + re)).data;
    assert.deepEqual(hidden.original, { id: open, unavailable: true });
    assert.equal(JSON.stringify(hidden).includes('открытая запись'), false);
  } finally { await s.stop(); }
});

test('counters stay exact under concurrent reactions, comments, saves and deletions', async () => {
  const s = await start();
  try {
    const { call, user } = client(s.url);
    const author = await user('Автор');
    const post = (await call(author.cookie, 'posts', 'POST', { body: 'популярная запись' })).data.id;
    const fans = [];
    for (let i = 0; i < 12; i++) fans.push(await user('Фанат ' + i));
    await Promise.all(fans.flatMap(fan => [
      call(fan.cookie, 'posts/' + post + '/like', 'POST', { active: true }),
      call(fan.cookie, 'posts/' + post + '/like', 'POST', { active: true }),
      call(fan.cookie, 'posts/' + post + '/bookmark', 'POST', { active: true }),
      call(fan.cookie, 'posts/' + post + '/comments', 'POST', { body: 'привет' }),
      call(fan.cookie, 'posts/' + post + '/repost', 'POST', {})
    ]));
    await Promise.all(fans.slice(0, 5).map(fan => call(fan.cookie, 'posts/' + post + '/like', 'POST', { active: false })));
    await call(fans[0].cookie, 'posts/' + post + '/bookmark', 'POST', { active: false });
    const card = (await call(author.cookie, 'posts/' + post)).data;
    assert.deepEqual([card.likes, card.comments, card.reposts, card.saves], [7, 12, 12, 11]);
    assert.equal((await call(fans[7].cookie, 'posts/' + post)).data.saves, undefined, 'save count is private to the author');
    withDb(s, db => {
      const n = sql => db.prepare(sql).get(post).n;
      assert.equal(n('SELECT like_count AS n FROM posts WHERE id = ?'), n('SELECT count(*) AS n FROM reactions WHERE post = ?'));
      assert.equal(n('SELECT comment_count AS n FROM posts WHERE id = ?'), n('SELECT count(*) AS n FROM comments WHERE post = ?'));
      assert.equal(n('SELECT save_count AS n FROM posts WHERE id = ?'), n('SELECT count(*) AS n FROM bookmarks WHERE post = ?'));
      assert.equal(n('SELECT repost_count AS n FROM posts WHERE id = ?'), n("SELECT count(*) AS n FROM posts WHERE repost_of = ? AND deleted IS NULL"));
    });
  } finally { await s.stop(); }
});

test('pinning keeps one pinned post per wall', async () => {
  const s = await start();
  try {
    const { call, user } = client(s.url);
    const a = await user('Автор');
    const [p1, p2, p3] = [];
    const ids = [];
    for (const body of ['один', 'два', 'три']) ids.push((await call(a.cookie, 'posts', 'POST', { body })).data.id);
    await call(a.cookie, 'posts/' + ids[0], 'PATCH', { pinned: true });
    await call(a.cookie, 'posts/' + ids[1], 'PATCH', { pinned: true });
    const wall = (await call(a.cookie, 'posts?author=' + a.id)).data;
    assert.deepEqual(wall.map(post => post.body), ['два', 'три', 'один']);
    assert.deepEqual(wall.map(post => post.pinned), [1, 0, 0]);
    const edited = await call(a.cookie, 'posts/' + ids[2], 'PATCH', { body: 'три (правка)' });
    assert.equal(edited.status, 200);
    const card = (await call(a.cookie, 'posts/' + ids[2])).data;
    assert.equal(card.edited, true);
    assert.equal((await call(a.cookie, 'posts/' + ids[0])).data.edited, false);
    // Репост — запись автора: на стене его стена, фильтры original/reposts.
    const other = await user('Другой');
    await call(other.cookie, 'posts/' + ids[0] + '/repost', 'POST', {});
    const mine = async scope => (await call(a.cookie, 'posts?author=' + other.id + '&scope=' + scope)).data.map(post => post.kind);
    assert.deepEqual(await mine('reposts'), ['repost']);
    assert.deepEqual(await mine('original'), []);
  } finally { await s.stop(); }
});

// ---------- Доски ----------

test('boards: placement, visibility, no leaks of private boards or posts', async () => {
  const s = await start();
  try {
    const { call, user } = client(s.url);
    const a = await user('Владелец'), b = await user('Гость'), c = await user('Автор');
    const open = (await call(c.cookie, 'posts', 'POST', { body: 'публичная' })).data.id;
    const friendsOnly = (await call(c.cookie, 'posts', 'POST', { body: 'для друзей', visibility: 'friends' })).data.id;
    await call(c.cookie, 'profiles/' + a.id + '/friend', 'POST', { command: 'request' });
    await call(a.cookie, 'profiles/' + c.id + '/friend', 'POST', { command: 'accept' });

    const secret = (await call(a.cookie, 'boards', 'POST', { title: 'Тайная доска', description: 'личное' })).data;
    const shared = (await call(a.cookie, 'boards', 'POST', { title: 'Референсы', visibility: 'public' })).data;
    assert.equal(secret.visibility, 'private');
    assert.equal((await call(a.cookie, 'boards', 'POST', { title: '' })).status, 400);
    for (const board of [secret, shared]) {
      assert.equal((await call(a.cookie, 'boards/' + board.id + '/items', 'PUT', { post: open, active: true })).status, 200);
      assert.equal((await call(a.cookie, 'boards/' + board.id + '/items', 'PUT', { post: open, active: true })).status, 200, 'idempotent');
    }
    await call(a.cookie, 'boards/' + shared.id + '/items', 'PUT', { post: friendsOnly, active: true });

    // Окно «Сохранить»
    const places = (await call(a.cookie, 'posts/' + open + '/boards')).data;
    assert.equal(places[0].system, 'saved');
    assert.equal(places[0].has, true, 'adding to a board also saves the post');
    assert.deepEqual(places.slice(1).map(item => [item.title, item.has]).sort(), [['Референсы', true], ['Тайная доска', true]]);
    assert.equal((await call(a.cookie, 'boards/' + shared.id + '/items', 'PUT', { post: open, active: false })).status, 200);
    assert.equal((await call(a.cookie, 'posts/' + open + '/boards')).data.find(item => item.id === shared.id).has, false);
    assert.equal((await call(a.cookie, 'posts/' + open)).data.bookmarked, true, 'removing from a board keeps the bookmark');
    await call(a.cookie, 'boards/' + shared.id + '/items', 'PUT', { post: open, active: true });

    // Чужой зритель: видит только публичную доску и только читаемые им записи.
    const list = (await call(b.cookie, 'boards?owner=' + a.id)).data;
    assert.deepEqual(list.map(item => item.title), ['Референсы'], 'private board and system collections stay hidden');
    assert.equal(list[0].count, 1, 'count excludes the friends-only post b cannot read');
    assert.equal((await call(b.cookie, 'boards/' + secret.id)).status, 404);
    assert.equal(JSON.stringify((await call(b.cookie, 'boards/' + shared.id)).data).includes('для друзей'), false);
    assert.equal((await call(undefined, 'boards?owner=' + a.id)).data.length, 1, 'guests see public boards too');
    assert.equal((await call(c.cookie, 'boards?owner=' + a.id)).data[0].count, 2, 'a friend sees both posts');
    assert.equal((await call(b.cookie, 'boards/' + secret.id + '/items', 'PUT', { post: open, active: true })).status, 404, 'cannot write to others boards');
    assert.equal((await call(b.cookie, 'boards/' + shared.id, 'PATCH', { title: 'взлом' })).status, 404);
    assert.equal((await call(b.cookie, 'boards/' + shared.id, 'DELETE', {})).status, 404);
    // Нельзя положить на доску то, что не вправе читать.
    const mine = (await call(b.cookie, 'boards', 'POST', { title: 'Мои' })).data;
    assert.equal((await call(b.cookie, 'boards/' + mine.id + '/items', 'PUT', { post: friendsOnly, active: true })).status, 404);

    // Системные коллекции: по умолчанию приватны, видимость настраивается.
    await call(a.cookie, 'posts/' + open + '/like', 'POST', { active: true });
    const own = (await call(a.cookie, 'boards?owner=me')).data;
    assert.deepEqual(own.slice(0, 2).map(item => [item.title, item.system, item.visibility, item.count]), [['Сохранённое', 'saved', 'private', 2], ['Понравившееся', 'liked', 'private', 1]]);
    assert.equal((await call(b.cookie, 'boards/liked:' + a.id)).status, 404);
    await call(a.cookie, 'boards/liked:' + a.id, 'PATCH', { visibility: 'public' });
    const liked = (await call(b.cookie, 'boards/liked%3A' + a.id)).data;
    assert.deepEqual(liked.posts.map(post => post.body), ['публичная']);
    assert.equal((await call(a.cookie, 'boards/liked:' + a.id, 'DELETE', {})).status, 400, 'system collections cannot be deleted');
    assert.equal((await call(a.cookie, 'bookmarks')).data.length, 2, '/api/bookmarks is the Saved collection');

    // Удалённая запись исчезает с досок, приватная доска не светится в поиске людей.
    await call(c.cookie, 'posts/' + open, 'DELETE', {});
    assert.equal((await call(a.cookie, 'boards/' + shared.id)).data.posts.length, 1, 'only the friends-only post remains');
    assert.equal((await call(a.cookie, 'bookmarks')).data.length, 1, 'the deleted post left Saved too');
    assert.equal((await call(b.cookie, 'boards/' + shared.id, 'DELETE', {})).status, 404);
    assert.equal((await call(a.cookie, 'boards/' + shared.id, 'DELETE', {})).status, 200);
    assert.equal((await call(a.cookie, 'boards/' + shared.id)).status, 404);
  } finally { await s.stop(); }
});

test('board and follower pages follow cursors without gaps or duplicates', async () => {
  const s = await start();
  try {
    const { call, user } = client(s.url);
    const a = await user('Коллекционер'), c = await user('Автор');
    const board = (await call(a.cookie, 'boards', 'POST', { title: 'Много', visibility: 'public' })).data;
    const ids = [];
    for (let i = 0; i < 7; i++) {
      const id = (await call(c.cookie, 'posts', 'POST', { body: 'запись ' + i })).data.id;
      ids.push(id);
      await call(a.cookie, 'boards/' + board.id + '/items', 'PUT', { post: id, active: true });
    }
    const seen = [];
    let cursor = '';
    for (let page = 0; page < 6; page++) {
      const got = (await call(undefined, 'boards/' + board.id + '?limit=3' + (cursor ? '&cursor=' + cursor : ''))).data;
      seen.push(...got.posts.map(post => post.id));
      cursor = got.next;
      if (!cursor) break;
    }
    assert.equal(new Set(seen).size, 7);
    assert.deepEqual(seen, [...ids].reverse(), 'most recently added first');
    const fans = [];
    for (let i = 0; i < 5; i++) { fans.push(await user('Подписчик ' + i)); await call(fans[i].cookie, 'profiles/' + c.id + '/follow', 'POST', { active: true }); }
    const names = [];
    cursor = '';
    for (let page = 0; page < 5; page++) {
      const r = await call(a.cookie, 'profiles/' + c.id + '/followers?limit=2' + (cursor ? '&cursor=' + cursor : ''));
      names.push(...r.data.map(person => person.name));
      cursor = r.next;
      if (!cursor) break;
    }
    assert.equal(new Set(names).size, 5);
    assert.equal((await call(a.cookie, 'profiles/' + c.id + '/followers?cursor=%25')).status, 400);
  } finally { await s.stop(); }
});

// ---------- Подписки, блокировки, профиль ----------

test('follow counters, lists and blocking', async () => {
  const s = await start();
  try {
    const { call, user } = client(s.url);
    const a = await user('Аня'), b = await user('Борис'), c = await user('Вера');
    assert.equal((await call(b.cookie, 'profiles/' + a.id + '/follow', 'POST', { active: true })).data.followerCount, 1);
    await call(b.cookie, 'profiles/' + a.id + '/follow', 'POST', { active: true });
    await call(c.cookie, 'profiles/' + a.id + '/follow', 'POST', { active: true });
    await call(a.cookie, 'profiles/' + b.id + '/follow', 'POST', { active: true });
    const profile = (await call(b.cookie, 'profiles/' + a.id)).data;
    assert.deepEqual([profile.followerCount, profile.followingCount, profile.following, profile.followedBy], [2, 1, true, true]);
    assert.ok(profile.created > 0);
    assert.deepEqual((await call(b.cookie, 'profiles/' + a.id + '/followers')).data.map(person => person.name).sort(), ['Борис', 'Вера']);
    assert.equal((await call(b.cookie, 'profiles/' + a.id + '/followers')).data.find(person => person.id === b.id).following, false);
    assert.deepEqual((await call(undefined, 'profiles/' + a.id + '/following')).data.map(person => person.name), ['Борис']);
    assert.equal((await call(a.cookie, 'profiles/' + a.id + '/follow', 'POST', { active: true })).status, 404, 'cannot follow yourself');

    await call(a.cookie, 'posts', 'POST', { body: 'пост Ани' });
    await call(b.cookie, 'posts', 'POST', { body: 'пост Бориса' });
    assert.deepEqual((await call(b.cookie, 'posts?mode=social&q=' + encodeURIComponent('пост'))).data.map(p => p.body).sort(), ['пост Ани', 'пост Бориса']);

    // Блокировка: подписки снимаются, записи скрыты в обе стороны, подписка невозможна.
    assert.equal((await call(a.cookie, 'profiles/' + b.id + '/block', 'POST', { active: true })).status, 200);
    assert.equal((await call(a.cookie, 'profiles/' + b.id)).data.blocked, true);
    assert.equal((await call(a.cookie, 'profiles/' + a.id)).data.followingCount, 0, 'a no longer follows b');
    assert.equal((await call(b.cookie, 'profiles/' + a.id)).data.following, false);
    assert.equal((await call(b.cookie, 'profiles/' + a.id)).data.followerCount, 1, 'only c is left');
    assert.deepEqual((await call(b.cookie, 'posts?q=' + encodeURIComponent('пост Ани'))).data, [], 'blocked user does not see the blocker');
    assert.deepEqual((await call(a.cookie, 'posts?q=' + encodeURIComponent('пост Бориса'))).data, [], 'blocker does not see the blocked');
    assert.equal((await call(b.cookie, 'profiles/' + a.id + '/follow', 'POST', { active: true })).status, 403);
    assert.equal((await call(a.cookie, 'profiles/' + b.id + '/follow', 'POST', { active: true })).status, 403);
    assert.equal((await call(b.cookie, 'profiles/' + a.id + '/friend', 'POST', { command: 'request' })).status, 403);
    const hidden = (await call(c.cookie, 'posts?author=' + a.id)).data[0].id;
    assert.equal((await call(b.cookie, 'posts/' + hidden + '/like', 'POST', { active: true })).status, 404, 'cannot react to the blocker');
    assert.equal((await call(b.cookie, 'posts/' + hidden + '/comments', 'POST', { body: 'x' })).status, 404);
    assert.deepEqual((await call(a.cookie, 'blocks')).data.map(person => person.name), ['Борис']);
    assert.deepEqual((await call(c.cookie, 'profiles/' + a.id + '/followers')).data.map(person => person.name), ['Вера']);
    await call(a.cookie, 'profiles/' + b.id + '/block', 'POST', { active: false });
    assert.equal((await call(b.cookie, 'posts?q=' + encodeURIComponent('пост Ани'))).data.length, 1, 'unblocked');
  } finally { await s.stop(); }
});

test('profile editing: nickname rules, avatar and cover through uploads', async () => {
  const s = await start();
  try {
    const { call, user, upload, raw } = client(s.url);
    const a = await user('Аня'), b = await user('Борис');
    const edit = (cookie, id, body) => call(cookie, 'profiles/' + id, 'PATCH', body);
    assert.equal((await edit(a.cookie, a.id, { handle: 'Anya.Frost' })).data.handle, 'anya.frost', 'lowercased');
    assert.equal((await edit(b.cookie, b.id, { handle: 'anya.frost' })).status, 409, 'taken');
    for (const bad of ['ab', 'с кириллицей', 'a'.repeat(33), 'has space', 'a/b']) assert.equal((await edit(b.cookie, b.id, { handle: bad })).status, 400, bad);
    assert.equal((await edit(b.cookie, a.id, { name: 'Взлом' })).status, 403);
    assert.equal((await edit(a.cookie, a.id, { bio: 'О себе' })).data.name, 'Аня', 'name is kept when not sent');
    assert.equal((await edit(a.cookie, a.id, { name: '' })).status, 400);

    const first = (await upload(a.cookie, samples.png(), { purpose: 'avatar', type: 'image/png' })).data.id;
    const cover = (await upload(a.cookie, samples.jpeg(), { purpose: 'cover', type: 'image/jpeg' })).data.id;
    assert.equal((await edit(a.cookie, a.id, { avatar: cover })).status, 400, 'a cover upload is not an avatar');
    assert.equal((await edit(b.cookie, b.id, { avatar: first })).status, 400, 'not your upload');
    const done = (await edit(a.cookie, a.id, { avatar: first, cover })).data;
    assert.equal(done.avatar, first);
    assert.equal((await raw(undefined, 'api/m/' + first)).status, 200, 'avatars are public');
    assert.equal((await raw(undefined, 'api/m/' + cover)).status, 200);
    const second = (await upload(a.cookie, samples.png(9), { purpose: 'avatar', type: 'image/png' })).data.id;
    await edit(a.cookie, a.id, { avatar: second });
    assert.equal((await raw(undefined, 'api/m/' + first)).status, 404, 'replaced avatar is deleted');
    assert.equal(media(s.directory).length, 2);
    await edit(a.cookie, a.id, { avatar: null, cover: null });
    assert.equal(media(s.directory).length, 0);
  } finally { await s.stop(); }
});

test('comments are paged and can be deleted by their author or the post author', async () => {
  const s = await start();
  try {
    const { call, user } = client(s.url);
    const a = await user('Автор'), b = await user('Комментатор'), c = await user('Посторонний');
    const post = (await call(a.cookie, 'posts', 'POST', { body: 'обсуждение' })).data.id;
    const ids = [];
    for (let i = 0; i < 5; i++) ids.push((await call(b.cookie, 'posts/' + post + '/comments', 'POST', { body: 'коммент ' + i })).data.id);
    const first = await call(c.cookie, 'posts/' + post + '/comments?limit=2');
    assert.deepEqual(first.data.map(comment => comment.body), ['коммент 0', 'коммент 1']);
    assert.ok(first.data[0].profile.name);
    const second = await call(c.cookie, 'posts/' + post + '/comments?limit=2&cursor=' + first.next);
    const third = await call(c.cookie, 'posts/' + post + '/comments?limit=2&cursor=' + second.next);
    assert.deepEqual([...second.data, ...third.data].map(comment => comment.body), ['коммент 2', 'коммент 3', 'коммент 4']);
    assert.equal(third.next, null);
    assert.equal((await call(c.cookie, 'comments/' + ids[0], 'DELETE', {})).status, 403, 'a stranger cannot delete');
    assert.equal((await call(b.cookie, 'comments/' + ids[0], 'DELETE', {})).status, 200, 'the author can');
    assert.equal((await call(a.cookie, 'comments/' + ids[1], 'DELETE', {})).status, 200, 'the post author can');
    assert.equal((await call(a.cookie, 'comments/' + ids[1], 'DELETE', {})).status, 404);
    assert.equal((await call(a.cookie, 'posts/' + post)).data.comments, 3);
  } finally { await s.stop(); }
});

test('unused uploads are swept; files never outlive their rows', async () => {
  const { openStore } = await import('./store.mjs');
  const { createMedia } = await import('./lib/media.mjs');
  const { mkdtemp, rm, mkdir, writeFile } = await import('node:fs/promises');
  const directory = await mkdtemp(resolve(root, 'data-test-sweep-'));
  const db = openStore(resolve(directory, 'cezeos.sqlite'));
  try {
    const store = createMedia(db, directory);
    db.prepare("INSERT INTO profiles (id, name, handle, bio, color) VALUES ('u', 'U', 'u', '', 'mint')").run();
    const add = async (id, age, extra = {}) => {
      await mkdir(resolve(directory, 'media', id.slice(0, 2)), { recursive: true });
      await writeFile(store.pathFor(id), 'x');
      db.prepare("INSERT INTO post_media (id, owner, kind, mime, size, created, purpose) VALUES (?, 'u', 'image', 'image/png', 1, ?, ?)")
        .run(id, Date.now() - age, extra.purpose || 'attachment');
    };
    await add('aa-old', 7200_000);
    await add('bb-fresh', 1000);
    await add('cc-avatar', 7200_000, { purpose: 'avatar' });
    db.prepare("UPDATE profiles SET avatar = 'cc-avatar' WHERE id = 'u'").run();
    assert.equal(await store.sweep(), 1);
    assert.deepEqual(db.prepare('SELECT id FROM post_media ORDER BY id').all().map(row => row.id), ['bb-fresh', 'cc-avatar']);
    assert.equal(existsSync(store.pathFor('aa-old')), false, 'expired file removed');
    assert.equal(existsSync(store.pathFor('cc-avatar')), true, 'a referenced avatar stays');
  } finally { db.close(); await rm(directory, { recursive: true, force: true }); }
});

test('ACE page appearance is owner-controlled and private group appearance stays with members', async () => {
  const app = await start();
  try {
    const { call, user } = client(app.url);
    const owner = await user('Владелец'), other = await user('Читатель');
    const theme = { version: 1, tokens: { corners: 'square', palette: 'amber' }, layout: { radius: 5 } };
    const profile = 'profiles/' + owner.id;
    assert.equal((await call(other.cookie, profile + '/appearance', 'PUT', { theme })).status, 403);
    assert.equal((await call(owner.cookie, profile + '/appearance', 'PUT', { theme })).status, 200);
    assert.equal((await call(other.cookie, profile)).data.aceTheme.layout.radius, 5);
    assert.equal((await call(owner.cookie, profile + '/appearance', 'PUT', {
      theme: { ...theme, layout: { sidebar: 260 } }
    })).status, 400);
    assert.equal((await call(owner.cookie, profile + '/appearance', 'PUT', { theme: null })).status, 200);
    assert.equal((await call(other.cookie, profile)).data.aceTheme, undefined);

    const result = await call(owner.cookie, 'groups', 'POST', { name: 'Закрытая группа', closed: true });
    const group = 'groups/' + result.data.id;
    assert.equal((await call(owner.cookie, group + '/appearance', 'PUT', { theme })).status, 200);
    assert.equal((await call(other.cookie, group)).data.aceTheme, undefined);
    assert.equal((await call(other.cookie, group + '/appearance', 'PUT', { theme })).status, 403);
    assert.equal((await call(owner.cookie, group)).data.aceTheme.tokens.palette, 'amber');
  } finally { await app.stop(); }
});
