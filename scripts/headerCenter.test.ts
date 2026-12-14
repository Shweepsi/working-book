// Where the shift picker sits in the header (src/lib/headerCenter.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { centerShift } from '../src/lib/headerCenter.ts';

test('the middle of the line, when both sides leave it free', () => {
  // 1000 wide, 200 to place: its left edge belongs at 400, 300 are taken.
  assert.equal(centerShift(1000, 300, 200, 100), 100);
});

test('as near the middle as the side in the way allows', () => {
  assert.equal(centerShift(1000, 500, 200, 100), 0);
  assert.equal(centerShift(1000, 100, 200, 500), 200);
});

test('no shift on a line with no room left', () => {
  assert.equal(centerShift(300, 200, 200, 0), 0);
});
