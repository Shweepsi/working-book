// Injected into every frame of every inforcloudsuite.com page — that is the
// whole reason this extension exists. The M3 grid is served from a different
// host than mingle-portal, so a bookmarklet running in the top frame is barred
// from reading it by the same-origin policy. A content script has no such
// limit: the browser runs a copy of this file *inside* the grid's own frame.
//
// This file only ever reads text and hands it to the service worker; the
// network call lives there, where host permissions apply and the portal's CSP
// does not.

const ANCHOR = /\b22\d{8}\b/g;

// How long the grid has to stop changing before it is read, when nothing
// better is known. The mashup repaints in bursts as a search resolves; reading
// on the first mutation would ship a half-drawn table. Only the fallback now:
// when the pager can be read, the walk waits for the rows it announces instead.
const SETTLE_MS = 2000;

// djb2 — only ever compared against itself, to tell "the grid actually changed"
// from "the page repainted the same rows".
function hash(s) {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return h;
}

function scheduleCount(text) {
  const m = text.match(ANCHOR);
  return m ? m.length : 0;
}

// The report as the parser wants it: one cell per line. innerText already
// collapses the grid's markup that way, which is why the paste route works.
function readReport() {
  const text = (document.body && document.body.innerText) || '';
  const count = scheduleCount(text);
  return count > 0 ? { text, count } : null;
}

function send(report, trigger) {
  return chrome.runtime.sendMessage({
    type: 'wb-ingest',
    text: report.text,
    count: report.count,
    trigger,
  });
}

// How long the grid has to go without a DOM mutation once every other signal
// says the page is complete. Not a guard against a half-drawn page — the row
// count is — but against reading between two frames of the same repaint.
const QUIET_MS = 300;
const READY_CEILING_MS = 20000;
// A busy indicator that never clears is decoration, not a signal; past this it
// is ignored and reported, rather than stalling every page to the ceiling.
const BUSY_MAX_MS = 4000;

// Rows the current page should hold, from what the pager displays. Null when
// the pager does not say — the last page's remainder needs the result count.
function expectedRows(p) {
  if (!p?.pageSize) return null;
  const { pageSize, page, pages, total } = p;
  if (page && pages && page < pages) return pageSize;
  if (page && total) {
    return page * pageSize <= total ? pageSize : Math.max(0, total - (page - 1) * pageSize) || null;
  }
  if (pages === 1 && total) return total;
  return null;
}

// Resolves once the grid holds the page that was asked for — or gives up.
//
// Four signals, each stamped with the moment it fired so the account of a run
// shows which ones this screen actually provides:
//   changed  the grid has been redrawn since the click (`mark` is the redraw
//            count taken just before it) and the report differs from
//            `before`. The redraw is what matters: Search with unchanged
//            criteria draws the same text again, and reading the old grid as
//            page one put the walk on page two when the fresh results landed
//            and reset it. The text check alone was how the walk stopped
//            after two pages on a thirty-page report: the grid is perfectly
//            still while the request is in flight, so a quiet window alone
//            reads the same page twice.
//   idle     no busy indicator on the grid.
//   full     the grid holds as many rows as the pager says this page has.
//   quiet    QUIET_MS without a mutation under the grid, and the text stable
//            across two reads.
// When the pager can be read, the page is ready at changed ∧ idle ∧ full ∧
// quiet: no timer at all, only the ceiling. When it cannot, the old rule
// applies — SETTLE_MS without change — so an unreadable pager costs what it
// always cost, never a wrong read.
// `expectPage` is the page number the pager should show once the click has
// landed. On the real screen "next" is not disabled on the last page: it
// wraps to page one, and the text fingerprint alone did not recognise it — so
// the walk read two pages twice. The page number is what settles it: a
// different number is not the page asked for, however much the rows changed.
// It also stands in for the row count on the last page, where the pager gives
// no total to compute one from.
// `first` is the page right after Search: a grid that is never redrawn is
// read as it stands once the ceiling passes — the old behaviour — instead of
// ending the walk with nothing, since a slow server is not a missing page.
// `clicked` false means nothing was pressed: the page on screen is taken as
// it is, once quiet — the walk restarting on a grid already back on page one.
function pageReady({
  mark = { rows: 0, at: 0 },
  before = null,
  expectPage = null,
  first = false,
  clicked = true,
  changeWithin = 8000,
  ceiling = READY_CEILING_MS,
} = {}) {
  const m = globalThis.wbMashup;
  const t0 = performance.now();
  const at = () => Math.round(performance.now() - t0);
  const log = {
    ok: false,
    mode: null,
    ms: null,
    changedAt: null,
    idleAt: null,
    fullAt: null,
    expected: null,
    rows: null,
    count: null,
    busy: null,
    busyIgnored: false,
    pager: null,
    redraws: 0,
    requests: 0,
    request: null,
    via: null,
  };

  return new Promise((resolve) => {
    const done = (ok, mode) => resolve({ ...log, ok, mode, ms: at() });
    let lastHash = null;
    let busySince = null;
    const tick = () => {
      const elapsed = at();
      const report = readReport();
      const h = hash(report?.text ?? '');
      const pager = m?.pagerState?.() ?? null;
      if (pager) log.pager = pager;
      const pageKnown = expectPage != null && pager?.page != null;
      const onPage = pageKnown ? pager.page === expectPage : null;
      const activity = m?.gridActivity?.() ?? null;
      let redrawn = !clicked || (activity ? activity.rows > mark.rows : true);
      log.redraws = activity ? activity.rows - mark.rows : null;
      // How the first page's answer is told from the old grid. With a request
      // in sight — the first this frame sent after the click — the rows must
      // have been drawn after it came back. Without one, the redraw alone is
      // trusted, but under the old two-second rule: nothing else we do
      // repaints the grid after Search any more, so a redraw is the answer,
      // and the longer quiet covers a grid that repaints in two steps.
      let via = 'redraw';
      if (activity && first && clicked) {
        const since = activity.requests.filter((r) => r.start >= mark.at);
        const search = since[0] ?? null;
        log.requests = since.length;
        log.request = search ? { name: search.name, end: Math.round(search.end - mark.at) } : null;
        if (search) {
          via = 'request';
          redrawn = redrawn && activity.rowsAt > search.end;
        }
      }
      log.via = first ? via : null;

      // A page number below the one before the click is not a page on its way:
      // the grid was put back to page one under the walk — by the search's
      // answer landing late, or by a "next" that wraps around. Said at once,
      // so the walk can start over instead of waiting for a page that will
      // never come.
      if (clicked && onPage === false && pager.page < expectPage - 1) {
        return done(false, 'regressed');
      }

      if (!redrawn || (before != null && h === before) || onPage === false) {
        if (elapsed >= changeWithin) {
          if (first) return done(true, 'stale');
          return done(false, onPage === false && pager.page < expectPage ? 'regressed' : 'unchanged');
        }
        return setTimeout(tick, 150);
      }
      if (log.changedAt == null) log.changedAt = elapsed;

      const busy = m?.busyIndicator?.() ?? null;
      if (busy) {
        log.busy = busy;
        busySince ??= elapsed;
        log.idleAt = null;
      } else {
        busySince = null;
        log.idleAt ??= elapsed;
      }
      const busyBlocks = busy && elapsed - busySince < BUSY_MAX_MS;
      if (busy && !busyBlocks) log.busyIgnored = true;

      const expected = expectedRows(pager);
      log.expected = expected;
      log.rows = m?.gridRows?.() ?? null;
      log.count = report?.count ?? 0;
      const seen = log.rows || log.count;
      // With a row count to check against, the page is full when it is met.
      // Without one but with the page number confirmed, the same render that
      // wrote the number wrote the rows, so any row at all is the page.
      const full = expected != null ? seen >= expected : onPage === true && seen > 0;
      log.fullAt = full ? log.fullAt ?? elapsed : null;

      const stable = h === lastHash;
      lastHash = h;
      const quietFor = activity ? performance.now() - activity.last : Infinity;
      const mode = expected != null ? 'exact' : onPage === true ? 'page' : 'fallback';
      const need = mode === 'fallback' || (first && via !== 'request') ? SETTLE_MS : QUIET_MS;

      if (!busyBlocks && stable && quietFor >= need && (full || mode === 'fallback')) {
        return done(true, mode);
      }
      if (elapsed >= ceiling) return done(true, 'timeout');
      setTimeout(tick, 150);
    };
    tick();
  });
}

// Walks the grid page by page, sending each one. The page-size menu caps at
// whatever Infor chose to list; paging lifts that, up to `maxPages`. Every import adds
// to the report and a row seen twice is updated rather than duplicated, so an
// overlapping or repeated page costs nothing.
async function sweep(maxPages, mark = { rows: 0, at: 0 }, { settled = false } = {}) {
  const seen = new Set();
  let pages = 0;
  let rows = 0;
  let imported = 0;
  // Rows the server read but could not decode, summed over the pages.
  let skipped = 0;
  const failures = [];
  // Mirrors that refused at least one page. A set, not a list: the same server
  // failing on all thirty pages is one thing gone wrong, said once.
  const refused = new Set();
  // One entry per page read: which signals fired, when, and what the pager
  // said. The options page shows it, for whoever looks into a run.
  const timings = [];
  // Page numbers already read, when the pager gives them. The fingerprint
  // below missed a page shown twice — the screen is never quite in the same
  // state — while the number is exact.
  const seenPages = new Set();
  // The grid can be put back to page one under the walk: a search whose answer
  // lands after the walk has started turning pages resets it. Everything read
  // before that was the old grid. The walk starts over from the page one now
  // on screen — once; a second time is a screen that keeps resetting, and the
  // pages already sent were updated, not duplicated, so nothing is lost.
  let restarts = 0;
  // Every line the server read during the walk, and the search it answers:
  // handed back once the whole report has been read, so the lines M3 no
  // longer reports can be taken out (see finishSweep).
  const keys = new Set();
  // Whether the walk read every page the pager announced.
  let complete = false;

  let before = null;
  let expectPage = null;
  // `settled`: the page on screen is already the one to read — a walk run
  // again after the answer landed late — so nothing was clicked for it.
  let first = !settled;
  let clicked = !settled;
  let firstHash = null;
  // The budget is pages read, not turns of the loop: a restart sets `pages`
  // back to 0, and the pages read before it must not eat into the fresh pass —
  // on a fourteen-page report they left it short of the end, and a walk that
  // never reaches the end never cleans up. Every turn reads a page or breaks,
  // bar the one restart, so the loop cannot spin.
  while (pages < maxPages) {
    // After a click, a report that never changes, or a page number that is
    // not the one asked for, is the end of the walk: a "next" that wraps
    // around, or one that only looks like "next". No reason to wait long.
    // The first page is the exception: it waits for the search itself.
    const ready = await pageReady({
      mark,
      before,
      expectPage,
      first,
      clicked,
      changeWithin: first ? READY_CEILING_MS : 8000,
    });
    timings.push(ready);
    console.debug('[Working Book] page', pages + 1, ready);
    if (!ready.ok) {
      if (ready.mode === 'regressed' && restarts < 1) {
        restarts++;
        globalThis.wbMashup?.note?.('restart', `page ${ready.pager?.page ?? '?'} instead of ${expectPage}`);
        seen.clear();
        seenPages.clear();
        firstHash = null;
        // The count starts over too: the pages sent so far were the old
        // grid, and "six pages" of a four-page report is the confusion this
        // restart exists to remove. They were updated by the fresh pass.
        pages = 0;
        rows = 0;
        imported = 0;
        skipped = 0;
        failures.length = 0;
        keys.clear();
        before = null;
        expectPage = ready.pager?.page ?? null;
        first = false;
        clicked = false;
        continue;
      }
      break;
    }
    first = false;
    clicked = true;
    const report = readReport();
    if (!report) break;

    const pageNo = ready.pager?.page ?? null;
    if (pageNo != null) {
      if (seenPages.has(pageNo)) break;
      seenPages.add(pageNo);
    }
    globalThis.wbMashup?.note?.('read', `page ${pageNo ?? '?'} ${ready.mode} ${ready.ms} ms`);
    const h = hash(report.text);
    // The same content twice means the click did not actually advance — the
    // last page, or a "next" that is decorative. Either way, stop.
    if (seen.has(h)) break;
    seen.add(h);
    firstHash ??= h;

    const result = await send(report, 'sweep');
    pages++;
    rows += report.count;
    // What the server actually stored, not what the page appeared to hold:
    // the two differ whenever a row fails to decode, and the summary would
    // otherwise claim an import that never happened.
    if (result?.ok) {
      imported += Number(result.imported) || 0;
      skipped += Number(result.skipped) || 0;
      for (const k of result.seen ?? []) keys.add(k);
    } else if (result?.status === 422 && Number(result.skipped) > 0) {
      // Every row of the page failed to decode: rows lost, not a refusal.
      skipped += Number(result.skipped);
    } else failures.push({ page: pages, error: result?.error ?? 'inconnu' });
    // The counts above are the reference server's. The others are posted to in
    // the same breath, and one of them lagging behind shows up nowhere else.
    for (const target of result?.targets ?? []) {
      if (!target.ok && !target.primary) refused.add(target.host);
    }

    // Two jobs: the toolbar counts pages while the walk runs, so a long
    // report does not look like a frozen extension — and the traffic keeps
    // the service worker awake, which a thirty-page walk otherwise outlives.
    // Nobody answers it, hence the swallowed rejection: an unawaited one
    // surfaces in the page console.
    chrome.runtime.sendMessage({ type: 'wb-progress', page: pages, imported }).catch(() => {});

    // The pager's word beats the button's: on this screen "next" stays
    // clickable on the last page and wraps to the first. Asked before the
    // budget: a report of exactly `maxPages` pages was read whole, and must
    // say so.
    const { page, pages: pageCount } = ready.pager ?? {};
    if (page != null && pageCount != null && page >= pageCount) {
      // Pages 1 to N, each read once: the whole report, by the pager's word.
      complete = seenPages.size === pageCount;
      break;
    }
    // Checked before advancing, not after: turning a page we have no budget
    // to read leaves the grid parked somewhere nobody asked for.
    if (pages >= maxPages) break;
    mark = globalThis.wbMashup?.gridMark?.() ?? mark;
    if (!globalThis.wbMashup?.nextPage()) break;
    before = h;
    expectPage = pageNo != null ? pageNo + 1 : null;
  }

  // Only a walk that missed nothing can say a line is gone: a page not read, a
  // page refused or a row left undecoded would each pass for lines M3 dropped.
  // Why not, when not: the summary says it, rather than a cleanup that
  // silently never happens.
  const partial = !complete
    ? 'toutes les pages n’ont pas été lues'
    : failures.length
      ? 'page refusée'
      : skipped
        ? 'lignes ignorées'
        : null;
  return { pages, rows, imported, skipped, failures, refused: [...refused], timings, restarts, firstHash, partial, keys: [...keys] };
}

// Once a walk has read the whole report: the server takes out, from each
// schedule the walk saw, the lines it did not see. `window` is the dates the
// search was asked for, as the form was filled. Answers with what went, or
// why nothing was looked at.
async function finishSweep(swept, result) {
  if (swept.partial) return { skipped: swept.partial };
  if (!(result?.completed?.found && result.completed.now)) {
    // Without « Incl. Completed » ticked the report leaves out every
    // finished line, which would pass for lines M3 dropped.
    return { skipped: '« Incl. Completed » non coché' };
  }
  const search = result.window;
  if (!search) return { skipped: 'dates de la recherche inconnues' };
  try {
    return (await chrome.runtime.sendMessage({ type: 'wb-sweep-end', seen: swept.keys, search })) ?? { skipped: 'pas de réponse' };
  } catch {
    return { skipped: 'pas de réponse' };
  }
}

// With no request in sight, the first page was taken on a redraw and two
// seconds of quiet — and an answer slower than that lands after the walk,
// resetting a grid nobody is reading any more. So the walk is not over until
// this much time has passed since Search was pressed: any redraw in the
// meantime, or a page one that no longer reads as the one imported, means the
// import was the old grid and the walk runs again.
const ANSWER_GRACE_MS = 6000;

async function lateAnswer(clickedAt, firstHash) {
  const m = globalThis.wbMashup;
  const until = clickedAt + ANSWER_GRACE_MS;
  const rowsAtStart = m?.gridActivity?.().rows ?? 0;
  while (performance.now() < until) {
    await new Promise((r) => setTimeout(r, 150));
    const a = m?.gridActivity?.();
    if (a && a.rows > rowsAtStart) {
      // Let the redraw finish before reading anything from it.
      while (performance.now() - (m?.gridActivity?.().last ?? 0) < QUIET_MS) await new Promise((r) => setTimeout(r, 100));
      return 'redraw';
    }
  }
  const page = m?.pagerState?.()?.page ?? null;
  if ((page == null || page === 1) && firstHash != null && hash(readReport()?.text ?? '') !== firstHash) return 'changed';
  return null;
}

// Puts the grid back on page one and waits for it, so the screen is left as it
// was found and the next run does not start midway through the report.
async function backToFirstPage() {
  const before = hash(readReport()?.text ?? '');
  const mark = globalThis.wbMashup?.gridMark?.() ?? { rows: 0, at: 0 };
  if (!globalThis.wbMashup?.firstPage()) return false;
  await pageReady({ mark, before, expectPage: 1, changeWithin: 10000 });
  return true;
}

// The popup broadcasts to every frame. A frame with no grid stays silent
// rather than answering "not me": the broadcast delivers only the first reply,
// so an eager empty frame would beat the one actually holding the report.
// Silence everywhere leaves the caller with no responder, which it reads as
// "nothing found".
chrome.runtime.onMessage.addListener((msg, _sender, respond) => {
  if (msg?.type === 'wb-scrape') {
    const report = readReport();
    if (!report) return false;
    // The server's answer goes back with the reply, so the verdict can say
    // what was stored and what was left out rather than what was on screen.
    send(report, 'manual')
      .then((result) => respond({ found: true, count: report.count, result }))
      .catch(() => respond({ found: true, count: report.count }));
    return true;
  }

  if (msg?.type === 'wb-search') {
    const mashup = globalThis.wbMashup;
    // Checked synchronously: the channel has to be claimed before awaiting,
    // and a frame with no form must leave it to the one that has it.
    if (!mashup?.locate()) return false;

    const criteria = msg.criteria ?? {};
    const startedAt = performance.now();
    mashup
      .runSearch(criteria)
      .then(async (result) => {
        // Only a search that actually went out has anything to send. Beyond
        // that, always at least one page: a ceiling of 1 means "do not turn
        // pages", not "send nothing".
        const maxPages = Math.max(1, Number(criteria.maxPages) || 1);
        const mark = result?.gridMark ?? { rows: 0, at: 0 };
        let swept = result?.clicked ? await sweep(maxPages, mark) : null;

        // A single page never left page one, so there is nothing to undo.
        let rewound = swept && swept.pages > 1 ? await backToFirstPage() : false;

        // Only when the answer could not be seen arriving: with a request in
        // sight the first page was read after it, and a walk that already
        // started over did so because the answer landed — either way there is
        // nothing late left to come.
        let reruns = 0;
        if (swept && swept.timings[0]?.via === 'redraw' && !swept.restarts) {
          const late = await lateAnswer(mark.at, swept.firstHash);
          if (late) {
            mashup.note?.('rerun', late);
            const again = await sweep(maxPages, mark, { settled: true });
            rewound = again.pages > 1 ? await backToFirstPage() : rewound;
            swept = { ...again, timings: [...swept.timings, ...again.timings], restarts: swept.restarts + again.restarts };
            reruns = 1;
          }
        }
        if (swept) {
          swept.reruns = reruns;
          const end = await finishSweep(swept, result);
          swept.removed = Number(end?.removed) || 0;
          swept.removedMos = end?.mos ?? [];
          // Why the lines M3 no longer reports were not looked for, or why
          // the server would not take them out (too many at once).
          swept.cleanup = end?.skipped ?? (end?.ok === false ? end.error ?? 'refusé' : null);
          swept.held = Number(end?.held) || 0;
          // Not sent back to the popup: a few thousand keys nobody reads.
          delete swept.keys;
        }

        // The whole run, in order: what was clicked, what the grid did, what
        // the frame received, what was read. One run's worth of evidence.
        const timeline = mashup.gridEvents?.() ?? null;
        respond({
          found: true,
          ...result,
          swept,
          rewound,
          maxPages,
          timeline,
          ms: Math.round(performance.now() - startedAt),
        });
      })
      .catch((err) => respond({ found: true, error: String(err) }))
      // The watch started ahead of Search is not left running on an idle
      // screen: every keystroke in the form would wake it for nothing.
      .finally(() => mashup.unwatchGrid?.());
    return true;
  }

  return false;
});
