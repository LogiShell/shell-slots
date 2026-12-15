// Run: node --test. The tests set their own zone, so they pass on any machine.
process.env.TZ = 'Europe/Lisbon';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

vm.runInThisContext(readFileSync(new URL('../public/core.js', import.meta.url), 'utf8'));
const S = globalThis.Slots;
const { cleanConfig, openSlots, bookingAsBusy, todayIn } = S;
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

test('today is the owner day, not the server day', () => {
  assert.equal(todayIn('Pacific/Auckland', new Date('2026-12-15T13:00:00Z')), '2026-12-16');
});

test('booking page: starts step by the meeting length, so booked starts never overlap', () => {
  const c = cleanConfig({ tz: 'Europe/Berlin', settings: { notice: 0, duration: 60 }, busy: [] }).config;
  const day = openSlots(c, [], NOW).filter((s) => s.startsWith('2026-12-15'));
  assert.deepEqual(day.slice(0, 3), ['2026-12-15T09:00:00.000Z', '2026-12-15T10:00:00.000Z', '2026-12-15T11:00:00.000Z']);
  const c45 = cleanConfig({ tz: 'Europe/Berlin', settings: { notice: 0, duration: 45 }, busy: [] }).config;
  const starts = openSlots(c45, [], NOW).filter((s) => s.startsWith('2026-12-15')).map((s) => new Date(s).getTime());
  for (let i = 1; i < starts.length; i++) assert.ok(starts[i] - starts[i - 1] >= 45 * 60000);
});

test('booking page: a taken start from the kit takes its slot away', () => {
  const c = cleanConfig({ tz: 'Europe/Berlin', settings: { notice: 0 }, busy: [] }).config;
  const taken = [{ start: '2026-12-15T09:00:00.000Z', end: '2026-12-15T09:30:00.000Z' }];
  assert.ok(!openSlots(c, taken, NOW).includes('2026-12-15T09:00:00.000Z'));
  assert.ok(openSlots(c, taken, NOW).includes('2026-12-15T09:30:00.000Z'));
});

test('booking page: every start sits on the kit grid (multiples of the length since 1970 UTC), in any zone', () => {
  for (const tz of ['Europe/Berlin', 'Asia/Kolkata', 'America/St_Johns', 'Pacific/Auckland']) {
    for (const duration of [15, 30, 45, 60]) {
      const c = cleanConfig({ tz, settings: { notice: 0, duration }, busy: [] }).config;
      const slots = openSlots(c, [], NOW);
      assert.ok(slots.length > 0, `${tz} ${duration}`);
      for (const s of slots) assert.equal((Date.parse(s) / 60000) % duration, 0, `${tz} ${duration} ${s}`);
    }
  }
});
