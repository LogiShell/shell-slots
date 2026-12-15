// The pure part of the server: what a calendar accepts, which slots it offers, what a booking must carry.
// No storage and no network here, so every rule is tested on plain values (test/worker.test.mjs).
import '../common.js';

const S = globalThis.Slots;
export const DAYS_AHEAD = 28;
export const MAX_BUSY = 300;
export const MAX_BOOKINGS = 500;   // rows kept per calendar, cancelled ones included
export const MAX_PER_HOUR = 30;    // new bookings per calendar per hour
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const EMAIL = /^[^\s@?&#<>"]+@[^\s@?&#<>"/]+\.[^\s@?&#<>"/]+$/;
const str = (v) => typeof v === 'string';

const text = (v, max) => (typeof v === 'string' ? v.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim().slice(0, max) : '');
const oneOf = (v, list, d) => (list.includes(Number(v)) ? Number(v) : d);

/** The owner's config as the server keeps it, or a sentence saying what is wrong. */
export function cleanConfig(body, now = new Date()) {
  if (!body || typeof body !== 'object') return { error: 'Пустой запрос.' };
  const tz = text(body.tz, 64);
  if (!S.validZone(tz)) return { error: 'Неизвестный часовой пояс.' };
  const given = body.settings || {};
  const settings = S.withDefaults(null);
  for (let i = 0; i < 7; i++) {
    const d = given.days && given.days[i];
    if (!d) continue;
    settings.days[i] = {
      on: !!d.on,
      from: str(d.from) && TIME.test(d.from) ? d.from : settings.days[i].from,
      to: str(d.to) && TIME.test(d.to) ? d.to : settings.days[i].to,
    };
  }
  settings.duration = oneOf(given.duration, [15, 30, 45, 60], 30);
  settings.buffer = oneOf(given.buffer, [0, 5, 10, 15, 30], 0);
  settings.notice = oneOf(given.notice, [0, 1, 2, 4, 24], 2);
  // What is over is dropped and the newest is kept, so a long history never pushes new busy time out.
  const yesterday = S.addDays(todayIn(tz, now), -1);
  const busy = (Array.isArray(body.busy) ? body.busy : [])
    .filter((b) => b && str(b.date) && str(b.from) && str(b.to) && DATE.test(b.date) && TIME.test(b.from) && TIME.test(b.to))
    .filter((b) => b.weekly || b.date >= yesterday)
    .slice(-MAX_BUSY)
    .map((b) => ({ date: b.date, from: b.from, to: b.to, weekly: !!b.weekly })); // titles stay with the owner
  return {
    config: {
      name: text(body.name, 80),
      title: text(body.title, 120),
      tz,
      settings: { days: settings.days, duration: settings.duration, buffer: settings.buffer, notice: settings.notice },
      busy,
    },
  };
}

/** A booking as a busy stretch of the owner's day: date key, from and to, in the owner's zone. */
export function bookingAsBusy(b, tz) {
  const f = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const at = (iso) => Object.fromEntries(f.formatToParts(new Date(iso)).map((p) => [p.type, p.value]));
  const a = at(b.start), z = at(b.end);
  const date = `${a.year}-${a.month}-${a.day}`;
  const to = `${z.year}-${z.month}-${z.day}` === date ? `${z.hour}:${z.minute}` : '23:59';
  return { date, from: `${a.hour}:${a.minute}`, to };
}

/** Today's date key in a zone. */
export function todayIn(tz, now) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}

/** Free slots the guest may book, as ISO instants, for the next DAYS_AHEAD days of the owner. */
export function openSlots(config, bookings, now) {
  if (!config) return [];
  const settings = { ...config.settings, tz: config.tz };
  const busy = [...config.busy, ...bookings.filter((b) => !b.cancelled).map((b) => bookingAsBusy(b, config.tz))];
  const first = todayIn(config.tz, now);
  const out = [];
  for (let i = 0; i < DAYS_AHEAD; i++) {
    const key = S.addDays(first, i);
    for (const min of S.freeStarts(key, settings, busy, now)) out.push(S.instant(key, min, config.tz).toISOString());
  }
  return out;
}

/** What a guest sends to book, checked: name and email are needed, company and note are not. */
export function cleanBooking(body, config, bookings, now) {
  if (!config) return { error: 'Эта ссылка ещё не готова.' };
  if (!body || typeof body !== 'object') return { error: 'Пустой запрос.' };
  const name = text(body.name, 80), email = text(body.email, 120);
  if (!name) return { error: 'Напишите имя.' };
  if (!EMAIL.test(email)) return { error: 'Проверьте email.' };
  // Cancelled rows do not count: booking and cancelling in a loop must not lock the calendar for real guests.
  const live = bookings.filter((b) => !b.cancelled);
  if (live.length >= MAX_BOOKINGS || live.filter((b) => now - new Date(b.created) < 3600e3).length >= MAX_PER_HOUR) {
    return { error: 'Сейчас записаться нельзя. Попробуйте через час.', busy: true };
  }
  const start = text(body.start, 40);
  if (!start) return { error: 'Выберите время.' };
  if (!openSlots(config, bookings, now).includes(start)) return { error: 'Это время уже занято. Выберите другое.', taken: true };
  const end = new Date(new Date(start).getTime() + config.settings.duration * 60000).toISOString();
  return {
    booking: {
      start, end, name, email,
      company: text(body.company, 120),
      note: text(body.note, 1000),
      guestTz: S.validZone(text(body.tz, 64)) ? text(body.tz, 64) : config.tz,
      created: now.toISOString(),
    },
  };
}
