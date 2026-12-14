// The shifts the header's menu lists (src/lib/shiftMenu.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { menuDays } from '../src/lib/shiftMenu.ts';

test('newest first, up to the running shift', () => {
  assert.deepEqual(menuDays('2026-12-14', { date: '2026-12-14', shiftKey: 'A' }, 2), [
    { date: '2026-12-14', keys: ['A', 'M'] },
    { date: '2026-12-13', keys: ['N', 'A', 'M'] },
  ]);
});

test('a day after the running one is listed whole', () => {
  const [first] = menuDays('2026-12-16', { date: '2026-12-14', shiftKey: 'M' }, 1);
  assert.deepEqual(first, { date: '2026-12-16', keys: ['N', 'A', 'M'] });
});

test('crosses a month and a year', () => {
  const days = menuDays('2027-01-01', { date: '2027-01-01', shiftKey: 'M' }, 2);
  assert.deepEqual(days.map((d) => d.date), ['2027-01-01', '2026-12-31']);
});
