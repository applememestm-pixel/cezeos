import test from 'node:test';
import assert from 'node:assert/strict';
import { client, start } from './testkit.mjs';

test('An authenticated host and link viewer negotiate an ephemeral live stream', async t => {
  const app = await start();
  t.after(() => app.stop());
  const { call, user } = client(app.url);
  const author = await user('Автор эфира');
  const another = await user('Другой участник');
  assert.equal((await call(null, 'live', 'POST', { title: 'Экран' })).status, 401);

  const created = await call(author.cookie, 'live', 'POST', { title: 'Экран' });
  assert.equal(created.status, 200);
  const path = 'live/' + created.data.id;
  assert.deepEqual((await call(null, path)).data, { title: 'Экран' });

  const joined = await call(null, path + '/join', 'POST', { sdp: 'v=0\r\n' });
  assert.equal(joined.status, 200);
  const { ticket } = joined.data;
  assert.equal((await call(null, path + '/watch', 'POST', { ticket: 'invalid' })).status, 404);
  assert.equal((await call(another.cookie, path + '/answer', 'POST', { ticket, sdp: 'v=0\r\n' })).status, 403);
  const host = await call(author.cookie, path + '/host', 'POST', {});
  assert.deepEqual(host.data.peers, [{ ticket, offer: { type: 'offer', sdp: 'v=0\r\n' } }]);
  assert.equal((await call(author.cookie, path + '/answer', 'POST', { ticket, sdp: 'v=0\r\n' })).status, 200);
  const viewer = await call(null, path + '/watch', 'POST', { ticket });
  assert.deepEqual(viewer.data.answer, { type: 'answer', sdp: 'v=0\r\n' });

  await call(null, path + '/watch', 'POST', { ticket, leave: true });
  assert.deepEqual((await call(author.cookie, path + '/host', 'POST', {})).data.peers, []);
  assert.equal((await call(author.cookie, path, 'DELETE')).status, 200);
  assert.equal((await call(null, path)).status, 404);
  const page = await fetch(app.url + 'live.html');
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Начать трансляцию экрана/);
});
