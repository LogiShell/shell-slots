// The pure core of Slots, shared by the shell tools and the public booking page (served by kit.lsh.dev, so it
// lives in public/). How free time is counted and how the text to send is written. No storage, no DOM.
(() => {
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
    // On the booking page (grid) starts sit on the kit's grid: whole multiples of the meeting length counted from
    // 1970 in UTC. The kit refuses any other start, so two bookings never overlap. In zones with a whole hour
    // offset that is simply 10:00, 10:30 and so on. By hand (pick) the finer step stays.
    const step = settings.grid ? len : len <= 15 ? 15 : 30;
    let first = from;
    if (settings.grid) {
      const at = instant(key, from, settings.tz).getTime() / 60000;
      first = from + ((len - (at % len)) % len);
    }
    const earliest = now.getTime() + settings.notice * 3600e3;
    const taken = busyOn(key, busy);
    const out = [];
    for (let t = first; t + len <= to; t += step) {
      const at = instant(key, t, settings.tz).getTime();
      if (at < earliest) continue;
      if (settings.grid && (at / 60000) % len !== 0) continue; // a day when the clock moves
      out.push(t);
    }
    return out.filter((t) => !taken.some(([a, b]) => t < b + settings.buffer && t + len > a - settings.buffer));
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

  // the booking page:
  // The owner's config as the page reads it from the kit, cleaned again: the kit only keeps JSON, the rules are here.
  const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
  const DATE = /^\d{4}-\d{2}-\d{2}$/;
  const MAX_BUSY = 300;
  const DAYS_AHEAD = 28;
  const str = (v) => typeof v === 'string';
  const text = (v, max) => (str(v) ? v.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim().slice(0, max) : '');
  const oneOf = (v, list, d) => (list.includes(Number(v)) ? Number(v) : d);

  /** Today's date key in a zone. */
  function todayIn(tz, now) {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now).map((x) => [x.type, x.value]));
    return `${p.year}-${p.month}-${p.day}`;
  }

  /** The owner's config as it is kept and read: { config } or { error } with a sentence. */
  function cleanConfig(body, now = new Date()) {
    if (!body || typeof body !== 'object') return { error: 'Пустой запрос.' };
    const tz = text(body.tz, 64);
    if (!validZone(tz)) return { error: 'Неизвестный часовой пояс.' };
    const given = body.settings || {};
    const settings = withDefaults(null);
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
    const yesterday = addDays(todayIn(tz, now), -1);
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
  function bookingAsBusy(b, tz) {
    const f = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    const at = (iso) => Object.fromEntries(f.formatToParts(new Date(iso)).map((p) => [p.type, p.value]));
    const a = at(b.start), z = at(b.end);
    const date = `${a.year}-${a.month}-${a.day}`;
    const to = `${z.year}-${z.month}-${z.day}` === date ? `${z.hour}:${z.minute}` : '23:59';
    return { date, from: `${a.hour}:${a.minute}`, to };
  }

  /** Free slots a guest may book, as ISO instants, for the next DAYS_AHEAD days of the owner. bookings: { start, end }. */
  function openSlots(config, bookings, now) {
    if (!config) return [];
    const settings = { ...config.settings, tz: config.tz, grid: true };
    const busy = [...config.busy, ...bookings.filter((b) => !b.cancelled).map((b) => bookingAsBusy(b, config.tz))];
    const first = todayIn(config.tz, now);
    const out = [];
    for (let i = 0; i < DAYS_AHEAD; i++) {
      const key = addDays(first, i);
      for (const min of freeStarts(key, settings, busy, now)) out.push(instant(key, min, config.tz).toISOString());
    }
    return out;
  }

  globalThis.Slots = { zoneOffset, instant, meetingTitle, watcher, toMin, fromMin, dayKey, keyDate, addDays, slotDate, DEFAULTS, withDefaults, busyOn, freeStarts, validZone, ownZone, message, todayIn, cleanConfig, bookingAsBusy, openSlots, DAYS_AHEAD };
})();
