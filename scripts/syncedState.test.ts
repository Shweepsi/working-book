// npm test — two components holding the same partition (the bilan's sheet and
// its printed copy) see each other's writes: the probe can't bring them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bundle, hooks } from './bundle.ts';

type Sync = typeof import('../src/lib/sync.ts');

test('a write reaches the other holders of the same partition, and the mount read does not undo it', async (t) => {
  // The queued write stays queued.
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { useSyncedState } = await bundle<Sync>("export * from './src/lib/sync.ts';");
  let answer = () => {};
  t.mock.method(globalThis, 'fetch', () => new Promise<Response>((resolve) => {
    const before = answer;
    answer = () => {
      before();
      resolve(new Response(JSON.stringify({ data: 'old', updated_at: 1 })));
    };
  }));
  const remote = { domain: 'protection' as const, params: { date: '2026-12-12', poste: 'B' } };
  const { states, undo } = hooks();
  const mount = (key: string) => {
    const from = states.length;
    const done = undo.length;
    const [, set] = useSyncedState<string>(key, remote, () => 'init');
    const cleanups = undo.slice(done);
    return { set, value: () => states[from].value, unmount: () => cleanups.forEach((c) => c()) };
  };
  const sheet = mount('plates');
  const paper = mount('plates');
  const other = mount('elsewhere');

  sheet.set('typed');
  assert.equal(paper.value(), 'typed', 'the printed copy has it');
  assert.equal(other.value(), 'init', 'another partition does not');

  answer();
  await new Promise((r) => setImmediate(r));
  assert.equal(paper.value(), 'typed', 'the mount read, answered late, stays out');

  paper.unmount();
  sheet.set('again');
  assert.equal(paper.value(), 'typed', 'unmounted: left alone');
});
