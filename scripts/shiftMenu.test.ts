// The shifts the header's menu lists (src/lib/shiftMenu.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isAfter, menuDays, wheelGate } from '../src/lib/shiftMenu.ts';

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
