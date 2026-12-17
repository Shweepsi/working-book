// npm test — a shift read from the Worker (lib/shiftCells.ts) wakes what is
// computed from it only when something changed: the bilan asks every 2 s, and
// most reads bring nothing.
//
// The module is bundled as the app bundles it (Vite's env replaced), with only
// the network faked.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bundle } from './bundle.ts';

type ShiftCellsModule = typeof import('../src/lib/shiftCells.ts');

type GridModule = typeof import('../src/lib/sharedGrid.ts');

// The network coming and going is heard on `window`.
const net = new EventTarget();
Object.assign(globalThis, { window: net, document: { visibilityState: 'visible' } });
const load = () => bundle<ShiftCellsModule & GridModule>("export * from './src/lib/shiftCells.ts'; export { sharedGrid } from './src/lib/sharedGrid.ts';");

test('a read wakes its readers only when it brings something new', async (t) => {
  const { pullShift, shiftCellsNow, shiftReadStatus, subscribeReads } = await load();
  const cell = { sheet: 'Suivi', cell: 'C3', c: { v: { t: 'Number', v: 25 } } };
  let reply: { seq: number; changes: unknown[] } | 'down' = { seq: 1, changes: [cell] };
  t.mock.method(globalThis, 'fetch', async () => {
    if (reply === 'down') throw new TypeError('offline');
    return new Response(JSON.stringify({ template_id: 1, ...reply }));
  });
  const p = { date: '2026-12-12', poste: 'B' };
  let woken = 0;
  subscribeReads(() => woken++);
  const read = async (next: typeof reply) => {
    reply = next;
    const before = woken;
    await pullShift(p);
    return woken - before;
  };

  assert.equal(await read({ seq: 1, changes: [cell] }), 1, 'first read');
  assert.equal(await read({ seq: 1, changes: [] }), 0, 'nothing new');
  assert.equal(await read({ seq: 2, changes: [{ ...cell, cell: 'C4' }] }), 1, 'a cell typed elsewhere');
  assert.equal(shiftCellsNow(p)?.size, 2);
  assert.equal(await read('down'), 1, 'the network drops');
  assert.equal(shiftReadStatus(p).status, 'error');
  assert.equal(await read('down'), 0, 'still down');
  assert.equal(await read({ seq: 2, changes: [] }), 1, 'back, with nothing new');
  assert.equal(shiftReadStatus(p).status, 'ready');
});

test('readers of the Worker copy wake when the workbook is back on screen, and when the network changes', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'], now: 1_000_000 });
  const { useShiftCells, sharedGrid, subscribeReads } = await load();
  const fetched = t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ template_id: null, seq: 0, changes: [] })));
  let visible = false;
  Object.defineProperty(sharedGrid, 'isVisible', { get: () => visible });
  sharedGrid.cells = () => new Map();
  sharedGrid.getSnapshot = () => ({ status: 'ready', rev: 1 }) as ReturnType<typeof sharedGrid.getSnapshot>;
  let woken = 0;
  subscribeReads(() => woken++);

  useShiftCells({ date: '2026-12-12', poste: 'B' });
  await new Promise((r) => setImmediate(r));
  assert.equal(fetched.mock.callCount(), 1);
  woken = 0;

  // Back on the Suivi tab: nothing says so, the next tick has to.
  visible = true;
  t.mock.timers.tick(5_000);
  assert.equal(woken, 1, 'woken to read the workbook');
  assert.equal(fetched.mock.callCount(), 1, 'without asking the Worker');

  net.dispatchEvent(new Event('offline'));
  assert.equal(woken, 2, 'offline');
});

test('a shift nobody opened wakes its readers once; a second page lost still wakes them', async (t) => {
  const { pullShift, shiftCellsNow, subscribeReads } = await load();
  const pages: (object | 'down')[] = [];
  t.mock.method(globalThis, 'fetch', async () => {
    const page = pages.shift()!;
    if (page === 'down') throw new TypeError('offline');
    return new Response(JSON.stringify(page));
  });
  let woken = 0;
  subscribeReads(() => woken++);
  const read = async (p: { date: string; poste: string }, ...next: (object | 'down')[]) => {
    pages.push(...next);
    const before = woken;
    await pullShift(p);
    return woken - before;
  };
  const unopened = { date: '2026-12-14', poste: 'B' };
  const none = { template_id: null, seq: 0, changes: [] };
  assert.equal(await read(unopened, none), 1, 'read: nothing typed');
  assert.equal(await read(unopened, none), 0, 'still nothing');

  const long = { date: '2026-12-15', poste: 'B' };
  const first = { template_id: 1, seq: 1, changes: [{ sheet: 'Suivi', cell: 'C3', c: null }], more: true };
  assert.equal(await read(long, first, 'down'), 1);
  assert.equal(shiftCellsNow(long)?.size, 1);
});

// The Worker's copy can be 30 s old, and edits just typed may still be on their way: readers that
// fall back on it as the Suivi tab is left would show figures from before them.
test('the workbook leaving the screen hands its cells to its readers', async (t) => {
  const { useShiftCells, shiftCellsNow, shiftReadStatus, sharedGrid } = await load();
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  const view = new Map<string, unknown>([['Suivi!C3', { v: { t: 'Number', v: 26 } }]]);
  let visible = true;
  Object.defineProperty(sharedGrid, 'isVisible', { get: () => visible });
  sharedGrid.cells = () => view;
  sharedGrid.getSnapshot = () => ({ status: 'ready', rev: 1 }) as ReturnType<typeof sharedGrid.getSnapshot>;
  const p = { date: '2026-12-16', poste: 'B' };
  assert.equal(useShiftCells(p)?.live, true);

  visible = false;
  sharedGrid.setVisible(false);
  assert.deepEqual([...(shiftCellsNow(p) ?? [])], [...view]);
  assert.deepEqual(shiftReadStatus(p), { status: 'ready', at: 1_000_000 });
});

// The menu shows the shift just left in Suivi: the workbook opens another one without ever leaving
// the screen, and replaces its cells.
test('the workbook moving to another shift hands over the one it left', async (t) => {
  const { useShiftCells, shiftCellsNow, shiftReadStatus, sharedGrid } = await load();
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  const left = new Map<string, unknown>([['Suivi!C3', 1]]);
  let shown = { poste: 'B', view: left };
  Object.defineProperty(sharedGrid, 'isVisible', { get: () => true });
  sharedGrid.cells = (p) => (p.poste === shown.poste ? shown.view : null);
  sharedGrid.getSnapshot = () => ({ status: 'ready', rev: 1 }) as ReturnType<typeof sharedGrid.getSnapshot>;
  const p = { date: '2026-12-17', poste: 'B' };
  assert.equal(useShiftCells(p)?.live, true);

  // Typed since the last render, then the next shift opens.
  left.set('Suivi!C4', 2);
  shown = { poste: 'C', view: new Map() };
  (sharedGrid as unknown as { set(patch: object): void }).set({});

  assert.deepEqual([...(shiftCellsNow(p) ?? [])], [['Suivi!C3', 1], ['Suivi!C4', 2]]);
  assert.deepEqual(shiftReadStatus(p), { status: 'ready', at: 1_000_000 });
});
