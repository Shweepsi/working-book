// npm test — what the bilan's figures look like, and what writing them costs.
//
// `toLocaleString` with options builds a new formatter at every call: it was
// most of the bilan's computing time, on every cell typed in Suivi.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dimLabel, fmtNum, type LineData } from '../src/lib/line.ts';
import { computeLineBilan } from '../src/lib/lineBilan.ts';
import { frNumber } from '../src/lib/format.ts';

test('a figure is written the French way, without grouping', () => {
  assert.equal(fmtNum(6000), '6000');
  assert.equal(fmtNum(2250.5), '2250,5');
  assert.equal(fmtNum(0.12345), '0,123');
  assert.equal(fmtNum(12345.678, 1), '12345,7');
  assert.equal(dimLabel(6000, '6UC'), '6000 x 6UC');
});

test('a precision has one formatter, grouped or not', () => {
  assert.equal(frNumber(3).format(12345.5), (12345.5).toLocaleString('fr-FR', { maximumFractionDigits: 3 }));
  assert.equal(frNumber(3, false).format(12345.5), '12345,5');
  assert.equal(frNumber(3), frNumber(3));
});

test('computing a bilan builds no formatter per figure', (t) => {
  const d: LineData = {
    colours: [{ id: 'c:SNX70', kind: 'colour', row: 3, range: 'Suivi!B3', name: 'SNX70' }],
    loading: [{ id: 'l8', kind: 'loading', row: 8, range: 'Suivi!B8:L8', colour: 'c:SNX70', tag: '', lites: 49, dim: 6000, ep: '6', origine: 'LUX', sens: 'PSI', polishing: 'NON', date: '2026-12-12', conso: 49, comment: '' }],
    unloading: [{ id: 'u8', kind: 'unloading', row: 8, range: 'Suivi!N8:AA8', colour: 'c:SNX70', tag: '2113008720', frame: '1', dim: 6000, ep: '6', lites: 35, comment: '' }],
    scraps: [{ id: 's8.0', kind: 'scrap', row: 8, range: 'Suivi!S8:U8', colour: 'c:SNX70', defect: 'A2 - Bulle', qty: 2, dim: 6000, ep: '6', comment: '' }],
  };
  const spy = t.mock.method(Number.prototype, 'toLocaleString');
  computeLineBilan(d);
  assert.equal(spy.mock.callCount(), 0);
});
