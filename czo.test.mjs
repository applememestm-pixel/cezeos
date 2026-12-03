import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Worker } from 'node:worker_threads';
import { createCzo } from './lib/czo.mjs';
import { openStore } from './store.mjs';

async function setup(t) {
  const directory = await mkdtemp(join(tmpdir(), 'cezeos-czo-'));
  const filename = join(directory, 'store.sqlite');
  const db = openStore(filename);
  t.after(async () => {
    db.close();
    await rm(directory, { recursive: true, force: true });
  });
  const insert = db.prepare(`INSERT INTO passports (id, issuer, subject, name, bio, public, created)
    VALUES (?, 'https://issuer.example', ?, '', '', 0, 0)`);
  for (const id of ['one', 'two']) insert.run(id, id);
  return { db, filename };
}

const op = (delta, idempotencyKey, accountRef = 'one', reason = 'cosmetic-reward') =>
  ({ accountRef, delta, reason, idempotencyKey });

test('CZO audits changes, scopes idempotency to a passport and enforces the daily earning cap', async t => {
  const { db } = await setup(t);
  const czo = createCzo(db, { dailyEarnLimit: 10 });
  assert.equal(czo.balance('one'), 0);
  assert.throws(() => czo.apply(op(4, 'unknown', 'missing')), { status: 404 });
  assert.throws(() => czo.apply(op(-1, 'overdraw')), { status: 409 });

  const earned = czo.apply(op(8, 'award'));
  assert.equal(earned.balance, 8);
  assert.equal(earned.account_ref, 'one');
  assert.equal(earned.reason, 'cosmetic-reward');
  assert.ok(earned.operation_id && earned.timestamp > 0);
  assert.equal(czo.apply(op(-5, 'purchase')).balance, 3);
  assert.deepEqual(czo.apply(op(8, 'award')), earned);
  assert.throws(() => czo.apply(op(7, 'award')), { status: 409 });
  assert.throws(() => czo.apply(op(8, 'award', 'one', 'different-reason')), { status: 409 });
  assert.throws(() => czo.apply(op(3, 'second-award')), { status: 409 });
  assert.equal(czo.apply(op(10, 'award', 'two')).balance, 10);
  assert.equal(czo.balance('one'), 3);
  assert.deepEqual(czo.reconcile('one'), { expected: 3, recorded: 3, consistent: true });
  db.prepare('UPDATE czo_operations SET balance = 4 WHERE account_ref = ? AND idempotency_key = ?')
    .run('one', 'purchase');
  assert.deepEqual(czo.reconcile('one'), { expected: 3, recorded: 4, consistent: false });
});

test('CZO serializes conflicting updates across SQLite connections', async t => {
  const { db, filename } = await setup(t);
  const czo = createCzo(db);
  czo.apply(op(5, 'initial'));

  async function race(operations) {
    const gate = new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT));
    const workers = operations.map(operation => new Worker(`
      const { parentPort, workerData } = require('node:worker_threads');
      const { DatabaseSync } = require('node:sqlite');
      (async () => {
        const { createCzo } = await import(workerData.module);
        const db = new DatabaseSync(workerData.filename);
        db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
        const czo = createCzo(db);
        parentPort.postMessage('ready');
        Atomics.wait(workerData.gate, 0, 0, 5000);
        try {
          parentPort.postMessage({ result: czo.apply(workerData.operation) });
        } catch (error) {
          parentPort.postMessage({ status: error.status, message: error.message });
        } finally {
          db.close();
        }
      })().catch(error => { throw error; });
    `, { eval: true, workerData: { gate, filename, operation, module: new URL('./lib/czo.mjs', import.meta.url).href } }));
    try {
      await Promise.all(workers.map(worker => once(worker, 'message')));
      const results = workers.map(worker => once(worker, 'message').then(([result]) => result));
      Atomics.store(gate, 0, 1);
      Atomics.notify(gate, 0);
      return await Promise.all(results);
    } finally {
      await Promise.all(workers.map(worker => worker.terminate()));
    }
  }

  const duplicate = await race([op(3, 'bonus'), op(3, 'bonus')]);
  assert.ok(duplicate[0].result);
  assert.deepEqual(duplicate[0], duplicate[1]);
  assert.equal(czo.balance('one'), 8);

  const spends = await race([op(-5, 'first'), op(-5, 'second')]);
  assert.equal(spends.filter(item => item.result?.balance === 3).length, 1);
  assert.equal(spends.filter(item => item.status === 409).length, 1);
  assert.deepEqual(czo.reconcile('one'), { expected: 3, recorded: 3, consistent: true });
});

test('CZO cosmetic checkout debits once, restricts equip to ownership and exposes the public style', async t => {
  const { db } = await setup(t);
  const czo = createCzo(db);
  const sku = 'passport-frame-amber';
  assert.throws(() => czo.purchase('one', sku), { status: 409 });
  assert.throws(() => czo.equip('one', sku), { status: 403 });
  assert.throws(() => czo.apply(op(100, 'cosmetic.' + sku)), { status: 400 });
  czo.apply(op(110, 'award'));
  assert.deepEqual(czo.purchase('one', sku), { sku, balance: 10 });
  assert.deepEqual(czo.purchase('one', sku), { sku, balance: 10 });
  assert.equal(czo.cosmetics('one').items.find(item => item.sku === sku).owned, true);
  assert.throws(() => czo.equip('two', sku), { status: 403 });
  czo.equip('one', sku);
  assert.equal(czo.passportFrame('one'), 'amber');
  czo.equip('one', null);
  assert.equal(czo.passportFrame('one'), null);
  assert.deepEqual(czo.reconcile('one'), { expected: 10, recorded: 10, consistent: true });
});
