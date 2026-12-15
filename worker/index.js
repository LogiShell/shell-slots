// slots.lsh.dev: the public booking page of a Slots shell and its small API.
//   POST   /api/calendars                     a new calendar: { id, key, link }. The key stays in the owner's shell.
//   PUT    /api/c/:id/config                  owner: name, title, zone, hours and busy times (no titles)
//   GET    /api/c/:id                         public: who, what, and the free slots
//   POST   /api/c/:id/book                    public: { start, name, email, company?, note?, tz }
//   GET    /api/c/:id/bookings                owner: the bookings
//   GET|DELETE /api/c/:id/bookings/:bid       owner key, or the guest's own cancel token (x-cancel-token)
//   GET    /c/:id                             the booking page
import { DurableObject } from 'cloudflare:workers';
import { cleanConfig, cleanBooking, openSlots } from './rules.js';

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'access-control-allow-headers': 'authorization, content-type, x-cancel-token',
  'access-control-max-age': '86400',
};
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...CORS } });
const fail = (status, error, extra = {}) => json({ error, ...extra }, status);
const ID = /^[a-z0-9]{10}$/;

function randomId(len, alphabet = 'abcdefghijkmnpqrstuvwxyz23456789') {
  const bytes = crypto.getRandomValues(new Uint8Array(len));
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
}
const randomHex = (n) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => b.toString(16).padStart(2, '0')).join('');
async function sha256(s) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, '0')).join('');
}
function same(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}
const LIMIT = 64 * 1024;
/** The JSON body, read no further than LIMIT bytes; null when it is bigger or not JSON. */
async function body(req) {
  if (Number(req.headers.get('content-length') || 0) > LIMIT) return null;
  if (!req.body) return null;
  const reader = req.body.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > LIMIT) { reader.cancel().catch(() => {}); return null; }
    chunks.push(value);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) { all.set(c, at); at += c.byteLength; }
  try { return JSON.parse(new TextDecoder().decode(all)); } catch { return null; }
}
const hidden = ({ cancelHash, ...b }) => b;

/** One calendar: its owner key (hashed), its config and its bookings. One object per calendar. Everything that waits
 *  on something other than this object's storage (the body, hashing) happens before storage is read, so between
 *  reading the bookings and writing them back no other request can run: two guests cannot take the same minute. */
export class Calendar extends DurableObject {
  async fetch(req) {
    const url = new URL(req.url);
    const parts = url.pathname.split('/').filter(Boolean); // api, c, :id, what?, bid?
    const [, , , what = '', bid = ''] = parts;
    const route = `${req.method} ${what}${bid ? '/:bid' : ''}`;
    const now = new Date();

    // 1. Everything that is not storage.
    const sent = ['POST', 'PUT'].includes(req.method) ? await body(req) : null;
    const key = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
    const keyHash = key ? await sha256(key) : '';
    const token = req.headers.get('x-cancel-token') || '';
    const tokenHash = token ? await sha256(token) : '';
    const cancel = route === 'POST book' ? randomHex(16) : '';
    const cancelHash = cancel ? await sha256(cancel) : '';

    // 2. Storage only from here on.
    if (route === 'POST init') {
      if (url.hostname !== 'do' || parts.length !== 4) return fail(404, 'Не нашёл.');
      if (await this.ctx.storage.get('meta')) return fail(409, 'Уже создан.');
      if (!sent || typeof sent.keyHash !== 'string' || sent.keyHash.length !== 64) return fail(400, 'Пустой запрос.');
      await this.ctx.storage.put('meta', { keyHash: sent.keyHash, created: now.toISOString() });
      return json({ ok: true });
    }
    const meta = await this.ctx.storage.get('meta');
    if (!meta) return fail(404, 'Такой ссылки нет.');
    const owner = !!keyHash && same(keyHash, meta.keyHash);
    const config = await this.ctx.storage.get('config');
    const bookings = (await this.ctx.storage.get('bookings')) || [];

    switch (route) {
      case 'GET ': {
        if (!config) return json({ ready: false });
        return json({ ready: true, name: config.name, title: config.title, tz: config.tz, duration: config.settings.duration, slots: openSlots(config, bookings, now) });
      }
      case 'PUT config': {
        if (!owner) return fail(401, 'Нет доступа.');
        const r = cleanConfig(sent, now);
        if (r.error) return fail(400, r.error);
        await this.ctx.storage.put('config', r.config);
        return json({ ok: true, slots: openSlots(r.config, bookings, now).length });
      }
      case 'POST book': {
        // Keep what is still to come and the last month of the past; a cancelled row only for a day.
        const keep = bookings.filter((b) => new Date(b.end) > new Date(now.getTime() - 30 * 864e5) && !(b.cancelled && now - new Date(b.cancelled) > 864e5));
        const r = cleanBooking(sent, config, keep, now);
        if (r.error) return fail(r.taken ? 409 : r.busy ? 429 : 400, r.error, r.taken ? { taken: true } : {});
        const booking = { id: randomId(12), ...r.booking, cancelHash };
        await this.ctx.storage.put('bookings', [...keep, booking]);
        return json({ booking: hidden(booking), cancel, name: config.name, title: config.title, duration: config.settings.duration }, 201);
      }
      case 'GET bookings': {
        if (!owner) return fail(401, 'Нет доступа.');
        return json({ bookings: bookings.map(hidden) });
      }
      case 'GET bookings/:bid':
      case 'DELETE bookings/:bid': {
        if (parts.length !== 5) return fail(404, 'Не нашёл.');
        const b = bookings.find((x) => x.id === bid);
        const guest = !!b && !!tokenHash && same(tokenHash, b.cancelHash);
        if (!owner && !guest) return fail(401, 'Нет доступа.');
        if (!b) return fail(404, 'Такой брони нет.');
        if (req.method === 'GET') return json({ booking: hidden(b) });
        if (!b.cancelled) {
          b.cancelled = now.toISOString();
          b.cancelledBy = owner ? 'owner' : 'guest';
          await this.ctx.storage.put('bookings', bookings);
        }
        return json({ ok: true });
      }
    }
    return fail(404, 'Не нашёл.');
  }
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });

    const ip = req.headers.get('cf-connecting-ip') || 'local';
    if (url.pathname === '/api/calendars' && req.method === 'POST') {
      if (env.MAKE_LIMIT && !(await env.MAKE_LIMIT.limit({ key: ip })).success) return fail(429, 'Слишком часто. Попробуйте через минуту.');
      const id = randomId(10);
      const key = randomHex(24);
      const stub = env.CALENDAR.get(env.CALENDAR.idFromName(id));
      const r = await stub.fetch(new Request(`https://do/api/c/${id}/init`, { method: 'POST', body: JSON.stringify({ keyHash: await sha256(key) }) }));
      if (!r.ok) return fail(500, 'Не получилось, попробуйте ещё раз.');
      const origin = url.hostname === 'slots.lsh.dev' ? 'https://slots.lsh.dev' : url.origin;
      return json({ id, key, link: `${origin}/c/${id}` }, 201);
    }
    const api = url.pathname.match(/^\/api\/c\/([^/]+)(\/.*)?$/);
    if (api) {
      if (!ID.test(api[1])) return fail(404, 'Такой ссылки нет.');
      if (/\/init\/?$/.test(url.pathname)) return fail(404, 'Не нашёл.');
      if (['POST', 'DELETE'].includes(req.method) && env.BOOK_LIMIT && !(await env.BOOK_LIMIT.limit({ key: ip })).success) return fail(429, 'Слишком часто. Попробуйте через минуту.');
      const stub = env.CALENDAR.get(env.CALENDAR.idFromName(api[1]));
      return stub.fetch(req);
    }
    if (/^\/c\/[a-z0-9]{10}\/?$/.test(url.pathname) && ['GET', 'HEAD'].includes(req.method)) {
      const page = await env.ASSETS.fetch(new Request(new URL('/book', url), req));
      return new Response(page.body, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' } });
    }
    if (url.pathname === '/') return Response.redirect('https://shell.lsh.dev/s/LogiShell/shell-slots', 302);
    return env.ASSETS.fetch(req);
  },
};
