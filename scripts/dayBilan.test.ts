// npm test — the day's bilan is computed again when the shift on screen is read
// from somewhere else, and only then.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bundle } from './bundle.ts';

type Modules = typeof import('../src/lib/dayBilan.ts') & typeof import('../src/lib/sharedGrid.ts');

test('the day bilan follows the workbook on and off screen, not its saving', async () => {
  const { useDayBilan, sharedGrid } = await bundle<Modules>(
    "export * from './src/lib/dayBilan.ts'; export { sharedGrid } from './src/lib/sharedGrid.ts';",
    { effects: false },
  );
  const view = new Map();
  let visible = true;
  let status = 'ready';
  Object.defineProperty(sharedGrid, 'isVisible', { get: () => visible });
  sharedGrid.cells = () => view;
  sharedGrid.getSnapshot = () => ({ status, rev: 1 }) as ReturnType<typeof sharedGrid.getSnapshot>;
  const part = { date: '2026-12-12', poste: 'B' };
  const day = () => useDayBilan(part.date, part, true)!;
  const mine = () => day().shifts.find((s) => s.poste === part.poste)!;

  assert.notEqual(mine().bilan, null, 'on screen');
  const first = day();
  status = 'syncing';
  assert.equal(day(), first, 'saving changes no figure');
  status = 'ready';
  visible = false;
  assert.equal(mine().bilan, null, 'off screen, never read from the Worker');
  visible = true;
  assert.notEqual(mine().bilan, null, 'on screen again, no new read in between');
});
