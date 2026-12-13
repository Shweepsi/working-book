// npm test — a stored shift keeps each cell style once.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { packStyles, unpackStyles } from '../src/lib/snapshotStyles.ts';

const style = (bold: boolean) => ({ font: { name: 'Calibri', size: 12, bold }, num_fmt: 'General' });
const cells = [
  { sheet: 'Suivi', cell: 'B3', c: { v: { t: 'Text', v: 'SNX70' }, s: style(true) }, seq: 1 },
  { sheet: 'Suivi', cell: 'B4', c: { v: { t: 'Number', v: 6 }, s: style(false) }, seq: 2 },
  { sheet: 'Suivi', cell: 'B5', c: { v: { t: 'Number', v: 8 }, s: style(false) }, seq: 3 },
  { sheet: 'Suivi', cell: 'B6', c: { f: 'B4+B5' }, seq: 4 },
  { sheet: 'Suivi', cell: 'B7', c: null, seq: 5 },
];

test('each style is kept once and every cell comes back as it was', () => {
  const packed = packStyles(cells);
  assert.equal(packed.styles.length, 2);
  const stored = JSON.parse(JSON.stringify(packed)) as typeof packed;
  assert.deepEqual(unpackStyles(stored.cells, stored.styles), cells);
});

test('packing leaves the cells given to it alone', () => {
  const before = JSON.stringify(cells);
  packStyles(cells);
  assert.equal(JSON.stringify(cells), before);
});

test('a snapshot stored before the style table reads as it is', () => {
  assert.deepEqual(unpackStyles(cells, undefined), cells);
});
