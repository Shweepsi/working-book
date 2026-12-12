// npm test — the delta checked dimension by dimension.
//
// 02/11 poste C, SN70/37 (real): 2 lites keyed 6000 x 442 at Loading for
// 6000 x 424. The colour's delta is nil, yet each dimension is off by 2:
// both come up as rows to look at, each on the side to fix.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normEp, tagIssue, type LineData } from '../src/lib/line.ts';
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

test('a dimension keyed wrong is caught even though the colour adds up, with no side: either could be wrong', () => {
  const d: LineData = {
    colours: [colour('SN70/37', 12)],
    loading: [jumbo(13, 6000, '424', 54), jumbo(14, 6000, '442', 2)],
    unloading: [rack(13, 6000, '424', 25), rack(14, 6000, '424', 25)],
    scraps: [scrap(13, 6000, '424', 4), scrap(14, 6000, '424', 2)],
  };
  const b = computeLineBilan(d);
  assert.equal(b.totals.delta, 0);
  assert.deepEqual(
    b.checks.map((c) => [c.side, c.text, c.range]),
    [
      [undefined, '6000 x 424 : 54 consommées pour 56 sorties.', 'Suivi!B13:L13'],
      [undefined, '6000 x 442 : 2 lites consommées, rien de cette dimension à l’unloading.', 'Suivi!B14:L14'],
    ],
  );
});

test('more consumed than out; out but never consumed too', () => {
  assert.deepEqual(
    texts({
      colours: [colour('GEN2', 30)],
      loading: [jumbo(31, 5850, '2.1', 123, 'c:GEN2'), jumbo(32, 6000, '6', 10, 'c:GEN2')],
      unloading: [rack(31, 5850, '2', 110, 'c:GEN2'), rack(32, 6000, '6', 9, 'c:GEN2')],
      scraps: [scrap(33, 5850, '2', 13, 'c:GEN2')],
    }),
    [
      '5850 x 2.1 : 123 lites consommées, rien de cette dimension à l’unloading.',
      '5850 x 2 : 123 lites sorties, cette dimension n’est pas consommée au loading.',
      '6000 x 6 : 10 consommées pour 9 sorties.',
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
  assert.equal(x?.check.text, '6000 x 8 : 1 lite consommée, rien de cette dimension à l’unloading.');
});

test('who a row is for, and the TAG rules', () => {
  const d: LineData = {
    colours: [colour('SN51', 3)],
    loading: [{ ...jumbo(4, 6000, '6', 5, 'c:SN51'), tag: '' }],
    unloading: [{ ...rack(4, 6000, '6', 5, 'c:SN51'), tag: '2112' }],
    scraps: [],
  };
  const b = computeLineBilan(d);
  assert.deepEqual(
    b.checks.map((c) => [c.side, c.text]),
    [
      ['loading', 'N° TAG manquant.'],
      ['unloading', '2112 : N° TAG à 4 chiffres (10 ou 11 attendus).'],
    ],
  );
  // Letters in a TAG of the right length are no longer flagged: only its length is.
  assert.equal(computeLineBilan({ ...d, unloading: [{ ...rack(4, 6000, '6', 5, 'c:SN51'), tag: '21130A7201' }], loading: [jumbo(4, 6000, '6', 5, 'c:SN51')] }).checks.length, 0);
});

test('rows under no colour have no side', () => {
  const b = computeLineBilan({ colours: [], loading: [jumbo(4, 6000, '6', 5, 'c:none')], unloading: [], scraps: [] });
  assert.deepEqual(b.checks.map((c) => [c.side, c.text]), [[undefined, 'Ces lignes ne sont sous aucune couleur.']]);
});

test('a side with rows but no lites typed is not a missing dimension', () => {
  const colours = [colour('SN51', 3)];
  const at = (d: LineData) => computeLineBilan(d).checks.filter((c) => c.text.startsWith('6000 x 6')).map((c) => [c.text, c.range]);
  // Consommées left blank: nothing else flags it, so the gap must point at that Loading row.
  assert.deepEqual(
    at({ colours, loading: [{ ...jumbo(4, 6000, '6', 0, 'c:SN51'), conso: null, lites: 30 }], unloading: [rack(5, 6000, '6', 25, 'c:SN51')], scraps: [] }),
    [['6000 x 6 : 0 consommée pour 25 sorties.', 'Suivi!B4:L4']],
  );
  assert.deepEqual(
    at({ colours, loading: [jumbo(4, 6000, '6', 20, 'c:SN51')], unloading: [{ ...rack(5, 6000, '6', 0, 'c:SN51'), lites: null }], scraps: [] }),
    [['6000 x 6 : 20 consommées pour 0 sortie.', 'Suivi!N5:AA5']],
  );
});

test('a row with half a dimension holds back its colour’s dimension checks', () => {
  assert.deepEqual(
    texts({ colours: [colour('SN51', 3)], loading: [jumbo(4, 6000, '', 20, 'c:SN51')], unloading: [rack(4, 6000, '6', 20, 'c:SN51')], scraps: [] }),
    ['21200045871 : épaisseur manquante.'],
  );
});

test('a scrap alone does not start the dimension checks: a paquet does', () => {
  assert.deepEqual(
    texts({
      colours: [colour('SN51', 3)],
      loading: [jumbo(4, 6000, '6', 30, 'c:SN51'), jumbo(5, 6000, '8', 10, 'c:SN51')],
      unloading: [],
      scraps: [scrap(4, 6000, '6', 1, 'c:SN51')],
    }),
    [],
  );
});

test('a thickness typed with a decimal comma is the same thickness', () => {
  assert.equal(normEp(' 2,1 '), '2.1');
});

test('a short TAG with letters is counted in characters', () => {
  assert.equal(tagIssue('12AB'), 'N° TAG à 4 caractères (10 ou 11 attendus)');
  assert.equal(tagIssue('2112'), 'N° TAG à 4 chiffres (10 ou 11 attendus)');
});
