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
  assert.deepEqual(checks.map((c) => [c.text, c.id ?? null, !!c.key]), [
    ['N° TAG manquant.', null, false],
    ['6000 x 6 : 49 consommées pour 35 sorties.', 'SNX70|6000 x 6', true],
  ]);
});

test('a validated gap leaves the list with its reason, and comes back when undone', () => {
  const d = shift(49, 35);
  const v = validate(EMPTY_VALIDATIONS, gapOf(d)!.key!, 'découpe 4500');
  const split = splitChecks(computeLineBilan(d).checks, v);
  assert.deepEqual(split.open.map((c) => c.text), ['N° TAG manquant.']);
  assert.deepEqual(split.done.map((x) => [x.check.id, x.comment]), [['SNX70|6000 x 6', 'découpe 4500']]);
  assert.equal(open(d, unvalidate(v, gapOf(d)!.key!)).length, 2);
});

test('new figures bring the gap back', () => {
  const v = validate(EMPTY_VALIDATIONS, gapOf(shift(49, 35))!.key!, 'découpe 4500');
  assert.ok(open(shift(52, 35), v).includes('6000 x 6 : 52 consommées pour 35 sorties.'));
});

test('validating again replaces the comment, trimmed; an empty one closes nothing', () => {
  const v = validate(validate(EMPTY_VALIDATIONS, 'k', 'découpe'), 'k', '  casse au transfert ');
  assert.deepEqual(v.items, [{ key: 'k', comment: 'casse au transfert' }]);
  assert.deepEqual(validate(EMPTY_VALIDATIONS, 'k', '   '), EMPTY_VALIDATIONS);
});

test('whatever is stored reads in shape', () => {
  assert.deepEqual(normalizeValidations(null), EMPTY_VALIDATIONS);
  assert.deepEqual(normalizeValidations({ items: [{ key: 'k', comment: 'poste B' }, { key: 'x', comment: '' }, { key: 'y', motif: 'autre' }, { comment: 'z' }, 3] }), {
    items: [{ key: 'k', comment: 'poste B' }],
  });
});

test('a gap keeps its identity when its figures change, so a comment being typed stays with it', () => {
  const [a, b] = [gapOf(shift(49, 35))!, gapOf(shift(52, 35))!];
  assert.equal(a.id, 'SNX70|6000 x 6');
  assert.equal(b.id, a.id);
  assert.notEqual(b.key, a.key);
});

test('a key fits what the Worker takes, however long the colour name is', () => {
  const d = shift(49, 35);
  d.colours[0].name = 'x'.repeat(400);
  const gap = gapOf(d)!;
  assert.ok(gap.key!.length <= 300, `${gap.key!.length} characters`);
  // The sentence stays in the key: new figures still bring the gap back.
  assert.ok(gap.key!.endsWith('|6000 x 6 : 49 consommées pour 35 sorties.'));
});
