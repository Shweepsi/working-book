// The shifts the header's menu lists (src/lib/shiftMenu.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calendarMonths, dwell, isAfter, menuDays, wheelGate } from '../src/lib/shiftMenu.ts';

test('newest first, up to the running shift', () => {
  assert.deepEqual(menuDays('2026-12-14', { date: '2026-12-14', shiftKey: 'A' }, 2), [
    { date: '2026-12-14', keys: ['A', 'M'] },
    { date: '2026-12-13', keys: ['N', 'A', 'M'] },
  ]);
});

test('later means a later day, or a later shift of the same day', () => {
  const running = { date: '2026-12-14', shiftKey: 'A' as const };
  assert.equal(isAfter({ date: '2026-12-14', shiftKey: 'N' }, running), true);
  assert.equal(isAfter({ date: '2026-12-15', shiftKey: 'M' }, running), true);
  assert.equal(isAfter(running, running), false);
  assert.equal(isAfter({ date: '2026-12-13', shiftKey: 'N' }, running), false);
});

test('crosses a month and a year', () => {
  const days = menuDays('2027-01-01', { date: '2027-01-01', shiftKey: 'M' }, 2);
  assert.deepEqual(days.map((d) => d.date), ['2027-01-01', '2026-12-31']);
});

test('a trackpad flick is one step, however long its momentum lasts', () => {
  const gate = wheelGate();
  // 1.5 s of events 16 ms apart, starting small then growing and dying away.
  const flick = [1, 3, 12, 40, ...Array.from({ length: 90 }, (_, i) => Math.max(1, 40 - i))];
  assert.equal(flick.filter((delta, i) => gate(1000 + i * 16, delta)).length, 1);
});

test('wheel notches apart from each other are a step each', () => {
  const gate = wheelGate();
  assert.deepEqual([gate(1000, 100), gate(1400, 100), gate(1800, -100)], [true, true, true]);
});

test('the calendar has Monday-first months and stops with the running week', () => {
  const [november, december] = calendarMonths('2026-11', '2026-12-15');
  // 1 November 2026 is a Sunday, 1 December a Tuesday.
  assert.deepEqual([november!.month, november!.lead, november!.days.length], ['2026-11', 6, 30]);
  assert.deepEqual([december!.month, december!.lead, december!.days.at(-1)], ['2026-12', 1, '2026-12-20']);
});

test('the calendar crosses a year', () => {
  const months = calendarMonths('2025-12', '2026-01-01');
  assert.deepEqual(months.map((m) => [m.month, m.days.at(-1)]), [['2025-12', '2025-12-31'], ['2026-01', '2026-01-04']]);
});

test('a row is followed once it has stayed in view, not when a scroll passes over it', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const said: boolean[] = [];
  const see = dwell((on) => said.push(on), 250);
  see(true);
  t.mock.timers.tick(100);
  see(false);
  t.mock.timers.tick(1_000);
  assert.deepEqual(said, [false], 'passed over');
  see(true);
  t.mock.timers.tick(250);
  assert.deepEqual(said, [false, true], 'stayed');
  see(false);
  assert.deepEqual(said, [false, true, false], 'left: at once');
});
