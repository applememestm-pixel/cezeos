import { createHash, randomBytes } from 'node:crypto';

const token = () => randomBytes(32).toString('base64url');
const digest = value => createHash('sha256').update(value).digest('hex');
const cookieName = 'cezeos_aqua_login';
const cookiePath = '/api/auth/aquamarine';
const age = 300;

export function createAquamarineLogin({ issuer, audience, problem, authenticate }) {
  const pending = new Map();
  const cookie = (value, lifetime) => cookieName + '=' + value +
    '; Path=' + cookiePath + '; Secure; HttpOnly; SameSite=Strict; Max-Age=' + lifetime;
  return {
    start() {
      const now = Date.now();
      for (const [id, request] of pending) if (request.expires <= now) pending.delete(id);
      if (pending.size >= 1000) throw problem(429, 'Слишком много попыток входа. Попробуйте позже.');
      const browser = token(), challenge = token();
      pending.set(digest(browser), { challenge, expires: now + age * 1000 });
      return { cookie: cookie(browser, age), details: { issuer, audience, challenge, purpose: 'link' } };
    },
    finish(header, proof) {
      const browser = new RegExp('(?:^|;\\s*)' + cookieName + '=([\\w-]{43})(?:;|$)').exec(header ?? '')?.[1];
      const id = browser && digest(browser);
      const request = pending.get(id);
      if (!request || request.expires <= Date.now()) throw problem(400, 'Запросите новый код входа в этом браузере.');
      const session = authenticate(request.challenge, proof);
      pending.delete(id);
      return [cookie('', 0), session];
    }
  };
}
