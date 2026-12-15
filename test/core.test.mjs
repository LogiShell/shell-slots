// Run: node --test. The tests set their own zone, so they pass on any machine.
process.env.TZ = 'Europe/Lisbon';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

vm.runInThisContext(readFileSync(new URL('../public/core.js', import.meta.url), 'utf8'));
const S = globalThis.Slots;
const cfg = (over = {}) => ({ ...S.withDefaults(null), notice: 0, ...over });
const longAgo = new Date(2026, 0, 1);
const TUE = '2026-12-15';

test('a working day offers every half hour that fits', () => {
  const free = S.freeStarts(TUE, cfg(), [], longAgo).map(S.fromMin);
  assert.equal(free[0], '10:00');
  assert.equal(free.at(-1), '17:30');
  assert.equal(free.length, 16);
});

test('an hour long meeting must end inside the working day', () => {
  const free = S.freeStarts(TUE, cfg({ duration: 60 }), [], longAgo).map(S.fromMin);
  assert.equal(free.at(-1), '17:00');
});

test('a day off offers nothing', () => {
  assert.deepEqual(S.freeStarts('2026-12-19', cfg(), [], longAgo), []);
});

test('busy time removes the slots it touches, and only those', () => {
  const busy = [{ date: TUE, from: '11:00', to: '12:00' }];
  const free = S.freeStarts(TUE, cfg(), busy, longAgo).map(S.fromMin);
  assert.ok(free.includes('10:30'));
  assert.ok(!free.includes('11:00'));
  assert.ok(!free.includes('11:30'));
  assert.ok(free.includes('12:00'));
});

test('the pause keeps room on both sides of a busy time', () => {
  const busy = [{ date: TUE, from: '11:00', to: '12:00' }];
  const free = S.freeStarts(TUE, cfg({ buffer: 15 }), busy, longAgo).map(S.fromMin);
  assert.ok(free.includes('10:00'));
  assert.ok(!free.includes('10:30'));
  assert.ok(!free.includes('12:00'));
  assert.ok(free.includes('12:30'));
});

test('a weekly busy time repeats on its weekday, from its date on', () => {
  const busy = [{ date: TUE, from: '10:00', to: '10:30', weekly: true }];
  assert.ok(!S.freeStarts('2026-12-22', cfg(), busy, longAgo).includes(600));
  assert.ok(S.freeStarts('2026-12-08', cfg(), busy, longAgo).includes(600));
  assert.ok(S.freeStarts('2026-12-16', cfg(), busy, longAgo).includes(600));
});

test('nothing is offered earlier than the notice allows', () => {
  const now = S.keyDate(TUE, S.toMin('12:10'));
  const free = S.freeStarts(TUE, cfg({ notice: 2 }), [], now).map(S.fromMin);
  assert.equal(free[0], '14:30');
});

test('the text is written in the reader zone and grouped by their days', () => {
  const text = S.message([`${TUE}T16:00`, `${TUE}T10:00`], { lang: 'en', tz: 'Europe/Berlin', duration: 30 });
  assert.equal(text, [
    'Here are the times that work for me (30 min each, Berlin time, GMT+1):',
    'Tue, 15 Dec: 11:00, 17:00',
    'Which one suits you?',
  ].join('\n'));
});

test('a slot can land on another day for the reader', () => {
  const text = S.message([`${TUE}T17:30`], { lang: 'en', tz: 'Asia/Tokyo', duration: 30 });
  assert.match(text, /Wed, 16 Dec: 02:30/);
});

test('an unknown zone falls back to the own one, Russian text has no dashes', () => {
  const text = S.message([`${TUE}T10:00`], { lang: 'ru', tz: 'Nowhere/City', duration: 45 });
  assert.match(text, /^Могу в это время \(по 45 минут, часовой пояс Lisbon, GMT\+0\):\nвт, 15 дек\.: 10:00\nКакое удобнее\?$/);
  assert.doesNotMatch(text, /[—–]|--/);
});

test('no slots, no text', () => {
  assert.equal(S.message([], { lang: 'en', tz: 'UTC', duration: 30 }), '');
});

test('a focus with nothing changed does not ask for a redraw, a change from another tool does', () => {
  let store = 'a';
  const w = S.watcher(() => store);
  assert.equal(w.changed(), false); // the tool frame got focus again, data is the same
  store = 'b';                      // another tool wrote
  assert.equal(w.changed(), true);
  assert.equal(w.changed(), false); // drawn once, not again
  store = 'c'; w.mark();            // the page wrote and drew it itself
  assert.equal(w.changed(), false);
});

test('a meeting is named by who it is with; every field may be empty', () => {
  assert.equal(S.meetingTitle({ name: 'Анна', company: 'Acme' }), 'Анна, Acme');
  assert.equal(S.meetingTitle({ name: '', company: 'Acme' }), 'Acme');
  assert.equal(S.meetingTitle({ name: '', company: '' }), 'Встреча');
});

test('a wall clock time in a zone becomes the right instant, across the clock change', () => {
  assert.equal(S.instant('2026-12-15', 600, 'Europe/Berlin').toISOString(), '2026-12-15T09:00:00.000Z');
  assert.equal(S.instant('2026-07-15', 600, 'Europe/Berlin').toISOString(), '2026-07-15T08:00:00.000Z');
  assert.equal(S.instant('2026-12-15', 600, 'America/New_York').toISOString(), '2026-12-15T15:00:00.000Z');
  assert.equal(S.instant('2026-03-29', 180, 'Europe/Berlin').toISOString(), '2026-03-29T01:00:00.000Z');
});

test('with a zone in the settings, the notice is counted against that zone', () => {
  const now = new Date('2026-12-15T09:10:00Z'); // 10:10 in Berlin
  const free = S.freeStarts(TUE, cfg({ notice: 1, tz: 'Europe/Berlin' }), [], now).map(S.fromMin);
  assert.equal(free[0], '11:30');
});
