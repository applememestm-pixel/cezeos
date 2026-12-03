import { randomUUID, createHmac } from 'node:crypto';

export function createLive({ problem, clean, env }) {
  const rooms = new Map();
  const stun = env.CEZEOS_LIVE_STUN;
  const turn = env.CEZEOS_LIVE_TURN;
  const secret = env.CEZEOS_LIVE_TURN_SECRET;
  if (Boolean(turn) !== Boolean(secret) || (turn && !/^turns?:/.test(turn)) ||
      (stun && !/^stuns?:/.test(stun))) {
    throw new Error('Проверьте настройки STUN и TURN для эфиров.');
  }

  function ice() {
    const servers = stun ? [{ urls: stun }] : [];
    if (turn) {
      const username = Math.floor(Date.now() / 1000 + 3600) + ':' + randomUUID();
      const credential = createHmac('sha1', secret).update(username).digest('base64');
      servers.push({ urls: turn, username, credential });
    }
    return servers;
  }

  function description(value, type) {
    if (typeof value !== 'string' || value.length > 24000 || !value.startsWith('v=0')) {
      throw problem(400, 'Некорректное описание подключения.');
    }
    return { type, sdp: value };
  }

  return function live({ method, id, action, member, input, ticket }) {
    const now = Date.now();
    for (const [roomId, room] of rooms) {
      if (room.expires <= now) rooms.delete(roomId);
      else for (const [key, peer] of room.peers) {
        if (peer.expires <= now) room.peers.delete(key);
      }
    }

    if (!id && method === 'POST') {
      if (!member) throw problem(401, 'Войдите, чтобы начать эфир.');
      const title = clean(input.title, 120);
      if (!title) throw problem(400, 'Введите название эфира.');
      const existing = [...rooms].find(([, room]) => room.owner === member);
      if (existing) rooms.delete(existing[0]);
      if (rooms.size >= 24) throw problem(503, 'Все места для эфиров заняты.');
      const id = randomUUID();
      rooms.set(id, { title, owner: member, expires: now + 30000, peers: new Map() });
      return { id, iceServers: ice() };
    }
    const room = rooms.get(id);
    if (!room) throw problem(404, 'Эфир завершён или недоступен.');
    if (!action && method === 'GET') return { title: room.title };
    if (action === 'join' && method === 'POST') {
      const offer = description(input.sdp, 'offer');
      if (room.peers.size >= 15) throw problem(409, 'В эфире уже 15 зрителей.');
      const ticket = randomUUID();
      room.peers.set(ticket, { offer, expires: now + 20000 });
      return { ticket };
    }
    if (action === 'ice' && method === 'POST') return { iceServers: ice() };
    if (action === 'watch' && method === 'POST') {
      const peer = room.peers.get(ticket);
      if (!peer) throw problem(404, 'Подключение истекло.');
      if (input.leave === true) room.peers.delete(ticket);
      else peer.expires = now + 20000;
      return { answer: peer.answer ?? null };
    }

    if (!member || room.owner !== member) throw problem(403, 'Управлять эфиром может только автор.');
    if (action === 'host' && method === 'POST') {
      room.expires = now + 30000;
      return { peers: [...room.peers].map(([ticket, peer]) => ({ ticket, offer: peer.answer ? null : peer.offer })) };
    }
    if (action === 'answer' && method === 'POST') {
      const peer = room.peers.get(ticket);
      if (!peer) throw problem(404, 'Подключение истекло.');
      peer.answer ??= description(input.sdp, 'answer');
      return {};
    }
    if (!action && method === 'DELETE') {
      rooms.delete(id);
      return {};
    }
    throw problem(404, 'Действие недоступно.');
  };
}
