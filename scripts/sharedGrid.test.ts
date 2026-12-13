// npm test — the shared workbook's controller, bundled as the app builds it (it reads
// import.meta.env), with no page around it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const bundle = await build({
  entryPoints: [fileURLToPath(new URL('../src/lib/sharedGrid.ts', import.meta.url))],
  bundle: true,
  format: 'esm',
  write: false,
  define: { 'import.meta.env.VITE_API_URL': '""', 'import.meta.env': '{}' },
  logLevel: 'silent',
});
const { sharedGrid } = (await import(`data:text/javascript,${encodeURIComponent(bundle.outputFiles[0].text)}`)) as typeof import('../src/lib/sharedGrid.ts');

// Whoever reads the shift's cells takes the workbook's while it is on screen, and the Worker's
// otherwise (lib/shiftCells.ts): it must hear the change, or it stays on a copy that no longer moves.
test('subscribers hear that the workbook left the screen, and that it came back', () => {
  const seen: boolean[] = [];
  let last = sharedGrid.getSnapshot();
  const stop = sharedGrid.subscribe(() => {
    assert.notEqual(sharedGrid.getSnapshot(), last, 'a new snapshot, or React does not render again');
    last = sharedGrid.getSnapshot();
    seen.push(sharedGrid.isVisible);
  });
  sharedGrid.setVisible(false);
  sharedGrid.setVisible(true);
  stop();
  assert.deepEqual(seen, [false, true]);
});
