import { randomBytes, timingSafeEqual } from 'node:crypto';

const token = /^[A-Za-z0-9_-]{43}$/;

export function createTerraLogin(env, problem) {
  const { CEZEOS_TERRA_ORIGIN: origin, CEZEOS_TERRA_SECRET: secret } = env;
  if (!origin && !secret) return null;
  const target = new URL(origin);
  const local = ['127.0.0.1', 'localhost'].includes(target.hostname);
  if (target.origin !== origin || (target.protocol !== 'https:' && !(local && target.protocol === 'http:')) ||
      typeof secret !== 'string' || Buffer.byteLength(secret) < 32) {
    throw new Error('Настройте CEZEOS_TERRA_ORIGIN и CEZEOS_TERRA_SECRET (от 32 байт).');
  }
  const codes = new Map();
  const authorization = Buffer.from('Bearer ' + secret);
  return {
    authorize(res, state, account) {
      if (!token.test(state ?? '')) throw problem(400, 'Запустите вход из Terra.');
      if (!account) {
        res.writeHead(401, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        return res.end('<!doctype html><html lang="ru"><meta charset="utf-8"><title>CeZeOs ID · Terra</title><p>Войдите в CeZeOs, затем снова выберите вход через CeZeOs ID в Terra.</p><a href="/socials#login">Войти в CeZeOs</a></html>');
      }
      const now = Date.now();
      for (const [code, entry] of codes) if (entry.expires <= now) codes.delete(code);
      if (codes.size >= 1000) throw problem(503, 'Повторите вход чуть позже.');
      const code = randomBytes(32).toString('base64url');
      codes.set(code, { state, account, expires: now + 60_000 });
      const callback = new URL('/auth/callback/cezeos', target);
      callback.search = new URLSearchParams({ state, code });
      res.writeHead(303, { Location: callback.href, 'Cache-Control': 'no-store' });
      res.end();
    },
    exchange(header, { code, state }) {
      const provided = Buffer.from(header ?? '');
      if (provided.length !== authorization.length || !timingSafeEqual(provided, authorization)) {
        throw problem(401, 'Клиент Terra не подтверждён.');
      }
      const entry = codes.get(code);
      if (!entry || entry.state !== state || entry.expires <= Date.now()) throw problem(400, 'Код входа недействителен.');
      codes.delete(code);
      return entry.account;
    }
  };
}
