// Which deployment this bundle was built for. CI derives VITE_CHANNEL from the
// branch exactly like VITE_API_URL: `main` ships the production Worker, every
// other branch and PR ships the dev Worker into a Pages preview. So "dev
// channel" and "talking to the dev Worker" are the same thing by construction.
//
// Unset means a hand-rolled build: `vite dev` is a developer at a keyboard, and
// anything else is treated as production. The flag only ever hides work in
// progress, and showing it to the plant by accident is the worse mistake.
const RAW = (import.meta.env.VITE_CHANNEL ?? '').trim();

// Three modes:
// - Dev: preview builds (dev Worker and D1), everything shown, template editable.
// - Avancé: a production build after seven taps on the version in Réglages;
//   adds Suivi, its Bilan and the Style choice, on the real data. Per device,
//   read once at load, so toggling reloads the app.
// - Standard: a production build otherwise, Schedule only.
export const IS_DEV_BUILD: boolean = RAW ? RAW === 'dev' : import.meta.env.DEV;

const ADVANCED_KEY = 'wb.advanced';
function readAdvanced(): boolean {
  try {
    return localStorage.getItem(ADVANCED_KEY) === '1';
  } catch {
    return false;
  }
}
export const ADVANCED = !IS_DEV_BUILD && readAdvanced();

/** Avancé features are on: mode Avancé, or a Dev build (which has them all). */
export const SHOWS_ADVANCED: boolean = IS_DEV_BUILD || ADVANCED;

export function setAdvanced(on: boolean): void {
  try {
    if (on) localStorage.setItem(ADVANCED_KEY, '1');
    else localStorage.removeItem(ADVANCED_KEY);
  } catch {
    /* storage blocked: nothing to persist */
  }
  location.reload();
}

// Mode testeur: Suivi and its Bilan on a production build, for the shift's
// testers, without handing out the seven taps. Turned on per device by opening
// the app with `#suivi=<code>` (off: `#suivi-off=<code>`); the code is stripped
// from the address bar at once. Only its hash ships in the bundle, so reading
// the JavaScript doesn't give it away. It shows no « avancé » mark, no Style,
// and the seven taps stay a separate switch.
const TESTER_KEY = 'wb.testeur';
const TESTER_HASH = 'b152343b8b7b1c36';

// cyrb53-style 64-bit hash, synchronous so the flag is known before first render.
function codeHash(s: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const k = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ k, 2654435761);
    h2 = Math.imul(h2 ^ k, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507);
  h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507);
  h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0');
}

function readTester(): boolean {
  if (IS_DEV_BUILD) return false;
  try {
    const m = /^#suivi(-off)?=([a-z0-9]+)$/i.exec(window.location.hash);
    if (m) {
      const valid = codeHash(m[2].toLowerCase()) === TESTER_HASH;
      if (valid && m[1]) localStorage.removeItem(TESTER_KEY);
      else if (valid) localStorage.setItem(TESTER_KEY, '1');
      // Never leave the code in the address bar or the history; land on Suivi when just turned on.
      const tab = valid && !m[1] ? '#grid' : '';
      history.replaceState(null, '', window.location.pathname + window.location.search + tab);
    }
    return localStorage.getItem(TESTER_KEY) === '1';
  } catch {
    return false;
  }
}
export const TESTER = readTester();

/** Suivi and its Bilan are shown: Avancé features, or the mode testeur. */
export const SHOWS_SUIVI: boolean = SHOWS_ADVANCED || TESTER;

// Pasting the link into a tab already showing the app changes only the hash,
// with no reload: reload so the code is read, and wiped, like on a fresh open.
if (!IS_DEV_BUILD && typeof window !== 'undefined') {
  window.addEventListener('hashchange', () => {
    if (/^#suivi(-off)?=/i.test(window.location.hash)) window.location.reload();
  });
}
