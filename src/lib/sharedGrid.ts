// Keeps one shift's GridCraft workbook in step across devices.
//
// GridCraft (the `shared-cells` build, see scripts/fetch-gridcraft.sh) runs in
// an iframe and talks over postMessage: it reports every edit as the cells it
// changed (`gridcraft:changes`) and applies other devices' cells
// (`gridcraft:apply`). This controller is the other half: it opens the shift's
// template in the frame, replays the cells stored for the shift on top, sends
// local edits to the Worker and polls it for everyone else's.
//
// Conflicts are per cell, last write wins in the Worker's order (`seq`). Two
// tablets editing different cells never collide. For the same cell, a device
// skips a peer's write while its own write to that cell is still on the way or
// was stamped later, and adopts it otherwise — so every device ends on the
// value the Worker kept.
//
// One controller for the page (`sharedGrid`): leaving the tab unmounts the
// frame but not the edits still on their way.

import { API_BASE, SYNC_ENABLED } from './api';
import { shiftContext } from './shiftContext';
import { packStyles, unpackStyles } from './snapshotStyles';

export interface Partition {
  date: string;
  poste: string;
}

export interface CellChange {
  sheet: string;
  cell: string;
  c: unknown;
}

interface StoredChange extends CellChange {
  seq: number;
  client: string;
}

interface DocPage {
  template_id: number | null;
  /** With `peek`, for a shift nobody wrote in yet: the template it would start from. */
  latest_template_id?: number | null;
  seq: number;
  changes: StoredChange[];
  more?: boolean;
}

/** A cell as the Worker has it: `seq` is its place in the Worker's order (absent in older snapshots). */
type ServerCell = CellChange & { seq?: number };

export type GridTheme = 'light' | 'dark' | 'system';

export type GridStatus = 'loading' | 'no-template' | 'ready' | 'syncing' | 'offline' | 'error' | 'disabled';

export interface GridSnapshot {
  status: GridStatus;
  pending: number;
  templateId: number | null;
  error: string | null;
  /** Bumped whenever a cell on screen changes: what `cells` returns is new. */
  rev: number;
  /** Edits the Worker refused, kept on this device (see `retryHeld`). */
  held: number;
  /** The frame holds the shift asked for. False while it is loading, and when it couldn't open. */
  opened: boolean;
  /** The shift couldn't open (no network and never opened here / the server is down). */
  blocked: null | 'offline' | 'error';
}

const POLL_MS = 2_000;
// Nobody has edited for a while: look less often. A peer's edit then shows
// within this, and the first edit on either side brings the pace back.
const POLL_IDLE_MS = 6_000;
const IDLE_AFTER_MS = 60_000;
const POLL_ERROR_MS = 10_000;
const RETRY_MS = [2_000, 5_000, 15_000, 30_000];
// The Worker refuses bigger batches (5 000 changes, 4 Mo); a sort or a fill
// is split.
const CHUNK = 4_000;
const CHUNK_BYTES = 1_000_000;

const keyOf = (c: CellChange) => `${c.sheet}!${c.cell}`;
const partKey = (p: Partition) => `${p.date}.${p.poste}`;
const outboxKey = (p: Partition) => `wb.grid.outbox.${partKey(p)}`;
const qs = (p: Partition, extra = '') => `date=${p.date}&poste=${p.poste}${extra}`;
const sameEdit = (a: CellChange, b: CellChange) => keyOf(a) === keyOf(b) && JSON.stringify(a.c) === JSON.stringify(b.c);

class HttpError extends Error {
  constructor(readonly status: number) {
    super(`HTTP ${status}`);
  }
}

// A refusal that sending again won't change (unlike a timeout or a rate limit).
const refused = (e: unknown) => e instanceof HttpError && e.status >= 400 && e.status < 500 && e.status !== 408 && e.status !== 429;

function readList(key: string): CellChange[] {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as CellChange[]) : [];
  } catch {
    return [];
  }
}

/** Stores `value`; a full storage first gives up the oldest offline snapshots,
 * which only cost an offline opening, never the edits waiting to be sent. */
function setItem(key: string, value: string): boolean {
  for (;;) {
    try {
      localStorage.setItem(key, value);
      return true;
    } catch {
      if (!evictOldestSnapshot()) return false;
    }
  }
}

function writeList(key: string, changes: CellChange[]): void {
  try {
    if (changes.length) setItem(key, JSON.stringify(changes));
    else localStorage.removeItem(key);
  } catch {
    // A blocked storage only costs the offline safety net.
  }
}

const loadOutbox = (p: Partition) => readList(outboxKey(p));
const saveOutbox = (p: Partition, changes: CellChange[]) => writeList(outboxKey(p), changes);

// Edits the Worker refused (a 4xx, or a cell it can't store). They are not sent
// again by themselves — that would be refused again — but they are not thrown
// away either: they stay here until the operator sends them again or lets them go.
const heldKey = (p: Partition) => `wb.grid.held.${partKey(p)}`;
const loadHeld = (p: Partition) => readList(heldKey(p));
const saveHeld = (p: Partition, changes: CellChange[]) => writeList(heldKey(p), changes);

/** The batch on its way, as it was sent: sending it again after a reload or a
 * lost answer keeps its id, so the Worker can tell it already has it. */
interface SentBatch {
  client: string;
  id: string;
  changes: CellChange[];
}

const batchKey = (p: Partition) => `wb.grid.batch.${partKey(p)}`;

function loadBatch(p: Partition): SentBatch | null {
  try {
    const b = JSON.parse(localStorage.getItem(batchKey(p)) ?? 'null') as SentBatch | null;
    return b && typeof b.id === 'string' && typeof b.client === 'string' && Array.isArray(b.changes) ? b : null;
  } catch {
    return null;
  }
}

function saveBatch(p: Partition, b: SentBatch | null): void {
  try {
    if (b) setItem(batchKey(p), JSON.stringify(b));
    else localStorage.removeItem(batchKey(p));
  } catch {
    // Without it a reload resends under a new id: as before ids existed.
  }
}

const newBatchId = () => `b_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

/** Drops `sent` from a shift's stored queue, edit by edit: a newer edit of
 * the same cell queued after them stays. */
function forgetSent(p: Partition, sent: CellChange[]): void {
  const left = [...sent];
  saveOutbox(
    p,
    loadOutbox(p).filter((ch) => {
      const i = left.findIndex((s) => sameEdit(s, ch));
      if (i < 0) return true;
      left.splice(i, 1);
      return false;
    }),
  );
}

// The shifts last opened here, as the Worker had them, so that they still open
// without network: the last few opened, and the day's other postes (fetched
// ahead, see `prefetchNeighbours`). One entry each, so a poll that brings a
// cell rewrites one shift, not all of them; `SNAPSHOT_INDEX` lists them,
// newest first.
const SNAPSHOT_KEY = 'wb.grid.snapshot'; // before there were several: one shift
const SNAPSHOT_PREFIX = 'wb.grid.snapshot.';
const SNAPSHOT_INDEX = 'wb.grid.snapshots';
const SNAPSHOT_KEEP = 6;
// All the snapshots together, in characters (the origin's storage is about
// 5 M): the edits waiting to be sent must always have room next to them.
const SNAPSHOT_BUDGET = 1_500_000;

interface Snapshot {
  part: string;
  templateId: number;
  seq: number;
  cells: CellChange[];
  /** Stored snapshots only: the styles their cells point at (lib/snapshotStyles.ts). */
  styles?: unknown[];
  /** When it was taken (ms): a neighbour is fetched again once it is old. */
  at?: number;
}

function snapshotIndex(): string[] {
  try {
    const list = JSON.parse(localStorage.getItem(SNAPSHOT_INDEX) ?? '[]') as unknown;
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

/** Drops the oldest snapshot; false when there is none left. */
function evictOldestSnapshot(): boolean {
  const index = snapshotIndex();
  const oldest = index.pop();
  if (oldest === undefined) return false;
  try {
    localStorage.removeItem(SNAPSHOT_PREFIX + oldest);
    localStorage.setItem(SNAPSHOT_INDEX, JSON.stringify(index));
  } catch {
    // The entry is gone, which is what matters here.
  }
  return true;
}

function loadSnapshot(p: Partition): Snapshot | null {
  try {
    const s = JSON.parse(localStorage.getItem(SNAPSHOT_PREFIX + partKey(p)) ?? 'null') as Snapshot | null;
    if (s && s.part === partKey(p)) return { ...s, cells: unpackStyles(s.cells, s.styles) };
    const old = JSON.parse(localStorage.getItem(SNAPSHOT_KEY) ?? 'null') as Snapshot | null;
    return old && old.part === partKey(p) ? old : null;
  } catch {
    return null;
  }
}

function saveSnapshot(s: Snapshot): void {
  const entry: Snapshot = { ...s, ...packStyles(s.cells), at: s.at ?? Date.now() };
  const write = (): boolean => {
    try {
      localStorage.setItem(SNAPSHOT_PREFIX + s.part, JSON.stringify(entry));
      return true;
    } catch {
      return false;
    }
  };
  const index = [s.part, ...snapshotIndex().filter((k) => k !== s.part)];
  // Oldest out, and the full storage gets the same treatment before giving up:
  // only the offline opening of that shift is lost, never an edit.
  const evict = (k: string) => {
    try {
      localStorage.removeItem(SNAPSHOT_PREFIX + k);
    } catch {
      // nothing to do
    }
  };
  while (index.length > SNAPSHOT_KEEP) evict(index.pop() as string);
  while (!write() && index.length > 1) evict(index.pop() as string);
  // Over the budget: the oldest go, never the one just written.
  const size = (k: string) => {
    try {
      return localStorage.getItem(SNAPSHOT_PREFIX + k)?.length ?? 0;
    } catch {
      return 0;
    }
  };
  let total = index.reduce((n, k) => n + size(k), 0);
  while (total > SNAPSHOT_BUDGET && index.length > 1) {
    const last = index.pop() as string;
    total -= size(last);
    evict(last);
  }
  try {
    localStorage.setItem(SNAPSHOT_INDEX, JSON.stringify(index));
    localStorage.removeItem(SNAPSHOT_KEY);
  } catch {
    // Same as the outbox.
  }
}

const POSTES = ['A', 'B', 'C', 'D'];
// A neighbour read ahead is read again once it is this old.
const NEIGHBOUR_FRESH_MS = 10 * 60_000;

/** Everything stored for a shift, page by page. Only looks: a shift nobody
 * wrote in yet stays unstarted (`templateId` null, `latest` = the template it
 * would start from); its first write starts it (`flush`). `low`: a read ahead. */
async function fetchDoc(
  p: Partition,
  low = false,
): Promise<{ templateId: number | null; latest: number | null; since: number; cells: Map<string, ServerCell> }> {
  let templateId: number | null = null;
  let latest: number | null = null;
  let since = 0;
  const cells = new Map<string, ServerCell>();
  for (;;) {
    const r = await fetch(`${API_BASE}/api/grid/doc?${qs(p, `&since=${since}&peek=1`)}`, low ? { priority: 'low' } : undefined);
    if (!r.ok) throw new HttpError(r.status);
    const page = (await r.json()) as DocPage;
    templateId = page.template_id;
    latest = page.latest_template_id ?? null;
    for (const ch of page.changes) cells.set(keyOf(ch), { sheet: ch.sheet, cell: ch.cell, c: ch.c, seq: ch.seq });
    since = page.seq;
    if (!page.more) break;
  }
  return { templateId, latest, since, cells };
}

// One id per page load: pending writes live in this page's memory.
const CLIENT = `c_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

class SharedGrid {
  private frame: HTMLIFrameElement | null = null;
  private frameReady = false;
  private connected = false;
  // False while another tab covers the frame: nothing to read there meanwhile.
  private visible = true;
  // The shift asked for, and the one the frame is showing (they differ while
  // a switch is under way: edits still arriving belong to the old one).
  private wanted: Partition | null = null;
  private shown: Partition | null = null;
  // Bumped by every load: replies to requests made before it are stale.
  private loadToken = 0;
  private initial: ServerCell[] = [];
  // The shift's date and poste in the template's named cells (lib/shiftContext.ts).
  private context: CellChange[] = [];
  private cursor = 0;
  // The shown shift's cells as the Worker has them up to `cursor`.
  private server = new Map<string, ServerCell>();
  private openedOffline = false;
  private pollFailed = false;
  // Per cell: Infinity while our write is unsent or in flight, then its seq.
  private own = new Map<string, number>();
  // Peer writes skipped because ours was in flight, kept until our ack says
  // which one the Worker ordered last.
  private deferred = new Map<string, StoredChange>();
  // Unsent edits by cell, oldest first.
  private outbox = new Map<string, CellChange>();
  // What the frame shows on top of the template, by "Sheet!A1": every cell the
  // frame was sent (`apply`) or edited here (`queue`), as GridCraft shares it.
  private view = new Map<string, unknown>();
  // The batch on its way, or sent and not answered: it is sent again as it is
  // (same id) until the Worker answers, and before anything newer.
  private inflight: CellChange[] = [];
  private inflightId = '';
  private inflightClient = CLIENT;
  // Edits the Worker refused (see `heldKey`), for the shown shift.
  private held: CellChange[] = [];
  private flushing = false;
  private attempts = 0;
  private loadAttempts = 0;
  private lastActivity = 0;
  private pollDelay = POLL_MS;
  private pollTimer: ReturnType<typeof setTimeout> | undefined;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private loadTimer: ReturnType<typeof setTimeout> | undefined;
  private listeners = new Set<() => void>();
  private snap: GridSnapshot = {
    status: SYNC_ENABLED ? 'loading' : 'disabled',
    pending: 0,
    templateId: null,
    error: null,
    rev: 0,
    held: 0,
    opened: false,
    blocked: null,
  };
  private fileName = 'classeur.xlsx';
  private theme: GridTheme = 'system';

  /** Starts listening; paired with `dispose` (both safe to repeat, as React's
   * StrictMode runs effects twice in development). */
  connect(): void {
    if (this.connected) return;
    this.connected = true;
    window.addEventListener('message', this.onMessage);
    document.addEventListener('visibilitychange', this.onVisibility);
    window.addEventListener('online', this.onOnline);
    // Back on the tab after a shift failed to open: try it again.
    if (this.wanted && !this.pendingOpen && this.snap.status !== 'loading' && (!this.shown || partKey(this.shown) !== partKey(this.wanted))) {
      void this.load(this.wanted);
    } else if (this.shown && !this.pendingOpen) this.schedulePoll(0);
  }

  /** Stops polling and listening. Edits already queued keep going to the
   * Worker: they are this device's, whichever tab is showing. */
  dispose(): void {
    if (!this.connected) return;
    this.connected = false;
    window.removeEventListener('message', this.onMessage);
    document.removeEventListener('visibilitychange', this.onVisibility);
    window.removeEventListener('online', this.onOnline);
    clearTimeout(this.pollTimer);
    clearTimeout(this.loadTimer);
    if (this.shown) saveOutbox(this.shown, this.pendingEdits());
  }

  // --- React glue ------------------------------------------------------------

  subscribe = (l: () => void): (() => void) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };

  getSnapshot = (): GridSnapshot => this.snap;

  private set(patch: Partial<GridSnapshot>): void {
    const opened = !!this.shown && !!this.wanted && !this.pendingOpen && partKey(this.shown) === partKey(this.wanted);
    this.snap = { ...this.snap, ...patch, pending: this.outbox.size + this.inflight.length, held: this.held.length, opened };
    this.listeners.forEach((l) => l());
  }

  /** Whether the workbook is on screen: hidden behind another tab it stops reading the Worker. */
  get isVisible(): boolean {
    return this.visible;
  }

  /** The frame is on screen or not. Off screen, polling pauses (edits still
   * go out); back on screen, it resumes at once and the frame takes focus. */
  setVisible(visible: boolean): void {
    if (visible === this.visible) return;
    this.visible = visible;
    // `isVisible` decides where the shift's cells are read from (lib/shiftCells.ts).
    this.set({});
    if (!visible) {
      clearTimeout(this.pollTimer);
      return;
    }
    if (this.shown && !this.pendingOpen) {
      this.focusFrame();
      this.schedulePoll(0);
    }
  }

  // Without focus, the first tap in the frame only focuses it and the edit
  // the operator meant is lost. eframe listens on its canvas, so that's what
  // takes focus (same origin).
  private focusFrame(): void {
    this.frame?.focus();
    this.frame?.contentWindow?.focus();
    this.frame?.contentDocument?.querySelector('canvas')?.focus();
  }

  attach(frame: HTMLIFrameElement | null): void {
    if (frame === this.frame) return;
    this.frame = frame;
    this.frameReady = false;
  }

  private pendingEdits(): CellChange[] {
    return [...this.inflight, ...this.outbox.values()];
  }

  // --- Opening a shift -------------------------------------------------------

  open(p: Partition | null, fileName: string): void {
    this.fileName = fileName;
    if (p && this.wanted && partKey(p) === partKey(this.wanted)) return;
    this.wanted = p;
    this.loadAttempts = 0;
    if (p) void this.load(p);
  }

  /** Re-reads the shift, e.g. after it was moved to another template. */
  reload(): void {
    if (this.wanted) void this.load(this.wanted);
  }

  /** Tries again now a shift that didn't open (the operator's « Réessayer »). */
  retryOpen(): void {
    if (!this.wanted) return;
    this.loadAttempts = 0;
    void this.load(this.wanted);
  }

  /** Sends again the edits the Worker refused (it may be a Worker that was
   * being updated), after anything newer. Refused again, they come back held. */
  retryHeld(): void {
    const p = this.shown;
    if (!p || !this.held.length) return;
    const onItsWay = new Set(this.inflight.map(keyOf));
    for (const ch of this.held) {
      const k = keyOf(ch);
      // Edited again since: the newer edit is the one that counts.
      if (this.outbox.has(k) || onItsWay.has(k)) continue;
      this.outbox.set(k, ch);
      this.own.set(k, Infinity);
    }
    this.held = [];
    saveHeld(p, []);
    saveOutbox(p, this.pendingEdits());
    this.set({});
    void this.flush();
  }

  /** Lets go of the refused edits: they stay on screen until the sheet is reloaded. */
  dropHeld(): void {
    const p = this.shown;
    if (!p) return;
    this.held = [];
    saveHeld(p, []);
    this.set({});
  }

  /** Keeps `changes` for `p` as refused (in storage, and here when `p` is on screen). */
  private hold(p: Partition, changes: CellChange[]): void {
    if (!changes.length) return;
    const shown = !!this.shown && partKey(this.shown) === partKey(p);
    const held = shown ? this.held : loadHeld(p);
    // An edit made since replaces the refused one: sending the old one again
    // later would put it over the new.
    const newer = new Set(shown ? this.outbox.keys() : loadOutbox(p).map(keyOf));
    changes = changes.filter((ch) => !newer.has(keyOf(ch)));
    if (!changes.length) return;
    const keys = new Set(changes.map(keyOf));
    const next = [...held.filter((ch) => !keys.has(keyOf(ch))), ...changes];
    saveHeld(p, next);
    if (shown) this.held = next;
  }

  private async load(p: Partition): Promise<void> {
    if (!SYNC_ENABLED) return;
    const token = ++this.loadToken;
    clearTimeout(this.pollTimer);
    clearTimeout(this.loadTimer);
    this.set({ status: 'loading', error: null, blocked: null });
    let templateId: number | null = null;
    let since = 0;
    let cells = new Map<string, ServerCell>();
    try {
      // Everything stored for the shift, page by page. One nobody wrote in yet
      // shows on the newest template, and isn't started until its first edit.
      let latest: number | null;
      ({ templateId, latest, since, cells } = await fetchDoc(p));
      if (token !== this.loadToken) return;
      templateId ??= latest;
      if (templateId === null) {
        this.set({ status: 'no-template', templateId: null });
        return;
      }
      this.openedOffline = false;
    } catch (e) {
      if (token !== this.loadToken) return;
      // No Worker: open what this device last saw of the shift, if anything.
      const saved = loadSnapshot(p);
      if (!saved) {
        this.loadFailed(p, e);
        return;
      }
      templateId = saved.templateId;
      since = saved.seq;
      for (const ch of saved.cells) cells.set(keyOf(ch), ch);
      this.openedOffline = true;
    }
    try {
      // Immutable per id: the service worker and the HTTP cache keep it.
      const t = await fetch(`${API_BASE}/api/grid/template?id=${templateId}`);
      if (!t.ok) throw new HttpError(t.status);
      const bytes = await t.arrayBuffer();
      const context = await shiftContext(bytes, p);
      if (token !== this.loadToken) return;
      this.context = context;
      this.loadAttempts = 0;
      this.cursor = since;
      this.server = cells;
      if (!this.openedOffline) saveSnapshot({ part: partKey(p), templateId, seq: since, cells: [...cells.values()] });
      this.initial = [...cells.values()];
      this.set({ templateId });
      this.pendingOpen = { p, bytes };
      this.sendOpen();
    } catch (e) {
      if (token === this.loadToken) this.loadFailed(p, e);
    }
  }

  // Templates already fetched ahead in this page, by id.
  private warmed = new Set<number>();

  /** The day's other postes, read ahead and kept: they then open without
   * network on this device even if nobody opened them here. Best effort, and
   * not on a data-saver connection. */
  private async prefetchNeighbours(p: Partition): Promise<void> {
    if ((navigator as { connection?: { saveData?: boolean } }).connection?.saveData) return;
    for (const poste of POSTES) {
      if (poste === p.poste) continue;
      if (!this.shown || this.shown.date !== p.date || !navigator.onLine) return;
      const q = { date: p.date, poste };
      const known = loadSnapshot(q);
      if (known && Date.now() - (known.at ?? 0) < NEIGHBOUR_FRESH_MS) continue;
      try {
        const { templateId, since, cells } = await fetchDoc(q, true);
        if (templateId === null) continue;
        saveSnapshot({ part: partKey(q), templateId, seq: since, cells: [...cells.values()] });
        if (!this.warmed.has(templateId)) {
          this.warmed.add(templateId);
          await (await fetch(`${API_BASE}/api/grid/template?id=${templateId}`, { priority: 'low' })).blob();
        }
      } catch {
        // Nothing lost: that poste opens from the network when it is asked for.
      }
    }
  }

  /** Says why the shift didn't open, and tries again: by itself after a
   * while, and as soon as the network is back. */
  private loadFailed(p: Partition, e: unknown): void {
    const down = navigator.onLine ? 'error' : 'offline';
    this.set({ status: down, error: String(e), blocked: down });
    clearTimeout(this.loadTimer);
    if (!this.connected) return;
    const delay = RETRY_MS[Math.min(this.loadAttempts++, RETRY_MS.length - 1)];
    this.loadTimer = setTimeout(() => {
      if (this.wanted && partKey(this.wanted) === partKey(p)) void this.load(p);
    }, delay);
  }

  private pendingOpen: { p: Partition; bytes: ArrayBuffer } | null = null;

  private sendOpen(): void {
    if (!this.frameReady || !this.pendingOpen) return;
    // A copy goes to the frame: if GridCraft restarts before it opened, the
    // template is sent again.
    const bytes = this.pendingOpen.bytes.slice(0);
    this.post({ type: 'gridcraft:open', name: this.fileName, bytes, shared: true }, [bytes]);
  }

  private onOpened(): void {
    const next = this.pendingOpen?.p;
    this.pendingOpen = null;
    if (!next) return;
    const sameShift = !!this.shown && partKey(this.shown) === partKey(next);
    // Whatever the previous shift still had to send stays on this device; a
    // batch of it still in flight is settled by `flush`.
    if (this.shown && !sameShift) {
      saveOutbox(this.shown, this.pendingEdits());
      this.inflight = [];
    }
    if (!sameShift) {
      // A batch this device sent and never saw answered (reload, lost reply):
      // it goes again as it was, under its id.
      const sent = loadBatch(next);
      this.inflight = sent?.changes ?? [];
      this.inflightId = sent?.id ?? '';
      this.inflightClient = sent?.client ?? CLIENT;
      this.held = loadHeld(next);
    }
    this.shown = next;
    this.own.clear();
    this.deferred.clear();
    // Edits made here while offline (or before a reload) go on top of what
    // the Worker has, and then on their way. Reopening the same shift with a
    // batch in flight: that batch is already on its way.
    const stored = loadOutbox(next);
    const inflight = [...this.inflight];
    this.outbox = new Map();
    for (const ch of stored) {
      const i = inflight.findIndex((s) => sameEdit(s, ch));
      if (i >= 0) inflight.splice(i, 1);
      else this.outbox.set(keyOf(ch), ch);
    }
    for (const k of [...this.outbox.keys(), ...this.inflight.map(keyOf)]) this.own.set(k, Infinity);
    const pending = this.pendingEdits();
    const pendingKeys = new Set(pending.map(keyOf));
    // A batch on its way may be one the Worker already stored (the answer was
    // lost) under a seq a peer's write has overtaken since: its ack must not
    // leave our value on screen over theirs. Held back like a peer write
    // skipped while ours was in flight, it is adopted when our seq is older.
    for (const ch of this.initial) {
      const k = keyOf(ch);
      if (ch.seq !== undefined && this.inflight.some((s) => keyOf(s) === k)) {
        this.deferred.set(k, { sheet: ch.sheet, cell: ch.cell, c: ch.c, seq: ch.seq, client: '' });
      }
    }
    const base = this.initial.filter((ch) => !pendingKeys.has(keyOf(ch)));
    this.initial = [];
    this.view = new Map();
    this.apply([...base, ...pending, ...this.context]);
    if (this.pendingSelect?.part === partKey(next)) {
      this.post({ type: 'gridcraft:select', range: this.pendingSelect.range });
      this.pendingSelect = null;
    }
    this.lastActivity = Date.now();
    this.set({ status: this.openedOffline ? 'offline' : 'ready', error: null, blocked: null });
    // Not when another tab is showing: the operator is typing there.
    if (this.visible) this.focusFrame();
    void this.flush();
    this.schedulePoll(this.openedOffline ? 0 : POLL_MS);
    // Once the shift is up: the day's other postes, for the day the network drops.
    if (!this.openedOffline) setTimeout(() => void this.prefetchNeighbours(next), 3_000);
  }

  // --- Frame messages --------------------------------------------------------

  /** The page's theme for GridCraft to follow (`light`, `dark` or `system`). */
  setTheme(mode: GridTheme): void {
    if (mode === this.theme) return;
    this.theme = mode;
    if (this.frameReady) this.post({ type: 'gridcraft:theme', mode });
  }

  private post(msg: unknown, transfer: Transferable[] = []): void {
    this.frame?.contentWindow?.postMessage(msg, window.location.origin, transfer);
  }

  private apply(changes: CellChange[]): void {
    if (!changes.length) return;
    this.post({ type: 'gridcraft:apply', changes });
    this.see(changes);
  }

  /** Cells now on screen: the view follows, and whoever reads it hears so. */
  private see(changes: CellChange[]): void {
    for (const ch of changes) this.view.set(keyOf(ch), ch.c);
    this.set({ rev: this.snap.rev + 1 });
  }

  // A range to select once `part` is the shift on screen (asked before it opened).
  private pendingSelect: { part: string; range: string } | null = null;

  /** Selects `range` ("Suivi!N47:AA47") in the frame and brings it into view: now when `p`
   * is the shift on screen, as soon as it opens otherwise (the bilan, from another tab). */
  select(p: Partition, range: string): void {
    if (!this.shown || this.pendingOpen || partKey(this.shown) !== partKey(p)) {
      this.pendingSelect = { part: partKey(p), range };
      return;
    }
    this.pendingSelect = null;
    this.post({ type: 'gridcraft:select', range });
    this.focusFrame();
  }

  /**
   * The cells `p` shows on top of its template, by "Sheet!A1" (GridCraft's
   * shared content, null for a cell emptied): the Suivi tab's bilan is computed
   * from them. Null when `p` isn't the shift on screen.
   */
  cells(p: Partition): ReadonlyMap<string, unknown> | null {
    if (!this.shown || this.pendingOpen || partKey(this.shown) !== partKey(p)) return null;
    return this.view;
  }

  private onMessage = (e: MessageEvent): void => {
    if (e.origin !== window.location.origin || !this.frame || e.source !== this.frame.contentWindow) return;
    const data = e.data as { type?: string; changes?: CellChange[]; name?: string; bytes?: ArrayBuffer; error?: string };
    switch (data?.type) {
      case 'gridcraft:ready':
        this.frameReady = true;
        // The frame took its theme from its URL, which may have changed since.
        this.post({ type: 'gridcraft:theme', mode: this.theme });
        if (this.pendingOpen) this.sendOpen();
        else if (this.shown) {
          // The frame (re)started under an open shift: show it again.
          const p = this.shown;
          this.wanted = null;
          this.open(p, this.fileName);
        }
        break;
      case 'gridcraft:opened':
        this.onOpened();
        break;
      case 'gridcraft:changes':
        if (this.shown && Array.isArray(data.changes)) this.queue(data.changes);
        break;
      case 'gridcraft:save':
        if (data.bytes) download(data.name ?? this.fileName, data.bytes);
        break;
      case 'gridcraft:failed':
        this.set({ status: 'error', error: data.error ?? 'GridCraft n’a pas démarré', blocked: 'error' });
        break;
    }
  };

  // --- Sending ---------------------------------------------------------------

  private queue(changes: CellChange[]): void {
    this.see(changes);
    // Typed again: the refused value of that cell is no longer the one to keep.
    if (this.held.length && this.shown) {
      const keys = new Set(changes.map(keyOf));
      const rest = this.held.filter((h) => !keys.has(keyOf(h)));
      if (rest.length !== this.held.length) {
        this.held = rest;
        saveHeld(this.shown, rest);
      }
    }
    for (const ch of changes) {
      const k = keyOf(ch);
      this.own.set(k, Infinity);
      // A newer edit of a cell already queued replaces it, at the back.
      this.outbox.delete(k);
      this.outbox.set(k, ch);
    }
    if (this.shown) saveOutbox(this.shown, this.pendingEdits());
    this.lastActivity = Date.now();
    // Someone is at work here: peers' edits matter again.
    if (this.pollDelay > POLL_MS) this.schedulePoll(POLL_MS);
    this.set({});
    void this.flush();
  }

  /** The next batch: whole cells, under the Worker's count and size limits. */
  private takeBatch(): CellChange[] {
    const batch: CellChange[] = [];
    let bytes = 0;
    for (const [k, ch] of this.outbox) {
      const size = JSON.stringify(ch).length;
      if (batch.length && (batch.length >= CHUNK || bytes + size > CHUNK_BYTES)) break;
      batch.push(ch);
      bytes += size;
      this.outbox.delete(k);
    }
    return batch;
  }

  private async flush(): Promise<void> {
    const p = this.shown;
    // A batch sent and not answered goes first, as it was.
    const resend = this.inflight.length > 0;
    if (!p || this.flushing || (this.outbox.size === 0 && !resend) || !navigator.onLine) {
      if (!navigator.onLine && (this.outbox.size || resend)) this.set({ status: 'offline' });
      return;
    }
    this.flushing = true;
    if (!resend) {
      this.inflight = this.takeBatch();
      this.inflightId = newBatchId();
      this.inflightClient = CLIENT;
    }
    const batch = this.inflight;
    const sent: SentBatch = { client: this.inflightClient, id: this.inflightId, changes: batch };
    saveBatch(p, sent);
    this.set({ status: 'syncing' });
    const stillShown = () => !!this.shown && partKey(this.shown) === partKey(p);
    let retry = false;
    try {
      const r = await fetch(`${API_BASE}/api/grid/doc?${qs(p)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // The template on screen: the one a shift nobody wrote in yet starts on.
        body: JSON.stringify({ client: sent.client, batch: sent.id, template_id: this.snap.templateId, changes: batch }),
      });
      if (!r.ok) throw new HttpError(r.status);
      const { seqs } = (await r.json()) as { seqs: (number | null)[] };
      saveBatch(p, null);
      const refusedCells = batch.filter((_, i) => seqs[i] === null || seqs[i] === undefined);
      if (stillShown()) {
        this.inflight = [];
        const adopt: CellChange[] = [];
        const lost: CellChange[] = [];
        batch.forEach((ch, i) => {
          const k = keyOf(ch);
          const seq = seqs[i];
          // Edited again since: that newer write is still ours to send.
          if (this.outbox.has(k)) return;
          // A cell the Worker refused is no longer ours: the next peer write wins.
          this.own.set(k, seq ?? 0);
          if (seq === null || seq === undefined) lost.push(ch);
          const peer = this.deferred.get(k);
          if (peer) {
            this.deferred.delete(k);
            if (peer.seq > (seq ?? 0)) adopt.push(peer);
          }
        });
        this.apply(adopt);
        this.hold(p, lost);
        saveOutbox(p, this.pendingEdits());
        this.set({ status: 'ready', error: null });
      } else {
        // The frame moved to another shift meanwhile; that shift's stored
        // queue still lists these edits, which are now on the Worker.
        forgetSent(p, batch);
        this.hold(p, refusedCells);
        this.set({ status: 'ready', error: null });
      }
      this.attempts = 0;
    } catch (e) {
      const dropped = refused(e);
      if (dropped) {
        // Sending this batch again would be refused again, and hold every
        // later edit behind it: it is kept apart, on this device, for the
        // operator to send again or let go (see `retryHeld`).
        saveBatch(p, null);
        if (stillShown()) {
          this.inflight = [];
          for (const ch of batch) {
            const k = keyOf(ch);
            if (this.outbox.has(k)) continue;
            this.own.delete(k);
            const peer = this.deferred.get(k);
            if (peer) {
              this.deferred.delete(k);
              this.apply([peer]);
            }
          }
          this.hold(p, batch.filter((ch) => !this.outbox.has(keyOf(ch))));
          saveOutbox(p, this.pendingEdits());
        } else {
          forgetSent(p, batch);
          this.hold(p, batch);
        }
        this.attempts = 0;
        this.set({ status: 'ready', error: null });
      } else {
        // Same batch, same id, next time: if the Worker did get it, it says so.
        this.attempts++;
        retry = true;
        this.set({ status: navigator.onLine ? 'error' : 'offline', error: String(e) });
      }
    } finally {
      this.flushing = false;
    }
    if (retry) {
      clearTimeout(this.retryTimer);
      this.retryTimer = setTimeout(() => void this.flush(), RETRY_MS[Math.min(this.attempts - 1, RETRY_MS.length - 1)]);
    } else if (this.outbox.size || this.inflight.length) {
      void this.flush();
    }
  }

  // --- Receiving -------------------------------------------------------------

  private schedulePoll(ms: number): void {
    clearTimeout(this.pollTimer);
    if (!this.connected || !this.visible || document.visibilityState === 'hidden') return;
    this.pollDelay = ms;
    this.pollTimer = setTimeout(() => void this.poll(), ms);
  }

  private async poll(): Promise<void> {
    const p = this.shown;
    const token = this.loadToken;
    // A frame not ready yet is about to reopen the shift, and that load polls.
    if (!p || this.pendingOpen || !this.frameReady) return;
    try {
      // `peek`: looking for a peer's edits doesn't start a shift.
      const r = await fetch(`${API_BASE}/api/grid/doc?${qs(p, `&since=${this.cursor}&peek=1`)}`);
      if (!r.ok) throw new HttpError(r.status);
      const page = (await r.json()) as DocPage;
      // A load started meanwhile (another shift, or this one again): this
      // reply describes what the frame no longer shows, and the load polls anew.
      if (token !== this.loadToken || this.pendingOpen || !this.shown || partKey(this.shown) !== partKey(p)) return;
      // Someone moved the shift to another template: start over on it.
      if (page.template_id !== null && page.template_id !== this.snap.templateId) {
        this.wanted = null;
        this.open(p, this.fileName);
        return;
      }
      const adopt: CellChange[] = [];
      for (const ch of page.changes) {
        const k = keyOf(ch);
        this.server.set(k, { sheet: ch.sheet, cell: ch.cell, c: ch.c, seq: ch.seq });
        const mine = this.own.get(k);
        if (mine === Infinity) {
          this.deferred.set(k, ch);
          continue;
        }
        // Our own write already shown here, or a peer's older than ours. One of
        // ours this frame hasn't seen (sent before the shift was reopened) is
        // adopted like a peer's.
        if (mine !== undefined && mine >= ch.seq) continue;
        adopt.push({ sheet: ch.sheet, cell: ch.cell, c: ch.c });
      }
      this.cursor = Math.max(this.cursor, page.seq);
      if (page.changes.length) {
        saveSnapshot({ part: partKey(p), templateId: this.snap.templateId ?? 0, seq: this.cursor, cells: [...this.server.values()] });
      }
      if (adopt.length) this.lastActivity = Date.now();
      if (adopt.length && this.held.length) {
        // A peer's write now shows where we had a refused one: that one is stale.
        const taken = new Set(adopt.map(keyOf));
        const rest = this.held.filter((h) => !taken.has(keyOf(h)));
        if (rest.length !== this.held.length) {
          this.held = rest;
          saveHeld(p, rest);
        }
      }
      this.apply(adopt);
      // Reachable again. A sending error stays until the next send settles it.
      if ((this.pollFailed || this.openedOffline) && !this.flushing && this.outbox.size === 0) {
        this.set({ status: 'ready', error: null });
      }
      this.pollFailed = false;
      this.openedOffline = false;
      const idle = Date.now() - this.lastActivity > IDLE_AFTER_MS;
      this.schedulePoll(page.more ? 0 : idle ? POLL_IDLE_MS : POLL_MS);
    } catch {
      if (token !== this.loadToken) return;
      this.pollFailed = true;
      this.set({ status: navigator.onLine ? 'error' : 'offline' });
      this.schedulePoll(POLL_ERROR_MS);
    }
  }

  private onVisibility = (): void => {
    if (document.visibilityState === 'visible') this.schedulePoll(0);
    else clearTimeout(this.pollTimer);
  };

  private onOnline = (): void => {
    // A shift that couldn't open (no snapshot of it here) gets another go.
    if (this.wanted && !this.pendingOpen && (!this.shown || partKey(this.shown) !== partKey(this.wanted))) {
      void this.load(this.wanted);
      return;
    }
    void this.flush();
    this.schedulePoll(0);
  };
}

/** The page's one shared-workbook controller. */
export const sharedGrid = new SharedGrid();

/** Fetches GridCraft's files and the newest template before the tab is first
 * opened, so the service worker (or the HTTP cache) already holds them: about
 * 7 Mo, once per device. Best effort, and not on a data-saver connection. */
export async function prefetchGridcraft(): Promise<void> {
  if ((navigator as { connection?: { saveData?: boolean } }).connection?.saveData) return;
  try {
    const page = await fetch('/gridcraft/', { priority: 'low' });
    if (!page.ok) return;
    const html = await page.text();
    const files = new Set([...html.matchAll(/['"(]\.\/(gridcraft-web-[^'")]+)/g)].map((m) => `/gridcraft/${m[1]}`));
    for (const url of files) {
      const r = await fetch(url, { priority: 'low' });
      if (r.ok) await r.blob();
    }
    const [latest] = await listTemplates();
    if (latest) await (await fetch(`${API_BASE}/api/grid/template?id=${latest.id}`, { priority: 'low' })).blob();
  } catch {
    // Nothing lost: the files come when the tab opens.
  }
}

function download(name: string, bytes: ArrayBuffer): void {
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

// --- Templates -----------------------------------------------------------------

export interface TemplateInfo {
  id: number;
  name: string;
  size: number;
  created_at: number;
}

export async function listTemplates(): Promise<TemplateInfo[]> {
  const r = await fetch(`${API_BASE}/api/grid/templates`);
  if (!r.ok) throw new Error(`templates ${r.status}`);
  return ((await r.json()) as { data: TemplateInfo[] }).data;
}
