// Shared part of the Slots tools: what is kept, how free time is counted, how the text to send is written.
// Everything the person enters lives in localStorage under "slots.*": per shell, in their own browser.
(() => {
  const P = 'slots.';
  const pad = (n) => String(n).padStart(2, '0');

  // time:
  // A day is a key "YYYY-MM-DD" in the person's own zone; a time is minutes from midnight.
  const toMin = (s) => { const [h, m] = String(s).split(':').map(Number); return h * 60 + (m || 0); };
  const fromMin = (m) => pad(Math.floor(m / 60)) + ':' + pad(m % 60);
  const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const keyDate = (key, min = 0) => {
    const [y, m, d] = key.split('-').map(Number);
    return new Date(y, m - 1, d, Math.floor(min / 60), min % 60);
  };
  const addDays = (key, n) => { const d = keyDate(key); d.setDate(d.getDate() + n); return dayKey(d); };
  const slotDate = (slot) => { const [key, time] = slot.split('T'); return keyDate(key, toMin(time)); };

  // settings:
  const workday = (on) => ({ on, from: '10:00', to: '18:00' });
  const DEFAULTS = {
    days: { 0: workday(false), 1: workday(true), 2: workday(true), 3: workday(true), 4: workday(true), 5: workday(true), 6: workday(false) },
    duration: 30, // minutes of one meeting
    buffer: 0,    // minutes kept free around a busy time
    notice: 2,    // hours from now before the first slot offered
    lang: 'en',   // language of the text to send
  };
  function withDefaults(stored) {
    const s = { ...DEFAULTS, ...(stored || {}) };
    s.days = {};
    for (let i = 0; i < 7; i++) s.days[i] = { ...DEFAULTS.days[i], ...((stored && stored.days && stored.days[i]) || {}) };
    return s;
  }

  // free time:
  /** Busy stretches of one day as [from, to] in minutes. A weekly one repeats on its weekday from its date on. */
  function busyOn(key, busy) {
    const weekday = keyDate(key).getDay();
    return busy
      .filter((b) => b.date === key || (b.weekly && b.date <= key && keyDate(b.date).getDay() === weekday))
      .map((b) => [toMin(b.from), toMin(b.to)])
      .filter(([a, b]) => b > a);
  }

  /** Offset of a zone from UTC at an instant, in minutes (Lisbon in summer: 60). */
  function zoneOffset(tz, at) {
    const f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' });
    const p = Object.fromEntries(f.formatToParts(at).map((x) => [x.type, x.value]));
    return (Date.UTC(+p.year, p.month - 1, +p.day, +p.hour, +p.minute) - Math.floor(at / 60000) * 60000) / 60000;
  }

  /** The instant of a wall clock time: day key and minutes in zone tz, or in the runtime's own zone without one. */
  function instant(key, min, tz) {
    if (!tz) return keyDate(key, min);
    const [y, m, d] = key.split('-').map(Number);
    const guess = Date.UTC(y, m - 1, d, Math.floor(min / 60), min % 60);
    let at = guess - zoneOffset(tz, guess) * 60000;
    at = guess - zoneOffset(tz, at) * 60000; // once more, for days when the clock moves
    return new Date(at);
  }

  /** Start times (minutes) on that day when a meeting of settings.duration fits. With settings.tz the day and the
   *  hours are read in that zone (the server); without it in the runtime's own zone (the owner's browser). */
  function freeStarts(key, settings, busy, now) {
    const day = settings.days[keyDate(key).getDay()];
    if (!day || !day.on) return [];
    const from = toMin(day.from), to = toMin(day.to), len = settings.duration;
    const step = len <= 15 ? 15 : 30;
    const earliest = now.getTime() + settings.notice * 3600e3;
    const taken = busyOn(key, busy);
    const out = [];
    for (let t = from; t + len <= to; t += step) {
      if (instant(key, t, settings.tz).getTime() < earliest) continue;
      if (taken.some(([a, b]) => t < b + settings.buffer && t + len > a - settings.buffer)) continue;
      out.push(t);
    }
    return out;
  }

  // the text to send:
  const validZone = (tz) => { try { new Intl.DateTimeFormat('en', { timeZone: tz }); return !!tz; } catch { return false; } };
  const ownZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

  function zoneLabel(tz, at) {
    const city = tz.split('/').pop().replace(/_/g, ' ');
    let offset = '';
    try {
      offset = new Intl.DateTimeFormat('en', { timeZone: tz, timeZoneName: 'shortOffset' })
        .formatToParts(at).find((p) => p.type === 'timeZoneName').value;
    } catch {}
    return { city, offset };
  }

  // "Tue, 15 Dec" in every browser: built from parts, because the joined form differs between engines.
  function dayText(fmt, d) {
    const part = (type) => (fmt.formatToParts(d).find((p) => p.type === type) || {}).value || '';
    return `${part('weekday')}, ${part('day')} ${part('month')}`;
  }

  /** The message with the chosen slots, written in the zone of the person who will read it. */
  function message(picked, { lang, tz, duration }) {
    if (!picked.length) return '';
    const zone = validZone(tz) ? tz : ownZone();
    const locale = lang === 'ru' ? 'ru' : 'en-GB';
    const dates = picked.map(slotDate).sort((a, b) => a - b);
    const dayFmt = new Intl.DateTimeFormat(locale, { timeZone: zone, weekday: 'short', day: 'numeric', month: 'short' });
    const keyFmt = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' });
    const timeFmt = new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    const days = new Map();
    for (const d of dates) {
      const k = keyFmt.format(d);
      if (!days.has(k)) days.set(k, { label: dayText(dayFmt, d), times: [] });
      days.get(k).times.push(timeFmt.format(d));
    }
    const { city, offset } = zoneLabel(zone, dates[0]);
    const lines = [...days.values()].map((d) => `${d.label}: ${d.times.join(', ')}`);
    if (lang === 'ru') {
      return [`Могу в это время (по ${duration} минут, часовой пояс ${city}, ${offset}):`, ...lines, 'Какое удобнее?'].join('\n');
    }
    return [`Here are the times that work for me (${duration} min each, ${city} time, ${offset}):`, ...lines, 'Which one suits you?'].join('\n');
  }

  // redraw only on a real change:
  /** Remembers what the page last drew from. changed() is true only when the data differs from that: a focus or a
   *  return to the tab must not redraw, or the button under the person's pointer or keyboard focus is replaced. */
  function watcher(read) {
    let seen = read();
    return {
      changed() { const now = read(); if (now === seen) return false; seen = now; return true; },
      mark() { seen = read(); },
    };
  }

  /** How a meeting is called in the list: who it is with, and where they are from. All of it may be empty. */
  const meetingTitle = ({ name, company } = {}) => [name, company].filter(Boolean).join(', ') || 'Встреча';

  const core = { zoneOffset, instant, meetingTitle, watcher, toMin, fromMin, dayKey, keyDate, addDays, slotDate, DEFAULTS, withDefaults, busyOn, freeStarts, validZone, ownZone, message };
  globalThis.Slots = core;
  if (typeof document === 'undefined') return;

  // storage and small DOM helpers:
  const read = (k, d) => {
    try { const v = localStorage.getItem(P + k); return v == null ? d : JSON.parse(v); } catch { return d; }
  };
  // What the tools keep, plus today's date, as one string: equal strings mean nothing to redraw.
  const snapshot = () => {
    const parts = [dayKey(new Date())];
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith(P)) parts.push(k + '=' + localStorage.getItem(k));
      }
    } catch {}
    return parts.sort().join('\n');
  };
  const watch = watcher(snapshot);
  // The page draws its own writes itself, so they are not a change to react to.
  const write = (k, v) => { try { localStorage.setItem(P + k, JSON.stringify(v)); } catch {} watch.mark(); };
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

  function el(tag, props = {}, ...kids) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (v == null) continue;
      if (k === 'class') n.className = v;
      else if (k === 'text') n.textContent = v;
      else if (k.startsWith('on')) n[k] = v;
      else if (k in n && typeof v !== 'string') n[k] = v;
      else n.setAttribute(k, v);
    }
    for (const c of kids.flat()) if (c != null && c !== false) n.append(c);
    return n;
  }

  let toastTimer = 0;
  function toast(text) {
    let t = document.querySelector('.toast');
    if (!t) { t = el('div', { class: 'toast', role: 'status' }); document.body.append(t); }
    t.textContent = text;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, 2400);
  }

  async function copy(text) {
    // Inside a frame that forbids the clipboard the call only logs an error, so ask the policy first.
    const policy = document.permissionsPolicy || document.featurePolicy;
    const allowed = !policy || !policy.allowsFeature || policy.allowsFeature('clipboard-write');
    if (allowed && navigator.clipboard) {
      try { await navigator.clipboard.writeText(text); toast('Скопировано'); return; } catch {}
    }
    const ta = el('textarea', { style: 'position:fixed;opacity:0' });
    ta.value = text; document.body.append(ta); ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch {}
    ta.remove();
    toast(ok ? 'Скопировано' : 'Не получилось скопировать. Выдели текст и скопируй вручную.');
  }

  /** Redraw when another tool of this shell changed the data, checked on a storage event and when this tool comes
   *  back into view. Nothing changed: nothing is redrawn, so a click or a Tab into the page is never lost. */
  function onChange(fn) {
    const check = () => { if (watch.changed()) fn(); };
    addEventListener('storage', check);
    addEventListener('focus', check);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });
  }

  const open = async (tool) => {
    try { await window.logishell.tools.open(`slots.${tool}`); } catch { toast('Открой этот инструмент слева.'); }
  };

  const dayLabel = (key) => new Intl.DateTimeFormat('ru', { weekday: 'short', day: 'numeric', month: 'short' }).format(keyDate(key));

  // the booking link (slots.lsh.dev):
  // The shell keeps the owner key of its calendar; the server keeps a hash of it. Hours and busy times go up after
  // every change (without titles), bookings come down when the "Link" tool looks.
  const API = read('api', null) || 'https://slots.lsh.dev'; // slots.api: a local server while testing
  const calendar = () => read('calendar', null);
  const profile = () => ({ name: '', title: '', ...read('profile', {}) });

  async function call(path, opts = {}) {
    const cal = calendar();
    const r = await fetch(API + path, {
      keepalive: true,
      ...opts,
      headers: { 'content-type': 'application/json', ...(cal ? { authorization: 'Bearer ' + cal.key } : {}) },
    });
    const body = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(body.error || 'Сервер не ответил. Попробуй ещё раз.');
    return body;
  }

  async function createCalendar() {
    const made = await call('/api/calendars', { method: 'POST' });
    write('calendar', made);
    await push();
    return made;
  }

  async function push() {
    const cal = calendar();
    if (!cal) return;
    const p = profile();
    try {
      const r = await call(`/api/c/${cal.id}/config`, {
        method: 'PUT',
        body: JSON.stringify({ name: p.name, title: p.title, tz: ownZone(), settings: withDefaults(read('settings', null)), busy: read('busy', []) }),
      });
      write('synced', { at: new Date().toISOString(), slots: r.slots });
    } catch (e) {
      write('synced', { at: new Date().toISOString(), error: e.message || 'Не получилось обновить ссылку.' });
    }
  }
  let pushTimer = 0;
  const pushSoon = () => { if (!calendar()) return; clearTimeout(pushTimer); pushTimer = setTimeout(() => { pushTimer = 0; push(); }, 700); };
  // A tool closed right after a change still sends it.
  const flush = () => { if (pushTimer) { clearTimeout(pushTimer); pushTimer = 0; push(); } };
  addEventListener('pagehide', flush);
  document.addEventListener('visibilitychange', () => { if (document.hidden) flush(); });

  async function pull() {
    const cal = calendar();
    if (!cal) return [];
    const { bookings } = await call(`/api/c/${cal.id}/bookings`);
    write('bookings', bookings);
    return bookings;
  }

  /** A booking as a busy stretch of the owner's own day. */
  function bookingBusy(b) {
    const a = new Date(b.start), z = new Date(b.end);
    const date = dayKey(a);
    return { id: 'bk_' + b.id, date, from: fromMin(a.getHours() * 60 + a.getMinutes()), to: dayKey(z) === date ? fromMin(z.getHours() * 60 + z.getMinutes()) : '23:59', title: b.name, booked: true };
  }
  const bookings = () => read('bookings', []);
  const allBusy = () => [...read('busy', []), ...bookings().filter((b) => !b.cancelled).map(bookingBusy)];

  Object.assign(core, {
    read, write, uid, el, toast, copy, onChange, open, dayLabel,
    calendar, profile, saveProfile: (p) => { write('profile', p); pushSoon(); }, createCalendar, push, pull, call, bookings, allBusy,
    settings: () => withDefaults(read('settings', null)),
    saveSettings: (s) => { write('settings', s); pushSoon(); },
    busy: () => read('busy', []),
    saveBusy: (list) => { write('busy', list); pushSoon(); },
    picked: () => read('picked', []),
    savePicked: (list) => write('picked', list),
  });
})();
