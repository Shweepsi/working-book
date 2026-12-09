// npm test — the delta checked dimension by dimension.
//
// 02/11 poste C, SN70/37 (real): 2 lites keyed 6000 x 442 at Loading for
// 6000 x 424. The colour's delta is nil, yet each dimension is off by 2:
// both come up as rows to look at, each on the side to fix.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { LineData } from '../src/lib/line.ts';
import { computeLineBilan, dimGapCheck } from '../src/lib/lineBilan.ts';

const colour = (name: string, row: number) => ({ id: `c:${name}`, kind: 'colour' as const, row, range: `Suivi!B${row}`, name });
const jumbo = (row: number, dim: number, ep: string, conso: number, c = 'c:SN70/37') => ({
  id: `l${row}`, kind: 'loading' as const, row, range: `Suivi!B${row}:L${row}`, colour: c,
  tag: '21200045871', lites: conso, dim, ep, origine: 'LUX', sens: 'PSI', polishing: 'NON', date: '2026-11-01', conso, comment: '',
});
const rack = (row: number, dim: number, ep: string, lites: number, c = 'c:SN70/37') => ({
  id: `u${row}`, kind: 'unloading' as const, row, range: `Suivi!N${row}:AA${row}`, colour: c, tag: '2113008720', frame: '3251', dim, ep, lites, comment: '',
});
const scrap = (row: number, dim: number, ep: string, qty: number, c = 'c:SN70/37') => ({
  id: `s${row}`, kind: 'scrap' as const, row, range: `Suivi!S${row}:U${row}`, colour: c, defect: 'A2 - Scratch', qty, dim, ep, comment: '',
});

const texts = (d: LineData) => computeLineBilan(d).checks.map((c) => c.text);

test('a dimension keyed wrong is caught even though the colour adds up', () => {
  const d: LineData = {
    colours: [colour('SN70/37', 12)],
    loading: [jumbo(13, 6000, '424', 54), jumbo(14, 6000, '442', 2)],
    unloading: [rack(13, 6000, '424', 25), rack(14, 6000, '424', 25)],
    scraps: [scrap(13, 6000, '424', 4), scrap(14, 6000, '424', 2)],
  };
  const b = computeLineBilan(d);
  assert.equal(b.totals.delta, 0);
  assert.deepEqual(
    b.checks.map((c) => [c.text, c.range]),
    [
      ['Loading, ligne 13 (6000 x 424) : 54 consommées pour 56 sorties (Δ −2).', 'Suivi!B13:L13'],
      ['Loading, ligne 14 (6000 x 442) : 2 lites consommées, rien de cette dimension à l’unloading.', 'Suivi!B14:L14'],
    ],
  );
});

test('more consumed than out points at Unloading; out but never consumed too', () => {
  assert.deepEqual(
    texts({
      colours: [colour('GEN2', 30)],
      loading: [jumbo(31, 5850, '2.1', 123, 'c:GEN2'), jumbo(32, 6000, '6', 10, 'c:GEN2')],
      unloading: [rack(31, 5850, '2', 110, 'c:GEN2'), rack(32, 6000, '6', 9, 'c:GEN2')],
      scraps: [scrap(33, 5850, '2', 13, 'c:GEN2')],
    }),
    [
      'Loading, ligne 31 (5850 x 2.1) : 123 lites consommées, rien de cette dimension à l’unloading.',
      'Unloading, ligne 31 (5850 x 2) : 123 lites sorties, cette dimension n’est pas consommée au loading.',
      'Unloading, ligne 32 (6000 x 6) : 10 consommées pour 9 sorties (Δ +1).',
    ],
  );
});

test('nothing while a colour is only on one side, nor when every dimension adds up', () => {
  assert.deepEqual(texts({ colours: [colour('SN51', 3)], loading: [jumbo(4, 6000, '6', 40, 'c:SN51')], unloading: [], scraps: [] }), []);
  assert.deepEqual(
    texts({
      colours: [colour('SN51', 3)],
      loading: [jumbo(4, 6000, '6', 40, 'c:SN51'), jumbo(5, 6000, '8', 20, 'c:SN51')],
      unloading: [rack(4, 6000, '6', 36, 'c:SN51'), rack(5, 6000, '8', 20, 'c:SN51')],
      scraps: [scrap(4, 6000, '6', 4, 'c:SN51')],
    }),
    [],
  );
});

test('a single lite reads singular', () => {
  const x = dimGapCheck({ dim: '6000 x 8', dl: 1, out: 0, dlAt: { row: 9, range: 'Suivi!B9:L9' } });
  assert.equal(x?.check.text, 'Loading, ligne 9 (6000 x 8) : 1 lite consommée, rien de cette dimension à l’unloading.');
});
