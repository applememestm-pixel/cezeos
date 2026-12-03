// Адрес клиента и ограничение частоты запросов (CZ-SEC-003, части 1–2).
//
// clientAddress: адрес TCP-соединения, если он не из CEZEOS_TRUSTED_PROXIES.
// Заголовок X-Forwarded-For читается ТОЛЬКО от доверенного прокси и
// разбирается справа налево: берётся первый адрес, который не является
// доверенным прокси. От неизвестных соединений заголовок игнорируется,
// поэтому подмена X-Forwarded-For не обходит лимиты.
//
// Деморежим этим адресом не пользуется: для него любой заголовок пересылки
// означает «не локально» (demo.mjs).
import { isIP } from 'node:net';

const privateRanges = ['127.0.0.0/8', '10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '169.254.0.0/16', '::1', 'fc00::/7', 'fe80::/10'];

function normalize(address) {
  if (typeof address !== 'string') return '';
  const value = address.trim().replace(/^\[|\]$/g, '');
  return value.toLowerCase().startsWith('::ffff:') && isIP(value.slice(7)) === 4 ? value.slice(7) : value.toLowerCase();
}

function ipv4(address) {
  return address.split('.').reduce((sum, part) => sum * 256 + Number(part), 0);
}

function ipv6(address) {
  const [head, tail = ''] = address.split('::');
  const parts = value => value ? value.split(':') : [];
  const left = parts(head), right = parts(tail);
  const groups = address.includes('::') ? [...left, ...Array(8 - left.length - right.length).fill('0'), ...right] : left;
  return groups.reduce((sum, group) => (sum << 16n) + BigInt('0x' + (group || '0')), 0n);
}

function rule(entry) {
  const [base, bits] = entry.split('/');
  const address = normalize(base);
  const family = isIP(address);
  if (!family) throw new Error('CEZEOS_TRUSTED_PROXIES: некорректный адрес ' + entry);
  const size = family === 4 ? 32 : 128;
  const prefix = bits === undefined ? size : Number(bits);
  if (!Number.isInteger(prefix) || prefix < 0 || prefix > size) throw new Error('CEZEOS_TRUSTED_PROXIES: некорректная маска ' + entry);
  if (family === 4) {
    const mask = prefix === 0 ? 0 : (~0 << (32 - prefix)) >>> 0;
    const net = (ipv4(address) & mask) >>> 0;
    return candidate => isIP(candidate) === 4 && ((ipv4(candidate) & mask) >>> 0) === net;
  }
  const mask = prefix === 0 ? 0n : ((1n << 128n) - 1n) ^ ((1n << BigInt(128 - prefix)) - 1n);
  const net = ipv6(address) & mask;
  return candidate => isIP(candidate) === 6 && (ipv6(candidate) & mask) === net;
}

// "private" — loopback и частные сети (контейнер Caddy в сети Compose).
export function trustedProxies(setting = '') {
  const entries = setting.split(',').map(item => item.trim()).filter(Boolean)
    .flatMap(item => item === 'private' ? privateRanges : [item]);
  const rules = entries.map(rule);
  return address => rules.some(test => test(normalize(address)));
}

export function createAddressing(env) {
  const trusted = trustedProxies(env.CEZEOS_TRUSTED_PROXIES || '');
  let warned = false;
  return function clientAddress(req) {
    const peer = normalize(req.socket.remoteAddress);
    const header = req.headers['x-forwarded-for'];
    if (!trusted(peer)) {
      if (header && !warned && trustedProxies('private')(peer)) {
        warned = true;
        console.error('Запрос с X-Forwarded-For от ' + peer + ', но CEZEOS_TRUSTED_PROXIES его не включает: ' +
          'лимиты считаются по адресу прокси. Укажите адрес прокси в CEZEOS_TRUSTED_PROXIES.');
      }
      return peer;
    }
    const chain = String(header || '').split(',').map(normalize).filter(value => isIP(value));
    for (let index = chain.length - 1; index >= 0; index--) {
      if (!trusted(chain[index])) return chain[index];
    }
    return chain[0] || peer;
  };
}

// Классы запросов: [ёмкость, окно в мс].
export const limitClasses = {
  auth: [20, 60_000],       // вход через Telegram, деморегистрация — по адресу
  live: [120, 60_000],
  write: [30, 60_000],      // записи, комментарии, сообщества, Wiki, Синклит
  react: [120, 60_000],     // реакции, закладки, подписки, дружба, вступление
  upload: [120, 3_600_000], // загрузки файлов
  bulk: [20, 3_600_000],    // запись с вложением в теле JSON (формат до 2.0)
  read: [600, 60_000]       // чтение API
};

// Token bucket в памяти процесса: один процесс на Регион, Redis не нужен.
// Перезапуск сбрасывает счётчики — это приемлемо для текущего масштаба.
export function createLimiter({ classes = limitClasses, maxKeys = 50_000, now = () => Date.now() } = {}) {
  const buckets = new Map();
  return function take(kind, key) {
    const [capacity, window] = classes[kind];
    const id = kind + ':' + key;
    const time = now();
    const refill = capacity / window;
    let bucket = buckets.get(id);
    if (bucket) {
      buckets.delete(id);
      bucket.tokens = Math.min(capacity, bucket.tokens + (time - bucket.time) * refill);
      bucket.time = time;
    } else {
      bucket = { tokens: capacity, time };
      if (buckets.size >= maxKeys) buckets.delete(buckets.keys().next().value);
    }
    buckets.set(id, bucket);
    if (bucket.tokens >= 1) {
      bucket.tokens -= 1;
      return 0;
    }
    return Math.ceil((1 - bucket.tokens) / refill / 1000);
  };
}

export function limitClass(method, resource, id, action, hasMedia) {
  if (resource === 'auth' || (resource === 'session' && id === 'demo')) return 'auth';
  if (method === 'GET' || method === 'HEAD') return 'read';
  if (resource === 'live' && ['host', 'answer', 'watch'].includes(action)) return 'live';
  if (resource === 'uploads') return 'upload';
  if (resource === 'posts' && !id && method === 'POST' && hasMedia) return 'bulk';
  if (['like', 'bookmark', 'follow', 'friend', 'join', 'members'].includes(action)) return 'react';
  if (resource === 'session') return 'read';
  return 'write';
}
