// Run: TZ=Europe/Lisbon node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanConfig, cleanBooking, openSlots, bookingAsBusy, todayIn } from '../worker/rules.js';

const S = globalThis.Slots;
const config = (over = {}) => cleanConfig({ tz: 'Europe/Berlin', name: 'Олег', title: 'Знакомство', settings: { notice: 0 }, busy: [], ...over }).config;
const NOW = new Date('2026-12-15T07:00:00Z'); // Tue, 08:00 in Berlin

test('config: an unknown zone is refused, odd values fall back, busy loses its titles', () => {
  assert.match(cleanConfig({ tz: 'Mars/Base' }).error, /пояс/);
  const c = cleanConfig({ tz: 'Europe/Berlin', settings: { duration: 999, days: { 1: { on: true, from: '25:00', to: '12:00' } } }, busy: [{ date: '2026-12-15', from: '11:00', to: '12:00', title: 'Секрет' }, { date: 'x' }] }).config;
  assert.equal(c.settings.duration, 30);
  assert.deepEqual(c.settings.days[1], { on: true, from: '10:00', to: '12:00' });
  assert.deepEqual(c.busy, [{ date: '2026-12-15', from: '11:00', to: '12:00', weekly: false }]);
});

test('slots are instants of the owner zone: 10:00 in Berlin is 09:00 UTC', () => {
  const slots = openSlots(config(), [], NOW);
  assert.equal(slots[0], '2026-12-15T09:00:00.000Z');
  assert.ok(!slots.some((s) => s.startsWith('2026-12-19'))); // Saturday
});

test('a booking takes its slot away, a cancelled one gives it back', () => {
  const c = config();
  const b = { start: '2026-12-15T09:00:00.000Z', end: '2026-12-15T09:30:00.000Z' };
  assert.ok(!openSlots(c, [b], NOW).includes(b.start));
  assert.ok(openSlots(c, [{ ...b, cancelled: 'x' }], NOW).includes(b.start));
  assert.deepEqual(bookingAsBusy(b, 'Europe/Berlin'), { date: '2026-12-15', from: '10:00', to: '10:30' });
});

test('booking: name and email needed, company and note not; a taken slot is refused', () => {
  const c = config();
  const start = '2026-12-15T09:00:00.000Z';
  assert.match(cleanBooking({ start, email: 'a@b.co' }, c, [], NOW).error, /имя/);
  assert.match(cleanBooking({ start, name: 'Анна', email: 'nope' }, c, [], NOW).error, /email/);
  const ok = cleanBooking({ start, name: 'Анна', email: 'a@b.co', tz: 'Asia/Tokyo' }, c, [], NOW).booking;
  assert.equal(ok.end, '2026-12-15T09:30:00.000Z');
  assert.equal(ok.company, '');
  assert.equal(ok.guestTz, 'Asia/Tokyo');
  const again = cleanBooking({ start, name: 'Борис', email: 'b@b.co' }, c, [ok], NOW);
  assert.equal(again.taken, true);
  assert.ok(cleanBooking({ start: '2026-12-15T09:07:00.000Z', name: 'А', email: 'a@b.co' }, c, [], NOW).taken);
});

test('today is the owner day, not the server day', () => {
  assert.equal(todayIn('Pacific/Auckland', new Date('2026-12-15T13:00:00Z')), '2026-12-16');
});

test('review fixes: arrays are not times, old busy time makes room for new, too many bookings an hour are refused', () => {
  assert.deepEqual(cleanConfig({ tz: 'Europe/Berlin', busy: [{ date: ['2026-12-15'], from: '10:00', to: '11:00', weekly: true }] }, NOW).config.busy, []);
  const old = Array.from({ length: 310 }, () => ({ date: '2026-01-05', from: '10:00', to: '11:00' }));
  const kept = cleanConfig({ tz: 'Europe/Berlin', busy: [...old, { date: '2026-12-20', from: '10:00', to: '11:00' }] }, NOW).config.busy;
  assert.deepEqual(kept, [{ date: '2026-12-20', from: '10:00', to: '11:00', weekly: false }]);
  const c = config();
  const many = Array.from({ length: 30 }, (_, i) => ({ start: `2026-12-2${i % 3}T09:00:00.000Z`, end: '2026-12-29T09:30:00.000Z', created: NOW.toISOString() }));
  assert.equal(cleanBooking({ start: '2026-12-15T09:00:00.000Z', name: 'А', email: 'a@b.co' }, c, many, NOW).busy, true);
  assert.match(cleanBooking({ start: '2026-12-15T09:00:00.000Z', name: 'А', email: 'x@y.z?subject=hi' }, c, [], NOW).error, /email/);
});

test('second read: an apostrophe in an email is fine, cancelled bookings do not lock the calendar', () => {
  const c = config();
  assert.ok(cleanBooking({ start: '2026-12-15T09:00:00.000Z', name: 'О', email: "o'brien@x.com" }, c, [], NOW).booking);
  const loop = Array.from({ length: 40 }, () => ({ start: '2026-12-16T09:00:00.000Z', end: '2026-12-16T09:30:00.000Z', created: NOW.toISOString(), cancelled: NOW.toISOString() }));
  assert.ok(cleanBooking({ start: '2026-12-15T09:00:00.000Z', name: 'А', email: 'a@b.co' }, c, loop, NOW).booking);
});
