import { randomBytes, randomInt, randomUUID } from 'node:crypto';

const day = 86_400_000;
const date = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Moscow', month: 'numeric', day: 'numeric' });

function themeFor(timestamp) {
  const values = date.formatToParts(timestamp);
  const month = Number(values.find(part => part.type === 'month').value);
  const day = Number(values.find(part => part.type === 'day').value);
  return (month === 10 && day >= 25) || (month === 11 && day <= 2) ? 'halloween' : 'new-year';
}

export function createSanta(db, { transaction, problem, clock = Date.now }) {
  db.exec(`CREATE TABLE IF NOT EXISTS santa_exchanges (
        id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
        title TEXT NOT NULL, invite TEXT NOT NULL UNIQUE,
        capacity INTEGER NOT NULL CHECK (capacity BETWEEN 4 AND 30),
        duration INTEGER NOT NULL CHECK (duration BETWEEN 2 AND 365),
        gifts_at INTEGER,
        drawn INTEGER NOT NULL DEFAULT 0 CHECK (drawn IN (0, 1))
      ) STRICT;
      CREATE TABLE IF NOT EXISTS santa_participants (
        exchange TEXT NOT NULL REFERENCES santa_exchanges(id) ON DELETE CASCADE,
        member TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
        wishes TEXT NOT NULL DEFAULT '',
        recipient TEXT,
        PRIMARY KEY (exchange, member),
        UNIQUE (exchange, recipient),
        CHECK (member <> recipient),
        FOREIGN KEY (exchange, recipient) REFERENCES santa_participants(exchange, member)
      ) STRICT;
      CREATE INDEX IF NOT EXISTS santa_participants_member ON santa_participants(member);`);
  const list = db.prepare(`SELECT e.id, e.title, e.drawn, e.owner = ? AS owned
    FROM santa_exchanges e JOIN santa_participants p ON p.exchange = e.id
    WHERE p.member = ? ORDER BY e.title, e.id`);
  const exchangeById = db.prepare('SELECT * FROM santa_exchanges WHERE id = ?');
  const exchangeByInvite = db.prepare('SELECT * FROM santa_exchanges WHERE invite = ?');
  const membership = db.prepare('SELECT wishes, recipient FROM santa_participants WHERE exchange = ? AND member = ?');
  const roster = db.prepare(`SELECT member FROM santa_participants WHERE exchange = ? ORDER BY member`);
  const recipient = db.prepare(`SELECT u.name, p.wishes FROM santa_participants p JOIN profiles u ON u.id = p.member
    WHERE p.exchange = ? AND p.member = ?`);
  const anonymousRecipient = db.prepare('SELECT wishes FROM santa_participants WHERE exchange = ? AND member = ?');
  const create = db.prepare('INSERT INTO santa_exchanges (id, owner, title, invite, capacity, duration) VALUES (?, ?, ?, ?, ?, ?)');
  const add = db.prepare('INSERT INTO santa_participants (exchange, member) VALUES (?, ?)');
  const count = db.prepare('SELECT COUNT(*) AS total FROM santa_participants WHERE exchange = ?');
  const setWishes = db.prepare('UPDATE santa_participants SET wishes = ? WHERE exchange = ? AND member = ?');
  const remove = db.prepare('DELETE FROM santa_participants WHERE exchange = ? AND member = ?');
  const assign = db.prepare('UPDATE santa_participants SET recipient = ? WHERE exchange = ? AND member = ?');
  const close = db.prepare('UPDATE santa_exchanges SET drawn = 1, gifts_at = ? WHERE id = ?');

  function detail(exchange, participant, owned) {
    const { id, title, drawn, invite, capacity, duration, gifts_at: giftsAt } = exchange;
    const now = clock();
    const revealsAt = giftsAt === null ? null : giftsAt - day;
    const assigned = drawn && (now < revealsAt ? anonymousRecipient : recipient).get(id, participant.recipient);
    return {
      id, title, drawn: Boolean(drawn), owned, wishes: participant.wishes,
      total: count.get(id).total, capacity, duration, giftsAt, revealsAt,
      theme: themeFor(giftsAt ?? now + duration * day),
      ...(owned && { invite }),
      ...(assigned && { recipient: assigned })
    };
  }

  return (member, method, id, action, input) => {
    if (method === 'GET' && !id && !action) return list.all(member, member);
    if (method === 'POST' && !id && !action) return transaction(() => {
      const title = typeof input.title === 'string' ? input.title.trim() : '';
      if (!title || title.length > 100) throw problem(400, 'Укажите название до 100 символов.');
      const { capacity, duration } = input;
      if (!Number.isInteger(capacity) || capacity < 4 || capacity > 30) throw problem(400, 'Укажите лимит от 4 до 30 участников.');
      if (!Number.isInteger(duration) || duration < 2 || duration > 365) throw problem(400, 'Укажите длительность от 2 до 365 дней.');
      const exchange = randomUUID();
      create.run(exchange, member, title, randomBytes(24).toString('base64url'), capacity, duration);
      add.run(exchange, member);
      return { id: exchange };
    });
    if (method === 'POST' && id === 'join' && !action) return transaction(() => {
      const exchange = typeof input.invite === 'string' && /^[\w-]{32}$/.test(input.invite) && exchangeByInvite.get(input.invite);
      if (!exchange) throw problem(404, 'Приглашение не найдено.');
      if (membership.get(exchange.id, member)) return { id: exchange.id };
      if (exchange.drawn) throw problem(409, 'Жеребьёвка уже прошла.');
      if (count.get(exchange.id).total >= exchange.capacity) throw problem(409, 'Свободных мест больше нет.');
      add.run(exchange.id, member);
      return { id: exchange.id };
    });

    function forParticipant() {
      const exchange = id && exchangeById.get(id);
      const participant = exchange && membership.get(id, member);
      if (!participant) throw problem(404, 'Обмен не найден.');
      return { exchange, participant, owned: exchange.owner === member };
    }

    if (method === 'GET' && id && !action) {
      const { exchange, participant, owned } = forParticipant();
      return detail(exchange, participant, owned);
    }
    if (method === 'POST' && ['wishes', 'leave', 'draw'].includes(action)) return transaction(() => {
      const { exchange, participant, owned } = forParticipant();
      if (action === 'draw' && !owned) throw problem(403, 'Жеребьёвку проводит организатор.');
      if (exchange.drawn) {
        if (action === 'draw') return detail(exchange, participant, owned);
        throw problem(409, 'Жеребьёвка уже прошла.');
      }
      if (action === 'wishes') {
        if (typeof input.wishes !== 'string' || input.wishes.trim().length > 1000) throw problem(400, 'Пожелания должны быть до 1000 символов.');
        setWishes.run(input.wishes.trim(), id, member);
        return { ok: true };
      }
      if (action === 'leave') {
        if (owned) throw problem(409, 'Организатор участвует в обмене.');
        remove.run(id, member);
        return { ok: true };
      }

      const members = roster.all(id).map(entry => entry.member);
      if (members.length < 4) throw problem(409, 'Для жеребьёвки нужны хотя бы четыре участника.');
      // Перемешивание Фишера — Йетса с повтором, пока никто не вытянет себя.
      const recipients = members.slice();
      do {
        for (let index = recipients.length - 1; index > 0; index--) {
          const other = randomInt(index + 1);
          [recipients[index], recipients[other]] = [recipients[other], recipients[index]];
        }
      } while (recipients.some((value, index) => value === members[index]));
      members.forEach((giver, index) => assign.run(recipients[index], id, giver));
      close.run(clock() + exchange.duration * day, id);
      return detail(exchangeById.get(id), membership.get(id, member), owned);
    });
    throw problem(404, 'Запрос не найден.');
  };
}
