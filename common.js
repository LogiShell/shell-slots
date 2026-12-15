// The shell side of Slots: what is kept, small DOM helpers, and the link on kit.lsh.dev.
// The pure core (free time, the text to send) is public/core.js, loaded before this file.
// Everything the person enters lives in localStorage under "slots.*": per shell, in their own browser.
(() => {
  const P = 'slots.';
  const core = globalThis.Slots;
  const { watcher, dayKey, keyDate, fromMin, withDefaults, ownZone } = core;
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

  // the booking link (kit.lsh.dev):
  // The link is an instance of the shared mini app kit. The shell keeps its owner key; the kit keeps a hash of it.
  // Hours and busy times go up as the single "config" record after every change (without titles), bookings come
  // down when the "Link" tool looks. The schema is the `service` block of this repository's logishell.json.
  const API = read('api', null) || 'https://kit.lsh.dev'; // slots.api: a local kit while testing
  // A link made on the old slots.lsh.dev server has no `kit` mark; it is kept aside as oldCalendar.
  const calendar = () => { const c = read('calendar', null); return c && c.kit ? c : null; };
  const oldCalendar = () => { const c = read('calendar', null); return c && !c.kit ? c : null; };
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

  async function createCalendar(ownerEmail) {
    const made = await call('/api/instances', { method: 'POST', body: JSON.stringify({ app: 'slots', ownerEmail: ownerEmail || undefined, tz: ownZone() }) });
    write('calendar', { id: made.id, key: made.key, link: made.link, kit: true });
    // Over its daily cap the kit keeps no address and says so: the tool shows that sentence.
    write('owner', { email: made.emailError ? '' : ownerEmail || '' });
    await push();
    return { ...calendar(), emailError: made.emailError || '' };
  }

  /** What the booking page reads: who, what, the zone, hours and busy times (no titles). */
  const config = () => {
    const p = profile();
    // What is over stays in the shell: one time entries before yesterday are not sent, at most the newest 300.
    const yesterday = core.addDays(dayKey(new Date()), -1);
    const busy = read('busy', []).filter((b) => b && (b.weekly || b.date >= yesterday)).slice(-300)
      .map(({ date, from, to, weekly }) => ({ date, from, to, weekly: !!weekly }));
    return { name: p.name, title: p.title, tz: ownZone(), settings: withDefaults(read('settings', null)), busy };
  };

  async function push() {
    const cal = calendar();
    if (!cal) return;
    try {
      const data = config();
      await call(`/api/i/${cal.id}/c/config`, { method: 'PUT', body: JSON.stringify({ data }) });
      const clean = core.cleanConfig(data).config;
      write('synced', { at: new Date().toISOString(), slots: core.openSlots(clean, bookings(), new Date()).length });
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

  /** A kit record as a booking of this shell. */
  function asBooking(r) {
    const d = r.data || {};
    return {
      id: r.id, start: d.start, end: new Date(new Date(d.start).getTime() + withDefaults(read('settings', null)).duration * 60000).toISOString(),
      name: d.name || '', email: d.email || '', company: d.company || '', note: d.note || '', created: r.created,
      ...(r.status === 'cancelled' ? { cancelled: r.updated || r.created, cancelledBy: r.cancelledBy || 'owner' } : {}),
      guestTz: r.tz || '',
    };
  }

  async function pull() {
    const cal = calendar();
    if (!cal) return [];
    const { records } = await call(`/api/i/${cal.id}/c/bookings`);
    const list = records.filter((r) => r.data && r.data.start).map(asBooking);
    write('bookings', list);
    return list;
  }

  /** Email state of the link: { email, state, verified }; state is ok, idle, unconfirmed, waiting (not sent yet) or off. */
  async function pullMail() {
    const cal = calendar();
    if (!cal) return null;
    const info = await call(`/api/i/${cal.id}`);
    const mail = { email: info.ownerEmail || '', state: info.mail.state, verified: !!info.mail.verified, confirmSent: info.mail.confirmSent !== false, pending: info.mail.pending, failed: info.mail.failed };
    write('mail', mail);
    return mail;
  }

  async function saveOwnerEmail(email) {
    const cal = calendar();
    if (!cal) return;
    await call(`/api/i/${cal.id}`, { method: 'PATCH', body: JSON.stringify({ ownerEmail: email || null, tz: ownZone() }) });
    return pullMail();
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
    calendar, oldCalendar, profile, saveProfile: (p) => { write('profile', p); pushSoon(); }, createCalendar, push, pull, call, bookings, allBusy,
    pullMail, saveOwnerEmail, mail: () => read('mail', null),
    settings: () => withDefaults(read('settings', null)),
    saveSettings: (s) => { write('settings', s); pushSoon(); },
    busy: () => read('busy', []),
    saveBusy: (list) => { write('busy', list); pushSoon(); },
    picked: () => read('picked', []),
    savePicked: (list) => write('picked', list),
  });
})();
