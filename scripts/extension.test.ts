// npm test — the browser extension, without a browser.
//
// The extension is plain scripts sharing one global scope per context, so each
// one is run in a vm context with just enough of `chrome` stubbed for its top
// level to load. Top-level function declarations land on that context, which
// is what lets the sweep test swap the DOM-bound helpers for a fake grid.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const EXT = new URL('../extension/', import.meta.url);
const read = (file: string) => fs.readFileSync(new URL(file, EXT), 'utf8');
const SCRIPTS = fs.readdirSync(EXT).filter((f) => f.endsWith('.js'));
const noop = { addListener() {} };

function load(files: string[], extra: Record<string, unknown> = {}) {
  const ctx = vm.createContext({
    URL,
    console: { ...console, debug() {} },
    setTimeout,
    clearTimeout,
    performance,
    importScripts() {},
    chrome: {
      runtime: { onMessage: noop, onInstalled: noop, onStartup: noop, getManifest: () => ({ version: 'test' }), sendMessage: async () => {} },
      storage: { onChanged: noop, local: {}, sync: {} },
      action: { setBadgeText() {}, setBadgeBackgroundColor() {}, setTitle() {} },
      tabs: {},
    },
    ...extra,
  });
  for (const f of files) vm.runInContext(read(f), ctx, { filename: f });
  return ctx as vm.Context & Record<string, any>;
}

test('every element the popup and options scripts look up exists in their page', () => {
  for (const page of ['popup', 'options']) {
    const js = read(`${page}.js`);
    const html = read(`${page}.html`);
    for (const [, id] of js.matchAll(/\$\('([\w-]+)'\)/g)) {
      assert.ok(html.includes(`id="${id}"`), `${page}.js looks up #${id}, missing from ${page}.html`);
    }
  }
});

test('every permission-gated chrome API in use is declared in the manifest', () => {
  // A call without its permission throws when the service worker loads, and
  // every listener registered after it is lost. `alarms` left in 2.10.0.
  const gated = ['alarms', 'storage', 'notifications', 'scripting', 'contextMenus', 'downloads', 'idle', 'offscreen', 'sidePanel', 'cookies', 'history'];
  const { permissions } = JSON.parse(read('manifest.json'));
  const src = SCRIPTS.map(read).join('\n');
  for (const api of gated) {
    if (new RegExp(`chrome\\.${api}\\.`).test(src)) assert.ok(permissions.includes(api), `chrome.${api} used but not in permissions`);
  }
});

test('the search window is the fixed −14 → +60 days', () => {
  const ctx = load(['config.js']);
  const { fromOffset, toOffset } = vm.runInContext('WB_WINDOW', ctx);
  assert.deepEqual({ fromOffset, toOffset }, { fromOffset: -14, toOffset: 60 });
  // Not read from storage: an old −7 / 14 left there by 2.9.0 has no say.
  assert.equal('fromOffset' in vm.runInContext('WB_DEFAULTS', ctx), false);
});

test('the verdict: nothing read is NOK, imported lines are counted on the badge', () => {
  const ctx = load(['config.js', 'background.js']);
  const run = { clicked: true, filled: [], completed: { found: true, now: true } };
  const none = ctx.summarise({ ...run, swept: null });
  assert.equal(none.kind, 'err');
  assert.equal(none.badge, '!');

  const refused = ctx.summarise({ ...run, swept: { pages: 2, imported: 0, failures: [{ page: 1 }, { page: 2 }], timings: [] } });
  assert.equal(refused.kind, 'err');

  const ok = ctx.summarise({ ...run, swept: { pages: 14, imported: 651, failures: [], timings: [] } });
  assert.equal(ok.kind, 'ok');
  assert.equal(ok.badge, '651');
  assert.equal(ok.headline, '651 lignes importées');
});

// A fake PMS230 grid of `total` pages for sweep(): each page is ready at once,
// sending it always succeeds, "next" moves on. `resetAfter` puts the grid
// back on page 1 once, after that page, as a late search answer does.
function fakeGrid(total: number, resetAfter?: number) {
  let page = 1;
  let reset = false;
  const ctx = load(['content.js'], {
    document: { body: { innerText: '' } },
  });
  Object.assign(ctx, {
    pageReady: async () => {
      if (resetAfter && !reset && page > resetAfter) {
        reset = true;
        page = 1;
        return { ok: false, mode: 'regressed', pager: { page: 1, pages: total } };
      }
      return { ok: true, mode: 'test', ms: 0, pager: { page, pages: total } };
    },
    readReport: () => ({ text: `2210000000 page ${page}`, count: 1 }),
    send: async () => ({ ok: true, imported: 1, seen: [`2210000000|10000000${String(page).padStart(2, '0')}`] }),
    wbMashup: { note() {}, gridMark: () => ({ rows: 0, at: 0 }), nextPage: () => (page++, true) },
  });
  return ctx;
}

test('a 14-page report reset to page 1 after page 8 is still read to the end', async () => {
  // Before 2.10.0 the eight pages read before the reset counted against the
  // twenty: the fresh pass stopped at page 11 and the cleanup never ran.
  const swept = await fakeGrid(14, 8).sweep(20);
  assert.equal(swept.restarts, 1);
  assert.equal(swept.pages, 14);
  assert.equal(swept.partial, null);
});

test('a report of exactly twenty pages is complete, one of twenty-one is not', async () => {
  const twenty = await fakeGrid(20).sweep(20);
  assert.equal(twenty.pages, 20);
  assert.equal(twenty.partial, null);

  const more = await fakeGrid(21).sweep(20);
  assert.equal(more.pages, 20);
  assert.equal(more.partial, 'toutes les pages n’ont pas été lues');
});
