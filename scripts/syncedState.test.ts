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

test('a read does not undo a write still waiting for the network', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { useSyncedState } = await bundle<Sync>("export * from './src/lib/sync.ts';");
  const answers: (() => void)[] = [];
  t.mock.method(globalThis, 'fetch', (_url: string, init?: RequestInit) => {
    if (init?.method === 'PUT') return Promise.resolve(new Response(JSON.stringify({ updated_at: 2 })));
    return new Promise<Response>((resolve) => answers.push(() => resolve(new Response(JSON.stringify({ data: 'old', updated_at: 1 })))));
  });
  const settle = () => new Promise((r) => setImmediate(r));
  const remote = { domain: 'validations' as const, params: { date: '2026-12-17', poste: 'B' } };
  const { states } = hooks();
  const mount = () => {
    const from = states.length;
    const [, set] = useSyncedState<string>('gaps', remote, () => 'cached');
    return { set, value: () => states[from].value };
  };
  const answer = () => answers.splice(0).forEach((a) => a());
  mount().set('typed');
  answer();
  await settle();

  // The menu's row opens the same shift while the write is still queued.
  const queued = mount();
  answer();
  await settle();
  assert.equal(queued.value(), 'cached', 'still queued: the server copy is behind');

  // Opened while queued, answered once the write has landed: still not the old copy.
  const crossed = mount();
  t.mock.timers.tick(400);
  await settle();
  answer();
  await settle();
  assert.equal(crossed.value(), 'cached', 'opened before the write landed');

  // Nothing waiting any more: the Worker's copy is adopted again.
  const after = mount();
  answer();
  await settle();
  assert.equal(after.value(), 'old');
});
