// slots.lsh.dev: the public booking page of a Slots shell and its small API.
//   POST   /api/calendars                     a new calendar: { id, key, link }. The key stays in the owner's shell.
//   PUT    /api/c/:id/config                  owner: name, title, zone, hours and busy times (no titles)
//   GET    /api/c/:id                         public: who, what, and the free slots
//   POST   /api/c/:id/book                    public: { start, name, email, company?, note?, tz }
//   GET    /api/c/:id/bookings                owner: the bookings
//   DELETE /api/c/:id/bookings/:bid           owner key, or the guest's own cancel token
//   GET    /c/:id                             the booking page
import { DurableObject } from 'cloudflare:workers';
import { cleanConfig, cleanBooking, openSlots } from './rules.js';

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'access-control-allow-headers': 'authorization, content-type',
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
async function body(req) {
  const t = await req.text();
  if (t.length > 64 * 1024) return null;
  try { return JSON.parse(t); } catch { return null; }
}

/** One calendar: its owner key (hashed), its config and its bookings. One object per calendar, so two guests
 *  booking the same minute are served one after the other and the second one hears that the time is taken. */
export class Calendar extends DurableObject {
  async owner(req) {
    const meta = await this.ctx.storage.get('meta');
    const key = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
    return !!meta && !!key && same(await sha256(key), meta.keyHash);
  }

  async fetch(req) {
    const url = new URL(req.url);
    const [, , , , what, bid] = url.pathname.split('/'); // /api/c/:id/:what/:bid
    const meta = await this.ctx.storage.get('meta');
    const now = new Date();

    if (url.pathname.endsWith('/init') && req.method === 'POST') {
      if (meta) return fail(409, 'Уже создан.');
      const { keyHash } = await body(req) || {};
      await this.ctx.storage.put('meta', { keyHash, created: now.toISOString() });
      return json({ ok: true });
    }
    if (!meta) return fail(404, 'Такой ссылки нет.');
    const config = await this.ctx.storage.get('config');
    const bookings = (await this.ctx.storage.get('bookings')) || [];

    if (!what && req.method === 'GET') {
      if (!config) return json({ ready: false });
      return json({ ready: true, name: config.name, title: config.title, tz: config.tz, duration: config.settings.duration, slots: openSlots(config, bookings, now) });
    }
    if (what === 'config' && req.method === 'PUT') {
      if (!(await this.owner(req))) return fail(401, 'Нет доступа.');
      const r = cleanConfig(await body(req));
      if (r.error) return fail(400, r.error);
      await this.ctx.storage.put('config', r.config);
      return json({ ok: true, slots: openSlots(r.config, bookings, now).length });
    }
    if (what === 'book' && req.method === 'POST') {
      const r = cleanBooking(await body(req), config, bookings, now);
      if (r.error) return fail(r.taken ? 409 : 400, r.error, r.taken ? { taken: true } : {});
      const cancel = randomHex(16);
      const booking = { id: randomId(12), ...r.booking, cancelHash: await sha256(cancel) };
      // Keep what is still to come and the last month of the past.
      const keep = bookings.filter((b) => new Date(b.end) > new Date(now.getTime() - 30 * 864e5));
      await this.ctx.storage.put('bookings', [...keep, booking]);
      const { cancelHash, ...shown } = booking;
      return json({ booking: shown, cancel, name: config.name, title: config.title, duration: config.settings.duration }, 201);
    }
    if (what === 'bookings' && req.method === 'GET' && !bid) {
      if (!(await this.owner(req))) return fail(401, 'Нет доступа.');
      return json({ bookings: bookings.map(({ cancelHash, ...b }) => b) });
    }
    if (what === 'bookings' && req.method === 'DELETE' && bid) {
      const b = bookings.find((x) => x.id === bid);
      if (!b) return fail(404, 'Такой брони нет.');
      const token = url.searchParams.get('token') || '';
      const allowed = (await this.owner(req)) || (token && same(await sha256(token), b.cancelHash));
      if (!allowed) return fail(401, 'Нет доступа.');
      b.cancelled = b.cancelled || now.toISOString();
      b.cancelledBy = b.cancelledBy || ((await this.owner(req)) ? 'owner' : 'guest');
      await this.ctx.storage.put('bookings', bookings);
      return json({ ok: true });
    }
    return fail(404, 'Не нашёл.');
  }
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });

    if (url.pathname === '/api/calendars' && req.method === 'POST') {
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
      const stub = env.CALENDAR.get(env.CALENDAR.idFromName(api[1]));
      return stub.fetch(req);
    }
    if (/^\/c\/[a-z0-9]{10}\/?$/.test(url.pathname)) {
      const page = await env.ASSETS.fetch(new Request(new URL('/book', url), req));
      return new Response(page.body, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' } });
    }
    if (url.pathname === '/') return Response.redirect('https://shell.lsh.dev/s/LogiShell/shell-slots', 302);
    return env.ASSETS.fetch(req);
  },
};
