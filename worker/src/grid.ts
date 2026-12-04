// GridCraft shared workbooks: an uploaded .xlsx template, and per (date, poste)
// the cells edited on top of it. GridCraft reports each edit as cell changes
// and applies other devices' changes, so several tablets can fill the same
// shift's workbook at once; this module stores the changes and hands each
// device the ones it hasn't seen.
//
//   GET  /api/grid/templates                  → { data: [{ id, name, size, created_at }] } newest first
//   POST /api/grid/templates?name=…           ← the .xlsx bytes → { id }
//   GET  /api/grid/template?id=…              → the .xlsx bytes (immutable, cached for good)
//   GET  /api/grid/doc?date&poste[&since=n]   → { template_id, seq, changes }
//        …&peek=1: a shift nobody wrote in yet stays so (template_id null, latest_template_id = the one it would start from)
//   POST /api/grid/doc?date&poste             ← { client, batch?, template_id?, changes } → { seqs } (null: cell refused)
//        …a batch already stored under the same client + batch answers with the same seqs, unwritten
//        …the first write of a shift starts it, on template_id (the one the device shows) or else the newest
//   PUT  /api/grid/doc/template?date&poste    ← { template_id } → { template_id }

export interface GridEnv {
  DB: D1Database;
}

type Cors = Record<string, string>;

export const GRID_METHODS = 'GET, POST, PUT, OPTIONS';

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const POSTE_RE = /^[ABCD]$/;
const CELL_RE = /^[A-Z]{1,3}[1-9]\d{0,6}$/;
// D1 holds a value up to 2 000 000 bytes; a template is one value.
const MAX_TEMPLATE_BYTES = 1_900_000;
// Templates are never deleted (a shift keeps the one it started from), so the
// table only grows: an upload past this is refused.
const MAX_TEMPLATES = 30;
// A batch is what one edit changed: typing is a cell, a sort or a fill can be
// thousands. Past this the client splits it.
export const MAX_CHANGES = 5_000;
const MAX_BODY_BYTES = 4 * 1024 * 1024;
const MAX_CONTENT_BYTES = 32 * 1024;
// One reply's worth of changes when catching up; the client asks again.
const PAGE = 5_000;

interface Change {
  sheet: string;
  cell: string;
  c: unknown;
}

function json(data: unknown, cors: Cors, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', ...cors } });
}

function partition(url: URL): { date: string; poste: string } | null {
  const date = url.searchParams.get('date') ?? '';
  const poste = url.searchParams.get('poste') ?? '';
  return ISO_DATE_RE.test(date) && POSTE_RE.test(poste) ? { date, poste } : null;
}

async function readJson(request: Request): Promise<unknown> {
  const len = Number(request.headers.get('Content-Length') ?? 0);
  if (len > MAX_BODY_BYTES) return undefined;
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

export interface Partition {
  date: string;
  poste: string;
}

/** A stored cell write, in the order every device applies them (`seq`). */
export interface StoredChange {
  sheet: string;
  cell: string;
  c: unknown;
  seq: number;
  client: string;
}

export async function latestTemplateId(env: GridEnv): Promise<number | null> {
  const row = await env.DB.prepare('SELECT id FROM grid_templates ORDER BY id DESC LIMIT 1').first<{ id: number }>();
  return row?.id ?? null;
}

async function listTemplates(env: GridEnv, cors: Cors): Promise<Response> {
  const { results } = await env.DB.prepare(
    'SELECT id, name, size, created_at FROM grid_templates ORDER BY id DESC LIMIT 50',
  ).all();
  return json({ data: results }, cors);
}

async function uploadTemplate(request: Request, url: URL, env: GridEnv, cors: Cors): Promise<Response> {
  const name = (url.searchParams.get('name') ?? '').trim().slice(0, 200) || 'modele.xlsx';
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.byteLength === 0) return json({ error: 'empty' }, cors, 400);
  if (bytes.byteLength > MAX_TEMPLATE_BYTES) return json({ error: 'template_too_large', max: MAX_TEMPLATE_BYTES }, cors, 413);
  // An .xlsx is a zip: refuse anything else before it becomes every new shift's workbook.
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) return json({ error: 'not_xlsx' }, cors, 400);
  const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM grid_templates').first<{ n: number }>();
  if ((count?.n ?? 0) >= MAX_TEMPLATES) return json({ error: 'too_many_templates', max: MAX_TEMPLATES }, cors, 409);
  const row = await env.DB.prepare(
    'INSERT INTO grid_templates (name, bytes, size, created_at) VALUES (?1, ?2, ?3, ?4) RETURNING id',
  )
    .bind(name, bytes, bytes.byteLength, Date.now())
    .first<{ id: number }>();
  return json({ id: row?.id ?? null }, cors);
}

async function getTemplate(url: URL, env: GridEnv, cors: Cors): Promise<Response> {
  const id = Number(url.searchParams.get('id'));
  if (!Number.isInteger(id) || id <= 0) return json({ error: 'invalid_params' }, cors, 400);
  const row = await env.DB.prepare('SELECT name, bytes FROM grid_templates WHERE id = ?1')
    .bind(id)
    .first<{ name: string; bytes: ArrayBuffer | number[] }>();
  if (!row) return json({ error: 'not_found' }, cors, 404);
  const body = row.bytes instanceof ArrayBuffer ? row.bytes : new Uint8Array(row.bytes);
  return new Response(body, {
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      // A template id never changes content: uploading makes a new id.
      'Cache-Control': 'public, max-age=31536000, immutable',
      'X-Template-Name': encodeURIComponent(row.name),
      'Access-Control-Expose-Headers': 'X-Template-Name',
      ...cors,
    },
  });
}

/** The template a shift's workbook was started from, or null before its first open. */
export async function docTemplateId(env: GridEnv, p: Partition): Promise<number | null> {
  const doc = await env.DB.prepare('SELECT template_id FROM grid_docs WHERE date = ?1 AND poste = ?2')
    .bind(p.date, p.poste)
    .first<{ template_id: number }>();
  return doc?.template_id ?? null;
}

/** Pins a shift to `templateId` unless it already has one; returns the one it has. */
export async function pinDoc(env: GridEnv, p: Partition, templateId: number): Promise<number> {
  // `OR IGNORE` because two tablets can open it at once.
  await env.DB.prepare('INSERT OR IGNORE INTO grid_docs (date, poste, template_id, created_at) VALUES (?1, ?2, ?3, ?4)')
    .bind(p.date, p.poste, templateId, Date.now())
    .run();
  return (await docTemplateId(env, p)) ?? templateId;
}

/** One page of a shift's writes after `since`, oldest first. */
export async function changesSince(
  env: GridEnv,
  p: Partition,
  since: number,
): Promise<{ seq: number; changes: StoredChange[]; more: boolean }> {
  const { results } = await env.DB.prepare(
    `SELECT sheet, cell, content, seq, client FROM grid_cells
     WHERE date = ?1 AND poste = ?2 AND seq > ?3 ORDER BY seq LIMIT ${PAGE}`,
  )
    .bind(p.date, p.poste, since)
    .all<{ sheet: string; cell: string; content: string | null; seq: number; client: string }>();
  const changes = results.map((r) => ({
    sheet: r.sheet,
    cell: r.cell,
    c: r.content === null ? null : JSON.parse(r.content),
    seq: r.seq,
    client: r.client,
  }));
  const seq = changes.length ? changes[changes.length - 1].seq : since;
  return { seq, changes, more: changes.length === PAGE };
}

async function getDoc(url: URL, env: GridEnv, cors: Cors): Promise<Response> {
  const p = partition(url);
  if (!p) return json({ error: 'invalid_params' }, cors, 400);
  const since = Math.max(0, Number(url.searchParams.get('since') ?? 0) || 0);

  let templateId = await docTemplateId(env, p);
  // A look at a shift doesn't start it: the app shows a shift nobody wrote in
  // yet on the newest template, and its first write starts it (postDoc). A
  // shift browsed past and never filled leaves nothing behind.
  if (templateId === null && url.searchParams.get('peek') === '1') {
    return json({ template_id: null, latest_template_id: await latestTemplateId(env), seq: 0, changes: [] }, cors);
  }
  if (templateId === null) {
    // First open of this shift's workbook: it starts from the newest template
    // and keeps it.
    const latest = await latestTemplateId(env);
    if (latest === null) return json({ template_id: null, seq: 0, changes: [] }, cors);
    templateId = await pinDoc(env, p, latest);
  }
  const page = await changesSince(env, p, since);
  return json({ template_id: templateId, ...page }, cors);
}

const CONTENT_KEYS = new Set(['f', 'a', 'v', 's']);

/** The change as stored (its content JSON, null for an emptied cell), or
 * undefined when it isn't one GridCraft could have sent. */
function storedContent(x: unknown): string | null | undefined {
  if (!x || typeof x !== 'object') return undefined;
  const { sheet, cell, c } = x as Change;
  if (typeof sheet !== 'string' || sheet.length === 0 || sheet.length > 64) return undefined;
  if (typeof cell !== 'string' || !CELL_RE.test(cell)) return undefined;
  if (c === null || c === undefined) return null;
  // Every device replays what is stored here: a content GridCraft can't read
  // must not reach them.
  if (typeof c !== 'object' || Array.isArray(c) || !Object.keys(c).every((k) => CONTENT_KEYS.has(k))) return undefined;
  const content = JSON.stringify(c);
  return content.length > MAX_CONTENT_BYTES ? undefined : content;
}

// How long a batch id is remembered: longer than any retry a device makes.
const BATCH_KEEP_MS = 7 * 24 * 3600 * 1000;

/** The seqs a stored batch got: its cells were written one after the other in
 * one transaction, each taking the next number after `base`, and a cell
 * refused took none. */
function replaySeqs(changes: unknown[], base: number): (number | null)[] {
  let n = 0;
  return changes.map((ch) => (storedContent(ch) === undefined ? null : base + ++n));
}

async function postDoc(request: Request, url: URL, env: GridEnv, cors: Cors): Promise<Response> {
  const p = partition(url);
  if (!p) return json({ error: 'invalid_params' }, cors, 400);
  const body = (await readJson(request)) as { client?: unknown; batch?: unknown; template_id?: unknown; changes?: unknown } | undefined;
  if (!body || typeof body.client !== 'string' || !Array.isArray(body.changes)) {
    return json({ error: 'expected_client_and_changes' }, cors, 400);
  }
  if (body.changes.length > MAX_CHANGES) return json({ error: 'too_many_changes', max: MAX_CHANGES }, cors, 413);
  const client = body.client.slice(0, 64);
  // A batch id (optional: older clients send none) makes the write idempotent:
  // sending the same batch again, because the answer never arrived, gives the
  // same answer instead of writing the cells a second time.
  const batch = typeof body.batch === 'string' && body.batch.length > 0 ? body.batch.slice(0, 64) : null;
  const changes = body.changes;
  const seen = async (): Promise<Response | null> => {
    if (!batch) return null;
    const row = await env.DB.prepare('SELECT base FROM grid_batches WHERE client = ?1 AND batch = ?2 AND date = ?3 AND poste = ?4')
      .bind(client, batch, p.date, p.poste)
      .first<{ base: number }>();
    return row ? json({ seqs: replaySeqs(changes, row.base), replayed: true }, cors) : null;
  };
  const known = await seen();
  if (known) return known;
  // The batch's record goes in the same transaction as its cells and comes
  // first: a batch id already taken fails the whole batch, nothing written.
  const claim = batch
    ? env.DB.prepare(
        `INSERT INTO grid_batches (client, batch, date, poste, base, created_at)
         VALUES (?1, ?2, ?3, ?4, (SELECT COALESCE(MAX(seq), 0) FROM grid_cells WHERE date = ?3 AND poste = ?4), ?5)`,
      ).bind(client, batch, p.date, p.poste, Date.now())
    : undefined;
  // The first write of a shift starts it, on the template the device shows it
  // with (the newest when it names none, or one that doesn't exist). Same
  // transaction: a batch refused whole starts nothing; a shift already started
  // keeps its template.
  const shown = Number(body.template_id);
  const start = env.DB.prepare(
    `INSERT OR IGNORE INTO grid_docs (date, poste, template_id, created_at)
     SELECT ?1, ?2, COALESCE((SELECT id FROM grid_templates WHERE id = ?3), (SELECT MAX(id) FROM grid_templates)), ?4
     WHERE EXISTS (SELECT 1 FROM grid_templates)`,
  ).bind(p.date, p.poste, Number.isInteger(shown) && shown > 0 ? shown : null, Date.now());
  let seqs: (number | null)[];
  try {
    seqs = await storeChanges(env, p, client, changes, claim ? [claim, start] : [start]);
  } catch (e) {
    // The same batch got in between (a retry while the first try was still
    // running): that one wrote it, this one wrote nothing.
    const again = await seen();
    if (again) return again;
    throw e;
  }
  // Now and then, forget old batch ids (a lost clean-up only leaves rows behind).
  if (batch && Math.random() < 0.05) {
    await env.DB.prepare('DELETE FROM grid_batches WHERE created_at < ?1').bind(Date.now() - BATCH_KEEP_MS).run().catch(() => {});
  }
  return json({ seqs }, cors);
}

/** Stores one batch of cell writes (at most MAX_CHANGES); each one's seq, null
 * for a cell refused. */
export async function storeChanges(
  env: GridEnv,
  p: Partition,
  client: string,
  changes: unknown[],
  // Run first, in the same transaction (one failing makes the whole batch fail).
  before: D1PreparedStatement[] = [],
): Promise<(number | null)[]> {
  const now = Date.now();
  // One statement per cell, in one batch: D1 runs a batch as a transaction and
  // writers one at a time, so each statement's MAX(seq)+1 is a fresh, strictly
  // increasing number — the order every device will apply these writes in.
  const stmt = env.DB.prepare(
    `INSERT INTO grid_cells (date, poste, sheet, cell, content, seq, client, updated_at)
     VALUES (?1, ?2, ?3, ?4, ?5,
       (SELECT COALESCE(MAX(seq), 0) + 1 FROM grid_cells WHERE date = ?1 AND poste = ?2), ?6, ?7)
     ON CONFLICT (date, poste, sheet, cell) DO UPDATE SET
       content = excluded.content, seq = excluded.seq, client = excluded.client, updated_at = excluded.updated_at
     RETURNING seq`,
  );
  // A cell refused gets a null seq and the others are stored: one bad cell
  // never holds back the rest of an edit.
  const statements: D1PreparedStatement[] = [];
  const at: number[] = [];
  changes.forEach((ch, i) => {
    const content = storedContent(ch);
    if (content === undefined) return;
    const { sheet, cell } = ch as Change;
    statements.push(stmt.bind(p.date, p.poste, sheet, cell, content, client, now));
    at.push(i);
  });
  const seqs: (number | null)[] = changes.map(() => null);
  if (statements.length) {
    const results = await env.DB.batch<{ seq: number }>([...before, ...statements]);
    const first = before.length;
    at.forEach((i, j) => (seqs[i] = results[first + j].results[0]?.seq ?? null));
  }
  return seqs;
}

/** A stored template: its name and bytes. */
export async function templateFile(env: GridEnv, id: number): Promise<{ name: string; bytes: Uint8Array } | null> {
  const row = await env.DB.prepare('SELECT name, bytes FROM grid_templates WHERE id = ?1')
    .bind(id)
    .first<{ name: string; bytes: ArrayBuffer | number[] }>();
  if (!row) return null;
  return { name: row.name, bytes: new Uint8Array(row.bytes) };
}

/** The shifts opened between two days (YYYY-MM-DD, both included), newest first. */
export async function listDocs(
  env: GridEnv,
  from: string,
  to: string,
): Promise<{ date: string; poste: string; template_id: number; cells: number; updated_at: number | null }[]> {
  const { results } = await env.DB.prepare(
    `SELECT d.date, d.poste, d.template_id,
       (SELECT COUNT(*) FROM grid_cells c WHERE c.date = d.date AND c.poste = d.poste) AS cells,
       (SELECT MAX(updated_at) FROM grid_cells c WHERE c.date = d.date AND c.poste = d.poste) AS updated_at
     FROM grid_docs d WHERE d.date BETWEEN ?1 AND ?2 ORDER BY d.date DESC, d.poste LIMIT 200`,
  )
    .bind(from, to)
    .all<{ date: string; poste: string; template_id: number; cells: number; updated_at: number | null }>();
  return results;
}

async function putDocTemplate(request: Request, url: URL, env: GridEnv, cors: Cors): Promise<Response> {
  const p = partition(url);
  if (!p) return json({ error: 'invalid_params' }, cors, 400);
  const body = (await readJson(request)) as { template_id?: unknown } | undefined;
  const id = Number(body?.template_id);
  if (!Number.isInteger(id) || id <= 0) return json({ error: 'invalid_template_id' }, cors, 400);
  const exists = await env.DB.prepare('SELECT 1 AS ok FROM grid_templates WHERE id = ?1').bind(id).first();
  if (!exists) return json({ error: 'not_found' }, cors, 404);
  await env.DB.prepare(
    `INSERT INTO grid_docs (date, poste, template_id, created_at) VALUES (?1, ?2, ?3, ?4)
     ON CONFLICT (date, poste) DO UPDATE SET template_id = excluded.template_id`,
  )
    .bind(p.date, p.poste, id, Date.now())
    .run();
  return json({ template_id: id }, cors);
}

export async function handleGrid(request: Request, url: URL, env: GridEnv, cors: Cors): Promise<Response> {
  const route = `${request.method} ${url.pathname}`;
  switch (route) {
    case 'GET /api/grid/templates':
      return listTemplates(env, cors);
    case 'POST /api/grid/templates':
      return uploadTemplate(request, url, env, cors);
    case 'GET /api/grid/template':
      return getTemplate(url, env, cors);
    case 'GET /api/grid/doc':
      return getDoc(url, env, cors);
    case 'POST /api/grid/doc':
      return postDoc(request, url, env, cors);
    case 'PUT /api/grid/doc/template':
      return putDocTemplate(request, url, env, cors);
    default:
      return json({ error: url.pathname.startsWith('/api/grid/') ? 'method_not_allowed' : 'not_found' }, cors, 405);
  }
}
