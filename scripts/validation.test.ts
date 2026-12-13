// npm test — closing a dimension gap with a reason.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { LineData } from '../src/lib/line.ts';
import { computeLineBilan } from '../src/lib/lineBilan.ts';
import { normalizeValidations, splitChecks, unvalidate, validate, EMPTY_VALIDATIONS } from '../src/lib/validation.ts';

const shift = (conso: number, out: number): LineData => ({
  colours: [{ id: 'c:SNX70', kind: 'colour', row: 3, range: 'Suivi!B3', name: 'SNX70' }],
  loading: [{ id: 'l8', kind: 'loading', row: 8, range: 'Suivi!B8:L8', colour: 'c:SNX70', tag: '', lites: conso, dim: 6000, ep: '6', origine: 'LUX', sens: 'PSI', polishing: 'NON', date: '2026-12-12', conso, comment: '' }],
  unloading: [{ id: 'u8', kind: 'unloading', row: 8, range: 'Suivi!N8:AA8', colour: 'c:SNX70', tag: '2113008720', frame: '1', dim: 6000, ep: '6', lites: out, comment: '' }],
  scraps: [],
});
const open = (d: LineData, v = EMPTY_VALIDATIONS) => splitChecks(computeLineBilan(d).checks, v).open.map((c) => c.text);
const gapOf = (d: LineData) => computeLineBilan(d).checks.find((c) => c.key);

test('only a dimension gap can be validated', () => {
  const checks = computeLineBilan(shift(49, 35)).checks;
  assert.deepEqual(checks.map((c) => [c.text, c.dim ?? null, !!c.key]), [
    ['N° TAG manquant.', null, false],
    ['6000 x 6 : 49 consommées pour 35 sorties.', '6000 x 6', true],
  ]);
});

test('a validated gap leaves the list with its reason, and comes back when undone', () => {
  const d = shift(49, 35);
  const v = validate(EMPTY_VALIDATIONS, gapOf(d)!.key!, 'decoupe');
  const split = splitChecks(computeLineBilan(d).checks, v);
  assert.deepEqual(split.open.map((c) => c.text), ['N° TAG manquant.']);
  assert.deepEqual(split.done.map((x) => [x.check.dim, x.motif]), [['6000 x 6', 'decoupe']]);
  assert.equal(open(d, unvalidate(v, gapOf(d)!.key!)).length, 2);
});

test('new figures bring the gap back', () => {
  const v = validate(EMPTY_VALIDATIONS, gapOf(shift(49, 35))!.key!, 'decoupe');
  assert.ok(open(shift(52, 35), v).includes('6000 x 6 : 52 consommées pour 35 sorties.'));
});

test('validating again replaces the reason', () => {
  const v = validate(validate(EMPTY_VALIDATIONS, 'k', 'decoupe'), 'k', 'autre');
  assert.deepEqual(v.items, [{ key: 'k', motif: 'autre' }]);
});

test('whatever is stored reads in shape', () => {
  assert.deepEqual(normalizeValidations(null), EMPTY_VALIDATIONS);
  assert.deepEqual(normalizeValidations({ items: [{ key: 'k', motif: 'autre-poste' }, { key: 'x', motif: 'nimporte' }, { motif: 'autre' }, 3] }), {
    items: [{ key: 'k', motif: 'autre-poste' }],
  });
});
