// The public booking page: pick a day and a time in your own zone, say who you are, get it in your calendar.
// Served by kit.lsh.dev at /a/slots/<instance>/. The kit keeps the owner's config and the bookings; free times are
// counted here, in the guest's browser, with the same core the owner's shell uses (core.js).
(() => {
  const id = (location.pathname.match(/\/a\/[a-z0-9-]+\/([a-km-np-z2-9]{10})(\/|$)/) || [])[1];
  const C = globalThis.Slots;
  const ru = /^ru|^uk|^be|^kk/i.test(navigator.language || '');
  const L = ru ? 'ru' : 'en';
  const T = {
    ru: {
      loading: 'Загружаю свободное время…', made: 'Сделано в LogiShell', meetWith: (n) => `Встреча с ${n}`, meet: 'Встреча',
      min: (n) => `${n} мин`, chooseDay: 'Выберите день', chooseTime: 'Выберите время', noDay: 'Слева выберите день, здесь появится время.',
      none: 'Свободного времени пока нет. Загляните позже или напишите напрямую.', yourZone: 'Время показано для пояса', zoneHint: 'Сменить пояс',
      back: 'Назад', name: 'Имя', email: 'Email', company: 'Компания', note: 'Что хотите обсудить', optional: 'необязательно',
      book: 'Забронировать', booking: 'Бронирую…', doneTitle: 'Готово, встреча назначена', doneSub: 'Добавьте её в свой календарь, чтобы не потерять.',
      ics: 'Скачать .ics', google: 'Google Calendar', cancel: 'Отменить встречу', cancelled: 'Встреча отменена.', again: 'Выбрать другое время',
      sure: 'Точно отменить?', notFound: 'Такой ссылки нет. Проверьте адрес или попросите новую.', notReady: 'Эта ссылка ещё не готова. Попросите прислать её позже.',
      offline: 'Не получилось связаться. Проверьте интернет и нажмите «Ещё раз».', offlineBook: 'Не получилось связаться. Проверьте интернет и нажмите «Забронировать» ещё раз.', busy: 'Сейчас записаться нельзя. Попробуйте через час.', retry: 'Ещё раз', prev: 'Предыдущий месяц', next: 'Следующий месяц',
    },
    en: {
      loading: 'Loading free times…', made: 'Made with LogiShell', meetWith: (n) => `Meeting with ${n}`, meet: 'Meeting',
      min: (n) => `${n} min`, chooseDay: 'Pick a day', chooseTime: 'Pick a time', noDay: 'Pick a day on the left and the times show up here.',
      none: 'No free times right now. Check back later or write directly.', yourZone: 'Times shown for', zoneHint: 'Change time zone',
      back: 'Back', name: 'Name', email: 'Email', company: 'Company', note: 'What would you like to discuss', optional: 'optional',
      book: 'Book it', booking: 'Booking…', doneTitle: 'Done, the meeting is booked', doneSub: 'Add it to your calendar so it does not get lost.',
      ics: 'Download .ics', google: 'Google Calendar', cancel: 'Cancel the meeting', cancelled: 'The meeting is cancelled.', again: 'Pick another time',
      sure: 'Cancel it for sure?', notFound: 'This link does not exist. Check the address or ask for a new one.', notReady: 'This link is not ready yet. Ask to get it a bit later.',
      offline: 'Could not connect. Check the internet and press "Try again".', offlineBook: 'Could not connect. Check the internet and press "Book it" again.', busy: 'Booking is paused right now. Please try again in an hour.', retry: 'Try again', prev: 'Previous month', next: 'Next month',
    },
  }[L];
  // Server messages are Russian; an English guest gets a plain English sentence instead.
  const TAKEN = ru ? 'Это время уже занято. Выберите другое.' : 'This time was just taken. Please pick another one.';
  const serverText = (e) => (ru ? e : ({ 'Напишите имя.': 'Please write your name.', 'Проверьте email.': 'Please check the email.' })[e] || 'Something went wrong. Please try again.');
  document.documentElement.lang = L;
  document.querySelectorAll('[data-t]').forEach((n) => { n.textContent = T[n.dataset.t]; });

  const pad = (n) => String(n).padStart(2, '0');
  const el = (tag, props = {}, ...kids) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (k === 'class') n.className = v; else if (k === 'text') n.textContent = v; else if (k.startsWith('on')) n[k] = v; else n.setAttribute(k, v === true ? '' : v);
    }
    for (const c of kids.flat()) if (c != null && c !== false) n.append(c);
    return n;
  };
  const app = document.getElementById('app');
  const show = (...nodes) => app.replaceChildren(el('p', { class: 'eyebrow', text: 'LogiShell · Slots' }), ...nodes);
  const say = (text) => { const n = document.getElementById('say'); if (n) n.textContent = text; };
  const validZone = (tz) => { try { new Intl.DateTimeFormat('en', { timeZone: tz }); return !!tz; } catch { return false; } };
  const KEEP = `slots.booked.${id}`;
  const keep = { get: () => { try { return JSON.parse(localStorage.getItem(KEEP)); } catch { return null; } }, set: (v) => { try { v ? localStorage.setItem(KEEP, JSON.stringify(v)) : localStorage.removeItem(KEEP); } catch {} } };

  let zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  try { const z = localStorage.getItem('slots.guestZone'); if (validZone(z)) zone = z; } catch {}
  let data = null, day = null, month = null, time = null;
  const locale = ru ? 'ru' : 'en-GB';
  const fmt = (opts) => new Intl.DateTimeFormat(locale, { timeZone: zone, ...opts });
  const dayOf = (iso) => new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
  const timeOf = (iso) => new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso));
  const keyText = (key, opts) => new Intl.DateTimeFormat(locale, { timeZone: 'UTC', ...opts }).format(new Date(`${key}T12:00:00Z`));
  const longWhen = (iso) => `${fmt({ weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(iso))}, ${timeOf(iso)}`;

  async function api(path, opts = {}) {
    const r = await fetch(`/api/i/${id}${path}`, { ...opts, headers: { 'content-type': 'application/json', ...(opts.headers || {}) } });
    const body = await r.json().catch(() => ({}));
    return { ok: r.ok, status: r.status, body };
  }

  function problem(text, retry) {
    show(el('section', { class: 'surface sheet' }, el('p', { class: 'muted', text }), retry && el('div', { class: 'actions' }, el('button', { class: 'ghost', type: 'button', text: T.retry, onclick: retry }))));
  }

  /** The owner's config and the taken times from the kit, and the free slots counted from them:
   *  { ok, data } or { status } when something is missing. */
  async function fetchData() {
    const [c, b] = await Promise.all([api('/c/config'), api('/c/bookings')]);
    if (c.status === 404) return { status: 404 };
    if (!c.ok || !b.ok) return { status: 500 };
    const cfg = c.body.data && C.cleanConfig(c.body.data).config;
    if (!cfg) return { status: 'not-ready' };
    const duration = cfg.settings.duration;
    const taken = (b.body.records || []).filter((x) => x && typeof x.start === 'string')
      .map((x) => ({ start: x.start, end: typeof x.end === 'string' ? x.end : new Date(new Date(x.start).getTime() + duration * 60000).toISOString() }));
    return { ok: true, data: { name: cfg.name, title: cfg.title, tz: cfg.tz, duration, slots: C.openSlots(cfg, taken, new Date()) } };
  }

  async function load() {
    if (!id) return problem(T.notFound);
    let r;
    try { r = await fetchData(); } catch { return problem(T.offline, load); }
    if (r.status === 404) return problem(T.notFound);
    if (r.status === 'not-ready') return problem(T.notReady);
    if (!r.ok) return problem(T.offline, load);
    data = r.data;
    document.title = data.name ? T.meetWith(data.name) : T.meet;
    const done = keep.get();
    if (done && done.booking && done.booking.id && new Date(done.booking.end) > new Date()) {
      try {
        const r = await api(`/c/bookings/${done.booking.id}`, { headers: { 'x-cancel-token': done.cancel } });
        if (r.ok && r.body.record.status !== 'cancelled') return renderDone(done);
        if (r.ok && r.body.record.status === 'cancelled') { keep.set(null); return renderDone(done, true); }
      } catch { return renderDone(done); }
    }
    keep.set(null);
    renderPick();
  }

  function header() {
    return el('div', { class: 'head' },
      el('div', { class: 'who' },
        el('h1', { text: data.name ? T.meetWith(data.name) : T.meet }),
        data.title ? el('p', { class: 'sub', text: data.title }) : null,
        el('div', { class: 'chips' }, el('span', { class: 'chip', text: `◷ ${T.min(data.duration)}` }), el('span', { class: 'chip', text: `◎ ${zone.replace(/_/g, ' ')}` }))));
  }

  function zonePicker() {
    const input = el('input', { class: 'field', list: 'zones', value: zone, 'aria-label': T.zoneHint, spellcheck: 'false', autocomplete: 'off' });
    input.onchange = () => {
      const z = input.value.trim();
      if (!validZone(z)) { input.value = zone; return; }
      zone = z;
      try { localStorage.setItem('slots.guestZone', z); } catch {}
      day = null; time = null; month = null;
      renderPick();
    };
    const list = el('datalist', { id: 'zones' });
    try { list.append(...Intl.supportedValuesOf('timeZone').map((z) => el('option', { value: z }))); } catch {}
    return el('div', { class: 'zone' }, el('span', { text: T.yourZone }), input, list);
  }

  function renderPick() {
    const byDay = new Map();
    for (const s of data.slots) { const k = dayOf(s); (byDay.get(k) || byDay.set(k, []).get(k)).push(s); }
    const days = [...byDay.keys()].sort();
    if (!days.length) return show(el('section', { class: 'surface sheet' }, header(), el('p', { class: 'muted', text: T.none }), zonePicker()));
    if (!day || !byDay.has(day)) day = days[0];
    if (!month) month = day.slice(0, 7);
    const months = [...new Set(days.map((d) => d.slice(0, 7)))];

    // month grid, weeks from Monday
    const [y, m] = month.split('-').map(Number);
    const first = new Date(Date.UTC(y, m - 1, 1));
    const lead = (first.getUTCDay() + 6) % 7;
    const count = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const today = dayOf(new Date().toISOString());
    const cells = [];
    for (let i = 0; i < lead; i++) cells.push(el('span', { 'aria-hidden': 'true' }));
    for (let d = 1; d <= count; d++) {
      const key = `${month}-${pad(d)}`;
      const label = keyText(key, { weekday: 'long', day: 'numeric', month: 'long' }) + (key === today ? (ru ? ', сегодня' : ', today') : '');
      cells.push(byDay.has(key)
        ? el('button', { type: 'button', class: key === today ? 'today' : null, 'aria-pressed': String(key === day), 'aria-label': label, text: String(d), onclick: () => { day = key; time = null; renderPick(); const b = app.querySelector('.cal button[aria-pressed="true"]'); if (b) b.focus(); } })
        : el('span', { text: String(d), 'aria-hidden': 'true' }));
    }
    const wdNames = Array.from({ length: 7 }, (_, i) => new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' }).format(new Date(Date.UTC(2026, 0, 5 + i))));
    const mi = months.indexOf(month);
    const monthName = new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, 15)));
    const left = el('div', {},
      el('h2', { text: T.chooseDay }),
      el('div', { class: 'month-head' },
        el('button', { class: 'ghost', type: 'button', text: '←', 'aria-label': T.prev, disabled: mi <= 0, onclick: () => { month = months[mi - 1]; day = days.find((d) => d.startsWith(month)); renderPick(); } }),
        el('b', { text: monthName }),
        el('button', { class: 'ghost', type: 'button', text: '→', 'aria-label': T.next, disabled: mi < 0 || mi >= months.length - 1, onclick: () => { month = months[mi + 1]; day = days.find((d) => d.startsWith(month)); renderPick(); } })),
      el('div', { class: 'wd', 'aria-hidden': 'true' }, wdNames.map((n) => el('span', { text: n }))),
      el('div', { class: 'cal' }, cells));

    const right = el('div', {},
      el('h2', { text: keyText(day, { weekday: 'long', day: 'numeric', month: 'long' }) }),
      el('div', { class: 'times', role: 'group', 'aria-label': T.chooseTime }, (byDay.get(day) || []).map((s) =>
        el('button', { class: 'time', type: 'button', 'aria-pressed': String(s === time), text: timeOf(s), onclick: () => { time = s; renderForm(); } }))));

    show(el('section', { class: 'surface sheet' }, header(), el('div', { class: 'grid' }, left, right), zonePicker()));
  }

  const draft = { name: '', email: '', company: '', note: '' };
  function renderForm(error) {
    const field = (key, label, opts = {}) => {
      const input = el(opts.area ? 'textarea' : 'input', { class: 'field', id: `f-${key}`, type: opts.type, autocomplete: opts.ac || 'off', required: !!opts.required, maxlength: opts.max || 120 });
      input.value = draft[key];
      input.oninput = () => { draft[key] = input.value; const n = app.querySelector('.form .note'); if (n) n.remove(); };
      return [el('label', { class: 'l', for: `f-${key}` }, label, opts.required ? null : el('i', { text: ` · ${T.optional}` })), input];
    };
    const submit = el('button', { class: 'primary', text: T.book });
    const form = el('form', { class: 'form', novalidate: true },
      el('div', { class: 'picked' }, el('span', { text: '◷' }), el('b', { text: longWhen(time) }), el('span', { class: 'faint', text: `${T.min(data.duration)} · ${zone.replace(/_/g, ' ')}` })),
      el('div', { class: 'two' }, el('div', {}, field('name', T.name, { required: true, ac: 'name', max: 80 })), el('div', {}, field('email', T.email, { required: true, type: 'email', ac: 'email' }))),
      field('company', T.company, { ac: 'organization' }),
      field('note', T.note, { area: true, max: 1000 }),
      error ? el('p', { class: 'note', role: 'alert', text: error }) : null,
      el('div', { class: 'actions' }, submit, el('button', { class: 'ghost', type: 'button', text: `← ${T.back}`, onclick: () => { renderPick(); } })));
    form.onsubmit = async (ev) => {
      ev.preventDefault();
      if (!draft.name.trim()) return renderForm(serverText('Напишите имя.'));
      if (!/^[^\s@?&#<>"]+@[^\s@?&#<>"/]+\.[^\s@?&#<>"/]+$/.test(draft.email.trim())) return renderForm(serverText('Проверьте email.'));
      submit.disabled = true; submit.textContent = T.booking;
      let r;
      const end = new Date(new Date(time).getTime() + data.duration * 60000).toISOString();
      const sent = { start: time, end, name: draft.name.trim(), email: draft.email.trim(), company: draft.company.trim(), note: draft.note.trim() };
      try { r = await api('/c/bookings', { method: 'POST', body: JSON.stringify({ data: sent, lang: L, tz: zone }) }); } catch { return renderForm(T.offlineBook); }
      if (r.status === 409 || (r.body && r.body.taken)) {
        try { const fresh = await fetchData(); if (fresh.ok) data = fresh.data; } catch {}
        time = null;
        renderPick();
        const note = el('p', { class: 'note', role: 'alert', text: TAKEN });
        app.querySelector('.sheet').prepend(note);
        return;
      }
      if (r.status === 429) return renderForm(T.busy);
      if (!r.ok) return renderForm(r.body && r.body.error ? serverText(r.body.error) : T.offlineBook);
      const rec = r.body.record;
      const done = { booking: { id: rec.id, start: rec.data.start, end: rec.data.end || end, note: rec.data.note || '' }, cancel: r.body.cancel, name: data.name, title: data.title };
      keep.set(done);
      renderDone(done);
    };
    show(el('section', { class: 'surface sheet' }, header(), form));
    const first = app.querySelector('#f-name');
    if (first && !error) first.focus();
  }

  const stamp = (iso) => iso.replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  function icsFile(b, who, title) {
    const esc = (s) => String(s || '').replace(/\r/g, '').replace(/\\/g, '\\\\').replace(/[;,]/g, (c) => '\\' + c).replace(/\n/g, '\\n').slice(0, 600);
    const summary = who ? (ru ? `Встреча с ${who}` : `Meeting with ${who}`) : T.meet;
    return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//LogiShell//Slots//EN', 'BEGIN:VEVENT', `UID:${b.id}@kit.lsh.dev`, `DTSTAMP:${stamp(new Date().toISOString())}`,
      `DTSTART:${stamp(b.start)}`, `DTEND:${stamp(b.end)}`, `SUMMARY:${esc(summary)}`, `DESCRIPTION:${esc([title, b.note].filter(Boolean).join('\n'))}`, 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
  }

  function renderDone(done, cancelledNow) {
    const b = done.booking;
    const summary = done.name ? (ru ? `Встреча с ${done.name}` : `Meeting with ${done.name}`) : T.meet;
    const ics = URL.createObjectURL(new Blob([icsFile(b, done.name, done.title)], { type: 'text/calendar' }));
    const google = `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(summary)}&dates=${stamp(b.start)}/${stamp(b.end)}&details=${encodeURIComponent([done.title, b.note].filter(Boolean).join('\n'))}`;
    if (cancelledNow) {
      return show(el('section', { class: 'surface sheet' }, el('div', { class: 'done' },
        el('p', { class: 'when', text: T.cancelled }),
        el('div', { class: 'actions' }, el('button', { class: 'primary', type: 'button', text: T.again, onclick: () => { time = null; load(); } })))));
    }
    const cancel = el('button', { class: 'ghost', type: 'button', text: T.cancel });
    cancel.onclick = async () => {
      if (cancel.dataset.armed !== '1') { cancel.dataset.armed = '1'; cancel.textContent = T.sure; return; }
      cancel.disabled = true;
      try {
        const r = await api(`/c/bookings/${b.id}`, { method: 'DELETE', headers: { 'x-cancel-token': done.cancel } });
        if (!r.ok && r.status !== 404) throw new Error();
        keep.set(null);
        renderDone(done, true);
      } catch { cancel.disabled = false; cancel.textContent = T.retry; }
    };
    say(`${T.doneTitle}: ${longWhen(b.start)}`);
    show(el('section', { class: 'surface sheet' }, el('div', { class: 'done' },
      el('div', { class: 'tick', 'aria-hidden': 'true', text: '✓' }),
      el('h1', { text: T.doneTitle }),
      el('p', { class: 'when', text: longWhen(b.start) }),
      el('p', { class: 'faint', text: `${summary} · ${T.min(Math.round((new Date(b.end) - new Date(b.start)) / 60000))} · ${zone.replace(/_/g, ' ')}` }),
      el('p', { class: 'muted', text: T.doneSub }),
      el('div', { class: 'actions' },
        el('a', { class: 'ghost', href: ics, download: 'meeting.ics', text: T.ics }),
        el('a', { class: 'ghost', href: google, target: '_blank', rel: 'noopener', text: T.google }),
        cancel))));
  }

  load();
})();
