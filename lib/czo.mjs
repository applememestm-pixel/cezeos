import { randomUUID } from 'node:crypto';
import { problem, transaction } from './posts.mjs';

const dayMs = 86_400_000;
const identifier = /^[a-zA-Z0-9._:-]{1,128}$/;
const shop = Object.freeze({
  'passport-frame-amber': Object.freeze({ slot: 'passport-frame', label: 'Янтарная рамка', style: 'amber', price: 100 }),
  'passport-frame-indigo': Object.freeze({ slot: 'passport-frame', label: 'Рамка индиго', style: 'indigo', price: 100 })
});

function itemFor(sku) {
  if (typeof sku !== 'string' || !Object.hasOwn(shop, sku)) throw problem(404, 'Оформление не найдено.');
  return shop[sku];
}

export function createCzo(db, { dailyEarnLimit = 10_000 } = {}) {
  if (!Number.isSafeInteger(dailyEarnLimit) || dailyEarnLimit < 1) {
    throw new TypeError('Лимит начислений CZO должен быть положительным целым числом.');
  }

  const account = db.prepare('SELECT 1 FROM passports WHERE id = ?');
  const latest = db.prepare('SELECT balance FROM czo_operations WHERE account_ref = ? ORDER BY sequence DESC LIMIT 1');
  const replay = db.prepare(`SELECT operation_id, account_ref, delta, reason, timestamp, idempotency_key, balance
    FROM czo_operations WHERE account_ref = ? AND idempotency_key = ?`);
  const earned = db.prepare(`SELECT COALESCE(SUM(delta), 0) AS total FROM czo_operations
    WHERE account_ref = ? AND delta > 0 AND timestamp >= ? AND timestamp < ?`);
  const insert = db.prepare(`INSERT INTO czo_operations
    (operation_id, account_ref, delta, reason, timestamp, idempotency_key, balance) VALUES (?, ?, ?, ?, ?, ?, ?)
    RETURNING operation_id, account_ref, delta, reason, timestamp, idempotency_key, balance`);
  const history = db.prepare('SELECT delta, balance FROM czo_operations WHERE account_ref = ? ORDER BY sequence');

  const entitlement = db.prepare('SELECT operation_id,granted FROM czo_entitlements WHERE account_ref=? AND sku=?');
  const owned = db.prepare('SELECT sku,granted FROM czo_entitlements WHERE account_ref=? ORDER BY granted');
  const grant = db.prepare('INSERT INTO czo_entitlements VALUES (?,?,?,?)');
  const equip = db.prepare(`INSERT INTO czo_cosmetic_choices VALUES (?,?,?)
    ON CONFLICT(account_ref,slot) DO UPDATE SET sku=excluded.sku`);
  const unequip = db.prepare('DELETE FROM czo_cosmetic_choices WHERE account_ref=? AND slot=?');
  const equipped = db.prepare('SELECT sku FROM czo_cosmetic_choices WHERE account_ref=? AND slot=?');
  const premiumLatest = db.prepare('SELECT premium_until FROM passport_premium_operations WHERE account_ref=? ORDER BY sequence DESC LIMIT 1');
  const premiumReplay = db.prepare(`SELECT operation_id, account_ref, premium_until, reason, created, idempotency_key
    FROM passport_premium_operations WHERE account_ref=? AND idempotency_key=?`);
  const premiumWrite = db.prepare(`INSERT INTO passport_premium_operations
    (operation_id, account_ref, premium_until, reason, created, idempotency_key) VALUES (?,?,?,?,?,?)
    RETURNING operation_id, account_ref, premium_until, reason, created, idempotency_key`);

  function requireAccount(accountRef) {
    if (typeof accountRef !== 'string' || !identifier.test(accountRef) || !account.get(accountRef)) {
      throw problem(404, 'Паспорт CZO не найден.');
    }
  }

  function applyOperation({ accountRef, delta, reason, idempotencyKey }) {
    requireAccount(accountRef);
    const previous = replay.get(accountRef, idempotencyKey);
    if (previous) {
      if (previous.delta !== delta || previous.reason !== reason) {
        throw problem(409, 'Ключ операции CZO уже использован для другой операции.');
      }
      return previous;
    }

    const timestamp = Date.now();
    const balance = (latest.get(accountRef)?.balance ?? 0) + delta;
    if (balance < 0 || !Number.isSafeInteger(balance)) throw problem(409, 'Недостаточно CZO или недопустимый баланс.');
    if (delta > 0) {
      const dayStart = timestamp - timestamp % dayMs;
      if (delta > dailyEarnLimit - earned.get(accountRef, dayStart, dayStart + dayMs).total) {
        throw problem(409, 'Достигнут дневной лимит начислений CZO.');
      }
    }

    return insert.get(randomUUID(), accountRef, delta, reason, timestamp, idempotencyKey, balance);
  }

  return {
    setPremium({ accountRef, until, reason, idempotencyKey }) {
      if ((until !== null && !Number.isSafeInteger(until)) || typeof reason !== 'string' || !identifier.test(reason) ||
          typeof idempotencyKey !== 'string' || !identifier.test(idempotencyKey)) {
        throw problem(400, 'Некорректная операция Premium.');
      }
      return transaction(db, () => {
        requireAccount(accountRef);
        const previous = premiumReplay.get(accountRef, idempotencyKey);
        if (previous) {
          if (previous.premium_until !== until || previous.reason !== reason) {
            throw problem(409, 'Ключ Premium уже использован для другой операции.');
          }
          return previous;
        }
        const now = Date.now();
        if (until !== null && (until <= now || until > now + 366 * dayMs)) {
          throw problem(400, 'Срок Premium должен заканчиваться в течение ближайших 366 дней.');
        }
        return premiumWrite.get(randomUUID(), accountRef, until, reason, now, idempotencyKey);
      });
    },

    premiumUntil(accountRef) {
      requireAccount(accountRef);
      const until = premiumLatest.get(accountRef)?.premium_until;
      return until > Date.now() ? until : null;
    },

    apply({ accountRef, delta, reason, idempotencyKey }) {
      if (!Number.isSafeInteger(delta) || delta === 0 || typeof reason !== 'string' ||
          !identifier.test(reason) || typeof idempotencyKey !== 'string' || !identifier.test(idempotencyKey) ||
          idempotencyKey.startsWith('cosmetic.')) throw problem(400, 'Некорректная операция CZO.');
      return transaction(db, () => applyOperation({ accountRef, delta, reason, idempotencyKey }));
    },

    cosmetics(accountRef) {
      requireAccount(accountRef);
      const purchased = new Set(owned.all(accountRef).map(item => item.sku));
      const active = equipped.get(accountRef, 'passport-frame')?.sku ?? null;
      return {
        balance: latest.get(accountRef)?.balance ?? 0,
        items: Object.entries(shop).map(([sku,item]) => ({
          sku, label: item.label, price: item.price, owned: purchased.has(sku), active: active === sku
        }))
      };
    },

    purchase(accountRef, sku) {
      const item = itemFor(sku);
      return transaction(db, () => {
        requireAccount(accountRef);
        if (!entitlement.get(accountRef, sku)) {
          const operation = applyOperation({ accountRef, delta: -item.price,
            reason: 'cosmetic.purchase', idempotencyKey: 'cosmetic.' + sku });
          grant.run(accountRef, sku, operation.operation_id, operation.timestamp);
        }
        return { sku, balance: latest.get(accountRef)?.balance ?? 0 };
      });
    },

    equip(accountRef, sku) {
      return transaction(db, () => {
        requireAccount(accountRef);
        if (sku === null) unequip.run(accountRef, 'passport-frame');
        else {
          const item = itemFor(sku);
          if (!entitlement.get(accountRef, sku)) throw problem(403, 'Сначала получите это оформление.');
          equip.run(accountRef, item.slot, sku);
        }
        return { sku };
      });
    },

    entitlementSnapshot(accountRef) {
      requireAccount(accountRef);
      return {
        owned: owned.all(accountRef).map(item => item.sku).filter(sku => Object.hasOwn(shop,sku)),
        frame: equipped.get(accountRef,'passport-frame')?.sku ?? null
      };
    },

    passportFrame(accountRef) {
      const sku = equipped.get(accountRef, 'passport-frame')?.sku;
      return sku && shop[sku]?.style || null;
    },

    balance(accountRef) {
      requireAccount(accountRef);
      return latest.get(accountRef)?.balance ?? 0;
    },

    reconcile(accountRef) {
      requireAccount(accountRef);
      let expected = 0;
      let recorded = 0;
      let consistent = true;
      for (const row of history.iterate(accountRef)) {
        expected += row.delta;
        recorded = row.balance;
        if (!Number.isSafeInteger(expected) || expected < 0 || recorded !== expected) consistent = false;
      }
      return { expected, recorded, consistent };
    }
  };
}
