import { randomUUID } from 'node:crypto';
import { acePackageLimit } from '../public/ace-package.js';
import { problem, transaction } from './posts.mjs';

export const aceSyncLimit = Math.ceil((acePackageLimit + 16) / 3) * 4 + 1024;

function validBytes(value, length, limit = length) {
  if (typeof value !== 'string' || value.length > Math.ceil(limit / 3) * 4 ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(value) || value.length % 4 !== 0) return false;
  const bytes = Buffer.from(value, 'base64');
  return bytes.length >= length && bytes.length <= limit && bytes.toString('base64') === value;
}

export function createAceSync(db) {
  const select = db.prepare('SELECT revision, envelope, changed FROM ace_sync WHERE member=?');
  const save = db.prepare(`INSERT INTO ace_sync (member,revision,envelope,changed) VALUES (?,?,?,?)
    ON CONFLICT(member) DO UPDATE SET revision=excluded.revision,envelope=excluded.envelope,changed=excluded.changed
    RETURNING revision, changed`);
  return {
    get(member) {
      const row = select.get(member);
      return row ? { revision: row.revision, changed: row.changed, encrypted: row.envelope ? JSON.parse(row.envelope) : null } :
        { revision: null, changed: null, encrypted: null };
    },
    set(member, revision, encrypted) {
      if (revision !== null && (typeof revision !== 'string' || !/^[a-f0-9-]{36}$/.test(revision))) {
        throw problem(400, 'Неизвестная версия синхронизации.');
      }
      if (encrypted !== null && (!encrypted || encrypted.version !== 1 ||
          !validBytes(encrypted.salt, 16) || !validBytes(encrypted.iv, 12) ||
          !validBytes(encrypted.data, 17, acePackageLimit + 16))) {
        throw problem(400, 'Некорректный зашифрованный пакет оформления.');
      }
      const envelope = encrypted === null ? null : JSON.stringify({
        version: 1, salt: encrypted.salt, iv: encrypted.iv, data: encrypted.data
      });
      return transaction(db, () => {
        if ((select.get(member)?.revision ?? null) !== revision) {
          throw problem(409, 'Облачная копия изменилась. Откройте настройки синхронизации ещё раз.');
        }
        return save.get(member, randomUUID(), envelope, Date.now());
      });
    }
  };
}
