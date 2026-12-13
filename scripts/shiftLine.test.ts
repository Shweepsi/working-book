// npm test — a shift's records are computed once per state of its cells.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bundle } from './bundle.ts';

type Modules = typeof import('../src/lib/shiftLine.ts') & typeof import('../src/lib/sharedGrid.ts');

test('a workbook reopened is read again, though its revision is the same', async () => {
  const { useShiftLine, sharedGrid } = await bundle<Modules>(
    "export * from './src/lib/shiftLine.ts'; export { sharedGrid } from './src/lib/sharedGrid.ts';",
  );
  let view = new Map();
  Object.defineProperty(sharedGrid, 'isVisible', { get: () => true });
  sharedGrid.cells = () => view;
  sharedGrid.getSnapshot = () => ({ status: 'ready', rev: 1 }) as ReturnType<typeof sharedGrid.getSnapshot>;
  const part = { date: '2026-12-12', poste: 'B' };

  const first = useShiftLine(part);
  assert.equal(useShiftLine(part), first, 'same cells: not computed again');
  view = new Map();
  assert.notEqual(useShiftLine(part), first, 'a new map: computed again');
});
