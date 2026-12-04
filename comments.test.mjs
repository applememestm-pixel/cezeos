import test from 'node:test';
import assert from 'node:assert/strict';
import { start, client } from './testkit.mjs';

test('thread roots and replies paginate, preserve deleted parents and respect permissions', async t => {
  const instance = await start();
  t.after(() => instance.stop());
  const { call, user } = client(instance.url);
  const owner = await user('Автор публикации');
  const writer = await user('Автор комментария');

  const created = await call(owner.cookie, 'posts', 'POST', { body: 'Публикация' });
  assert.equal(created.status, 201);
  const path = 'posts/' + created.data.id + '/comments';
  async function comment(body, parent) {
    const response = await call(writer.cookie, path, 'POST', {body, parent});
    assert.equal(response.status, 201);
    return response.data.id;
  }

  const root = await comment('Начало ветки');
  const replies = [];
  for (let i = 0; i < 13; i++) replies.push(await comment('Ответ '+i,root));
  for (let i = 0; i < 6; i++) await comment('Другой корень '+i);

  assert.equal((await call(writer.cookie,'comments/'+root+'/pin','POST',{active:true})).status,403);
  assert.equal((await call(owner.cookie,'comments/'+root+'/pin','POST',{active:true})).status,200);
  assert.equal((await call(owner.cookie,'comments/'+root+'/like','POST',{active:true})).data.likes,1);
  assert.equal((await call(owner.cookie,'comments/'+root+'/like','POST',{active:true})).data.likes,1);

  const first = await call(owner.cookie,path+'?sort=top');
  assert.equal(first.status,200);
  assert.equal(first.data.items.length,5);
  assert.equal(first.data.items[0].id,root);
  assert.ok(first.data.items[0].pinned);
  const second = await call(owner.cookie,path+'?sort=top&cursor='+first.data.next);
  assert.equal(second.status,200);
  assert.equal(new Set([...first.data.items,...second.data.items].map(item=>item.id)).size,7);
  const preview=first.data.items[0];
  assert.equal(preview.replies.length,2);
  assert.ok(preview.replyNext);

  const replyPath='comments/'+root+'/replies?cursor=';
  const more=await call(owner.cookie,replyPath+preview.replyNext);
  assert.equal(more.data.items.length,10);
  assert.ok(more.data.next);
  const last=await call(owner.cookie,replyPath+more.data.next);
  assert.deepEqual(new Set([...preview.replies,...more.data.items,...last.data.items].map(item=>item.id)),new Set(replies));

  assert.equal((await call(writer.cookie,'comments/'+root,'DELETE',{})).status,200);
  const roots=await call(owner.cookie,path+'?sort=new');
  assert.equal(roots.status,200);
  const children=await call(owner.cookie,'comments/'+root+'/replies');
  assert.equal(children.status,200);
  assert.equal(children.data.items.length,10);
  assert.equal((await call(writer.cookie,path,'POST',{body:'Ответ на удалённый',parent:root})).status,404);
  const legacy=await call(owner.cookie,path);
  assert.equal(legacy.status,200);
  assert.ok(Array.isArray(legacy.data));
  assert.ok(legacy.data.every(item=>item.id!==root));

  const hidden=await call(owner.cookie,'posts','POST',{body:'Только своим',visibility:'private'});
  const hiddenRoot=await call(owner.cookie,'posts/'+hidden.data.id+'/comments','POST',{body:'Закрытый комментарий'});
  assert.equal((await call(writer.cookie,'comments/'+hiddenRoot.data.id+'/replies')).status,404);
  assert.equal((await call(owner.cookie,path,'POST',{body:'Ссылка на чужую ветку',parent:hiddenRoot.data.id})).status,404);
});
