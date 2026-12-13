// Test helper: a source module bundled as the app bundles it (Vite's env
// replaced), with React's hooks reduced to what a module needs outside a tree.
import { build } from 'esbuild';

/** What each `useState` holds, and each effect's cleanup, in the order the hooks ran. */
export const hooks = () => {
  const g = globalThis as { __states?: { value: unknown }[]; __undo?: (() => void)[] };
  return { states: (g.__states ??= []), undo: (g.__undo ??= []) };
};

let loads = 0;

/** A fresh instance each time. `effects: false` leaves effects unrun. */
export async function bundle<T>(source: string, { effects = true } = {}): Promise<T> {
  const react = `
    export const useSyncExternalStore = (_subscribe, get) => get();
    export const useEffect = ${effects ? '(run) => { const undo = run(); if (undo) (globalThis.__undo ??= []).push(undo); }' : '() => {}'};
    export const useState = (init) => {
      const state = { value: typeof init === 'function' ? init() : init };
      (globalThis.__states ??= []).push(state);
      return [state.value, (next) => { state.value = next; }];
    };
    export const useRef = (current) => ({ current });
    export const useCallback = (f) => f;
  `;
  const out = await build({
    stdin: { contents: source, resolveDir: new URL('..', import.meta.url).pathname, loader: 'ts' },
    bundle: true,
    write: false,
    format: 'esm',
    define: { 'import.meta.env': '{"VITE_API_URL":"http://api.test"}', 'process.env.NODE_ENV': '"production"' },
    plugins: [
      {
        name: 'react-stub',
        setup(b) {
          b.onResolve({ filter: /^react$/ }, () => ({ path: 'react', namespace: 'stub' }));
          b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: react }));
        },
      },
    ],
    logLevel: 'silent',
    // The same text would be the same module, state and stubs included.
    banner: { js: `// load ${++loads}` },
  });
  return import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0].contents).toString('base64')}`);
}
