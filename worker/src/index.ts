// Working Book API. One domain per route, each stored as a JSON blob keyed by
// its natural partition. The front owns conflict resolution (last-write-wins);
// the Worker is a thin persistence layer.

import { dropVanished, mergePMS230, parsePMS230, type PMS230Result, type PMS230Search } from '../../src/lib/pms230Parser';
import { buildICS, parsePoste } from './calendar';
import { GRID_METHODS, handleGrid } from './grid';
import { LINE_METHODS, handleLine } from './line';

export interface Env {
  DB: D1Database;
  ALLOWED_ORIGINS?: string;
  // Extra origins allowed to reach the ingest endpoint. The "Import direct"
  // extension runs inside the Infor portal, so its Origin is never the app's
  // own — see DEFAULT_INGEST_ORIGINS.
  INGEST_ORIGINS?: string;
  // "on" where the GridCraft shared workbooks are served, and the line's own
  // input (Loading, Unloading: line.ts). Dev only for now: like every route
  // here they have no auth, and they take the biggest writes.
  GRID?: string;
}

const MAX_BODY_BYTES = 512 * 1024;
// The report is the one partition that can legitimately run to a megabyte, and
// `trimReport` holds it there. 512 KB would have refused a write the storage
// itself accepts — D1 takes a value up to 2 000 000 bytes — so this route gets
// the ceiling that actually matters rather than one four times lower.
const SCHEDULES_MAX_BODY_BYTES = 2 * 1024 * 1024;
// A full Ctrl+A of an Operator Mashup page runs well past the 512 KB the JSON
// blobs are held to — the dump carries the whole page's chrome, not just the
// grid rows the parser keeps.
const INGEST_MAX_BODY_BYTES = 4 * 1024 * 1024;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const POSTE_RE = /^[ABCD]$/;
const SHIFT_RE = /^[MANR]$/;

const INGEST_PATH = '/api/schedules/ingest';
// Every Infor CloudSuite tenant lives under this domain, portal and embedded
// M3 host alike, and the extension may run from either.
const DEFAULT_INGEST_ORIGINS = '*.inforcloudsuite.com';

// Fichiers envoyés à Claude. The list, the upload and the delete answer the app;
// the bytes themselves only come back through UPLOAD_FILE_PATH, with the key.
const UPLOADS_PATH = '/api/uploads';
const UPLOAD_FILE_PATH = '/api/uploads/file';
// A whole logbook .xlsm, macros and all, with room to spare. The Worker holds
// the body in memory while it cuts it up, so this is also a memory bound.
const UPLOAD_MAX_BYTES = 25 * 1024 * 1024;
// Everything stored at once, well inside the 500 MB a D1 database gets — the
// files share it with the line's own data, which must never be the one refused.
const UPLOADS_MAX_TOTAL_BYTES = 200 * 1024 * 1024;
// Under the 2 000 000 bytes D1 takes in a single value.
const UPLOAD_CHUNK_BYTES = 1_000_000;
const UPLOAD_NAME_MAX = 200;
// The note rides in the query string; the app sends a longer one as a file.
const UPLOAD_NOTE_MAX = 1000;

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const origin = request.headers.get('Origin');
    const url = new URL(request.url);
    // CORS is per-path: only the ingest endpoint answers to the Infor origins,
    // so widening it doesn't hand the portal the read/write API as well.
    const cors =
      url.pathname === INGEST_PATH
        ? corsHeaders(env, origin, {
            extraOrigins: splitPatterns(env.INGEST_ORIGINS ?? DEFAULT_INGEST_ORIGINS),
            methods: 'POST, OPTIONS',
          })
        : url.pathname.startsWith('/api/grid/')
          ? corsHeaders(env, origin, { methods: GRID_METHODS })
          : url.pathname.startsWith('/api/line/')
            ? corsHeaders(env, origin, { methods: LINE_METHODS })
            : url.pathname === UPLOADS_PATH
              ? corsHeaders(env, origin, { methods: 'GET, POST, DELETE, OPTIONS' })
              : corsHeaders(env, origin);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: cors });
    }

    try {
      if (url.pathname.startsWith('/api/grid/') && env.GRID === 'on') return await handleGrid(request, url, env, cors);
      if (url.pathname.startsWith('/api/line/') && env.GRID === 'on') return await handleLine(request, url, env, cors);
      switch (url.pathname) {
        case '/api/calendar.ics':
          return calendarResponse(request, url, cors);
        case '/api/health':
          return json({ ok: true }, cors);
        case '/api/logbook':
          return await handleLogbook(request, url, env, cors);
        case '/api/protection':
          return await handleProtection(request, url, env, cors);
        case '/api/validations':
          return await handleValidations(request, url, env, cors);
        case '/api/stats':
          return await handleStats(request, env, cors);
        case '/api/prodtest':
          return await handleProdTest(request, url, env, cors);
        case '/api/suivi':
          return await handleSuivi(request, env, cors);
        case '/api/policy':
          return await handlePolicy(request, env, cors);
        case '/api/schedules':
          return await handleSchedules(request, env, cors);
        case '/api/speeds':
          return await handleSpeeds(request, env, cors);
        case '/api/archives':
          return await handleArchives(request, env, cors);
        case '/api/updates':
          return await handleUpdates(request, url, env, cors);
        case INGEST_PATH:
          return await handleSchedulesIngest(request, env, cors, ctx);
        case UPLOADS_PATH:
          return await handleUploads(request, url, env, cors);
        case UPLOAD_FILE_PATH:
          return await handleUploadFile(request, url, env, cors);
        default:
          return json({ error: 'not_found' }, cors, 404);
      }
    } catch (err) {
      if (err instanceof HttpError) return json({ error: err.message }, cors, err.status);
      const message = err instanceof Error ? err.message : String(err);
      return json({ error: 'internal_error', message }, cors, 500);
    }
  },
} satisfies ExportedHandler<Env>;

function originAllowed(patterns: string[], origin: string): boolean {
  return patterns.some((p) => {
    if (p === '*') return true;
    if (p.startsWith('*.')) return origin.endsWith(p.slice(1)); // *.foo.dev → .foo.dev
    return origin === p;
  });
}

function splitPatterns(raw: string | undefined): string[] {
  return (raw ?? '').split(',').map((s) => s.trim()).filter(Boolean);
}

interface CorsOptions {
  extraOrigins?: string[];
  methods?: string;
  headers?: string;
}

function corsHeaders(env: Env, origin: string | null, opts: CorsOptions = {}): Record<string, string> {
  const patterns = [...splitPatterns(env.ALLOWED_ORIGINS), ...(opts.extraOrigins ?? [])];
  const allowOrigin =
    origin && originAllowed(patterns, origin) ? origin : (patterns[0] ?? 'null');
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': opts.methods ?? 'GET, PUT, OPTIONS',
    'Access-Control-Allow-Headers': opts.headers ?? 'Content-Type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

// Flux ICS d'abonnement : lisible par n'importe quel client agenda, donc pas de
// CORS a exiger et un GET/HEAD seulement.
function calendarResponse(
  request: Request,
  url: URL,
  cors: Record<string, string>,
): Response {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return json({ error: 'method_not_allowed' }, cors, 405);
  }
  const poste = parsePoste(url.searchParams.get('poste'));
  const repos = ['1', 'true', 'oui'].includes(
    (url.searchParams.get('repos') ?? '').toLowerCase(),
  );
  return new Response(request.method === 'HEAD' ? null : buildICS(poste, repos), {
    headers: {
      ...cors,
      'Access-Control-Allow-Origin': '*',
      'Content-Type': 'text/calendar; charset=utf-8',
      'Content-Disposition': `inline; filename="postes-${poste}.ics"`,
      'Cache-Control': 'public, max-age=3600',
    },
  });
}

function json(data: unknown, cors: Record<string, string>, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', ...cors },
  });
}

async function readJsonBody(request: Request, maxBytes = MAX_BODY_BYTES): Promise<unknown> {
  const lenHeader = request.headers.get('Content-Length');
  if (lenHeader && Number(lenHeader) > maxBytes) {
    throw new HttpError(413, 'payload_too_large');
  }
  const text = await request.text();
  if (text.length > maxBytes) throw new HttpError(413, 'payload_too_large');
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(400, 'invalid_json');
  }
}

class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

async function handleLogbook(
  request: Request,
  url: URL,
  env: Env,
  cors: Record<string, string>,
): Promise<Response> {
  const date = url.searchParams.get('date');
  const poste = url.searchParams.get('poste');
  if (!date || !poste) return json({ error: 'missing_params' }, cors, 400);
  if (!ISO_DATE_RE.test(date) || !POSTE_RE.test(poste)) {
    return json({ error: 'invalid_params' }, cors, 400);
  }

  if (request.method === 'GET') {
    const row = await env.DB.prepare(
      'SELECT events_json, updated_at FROM log_events WHERE date = ? AND poste = ?',
    )
      .bind(date, poste)
      .first<{ events_json: string; updated_at: number }>();
    if (!row) return json({ data: null, updated_at: null }, cors);
    return json({ data: JSON.parse(row.events_json), updated_at: row.updated_at }, cors);
  }

  if (request.method === 'PUT') {
    const body = await readJsonBody(request);
    if (!Array.isArray(body)) return json({ error: 'expected_array' }, cors, 400);
    const now = Date.now();
    await env.DB.prepare(
      `INSERT INTO log_events (date, poste, events_json, updated_at)
       VALUES (?1, ?2, ?3, ?4)
       ON CONFLICT(date, poste) DO UPDATE SET
         events_json = excluded.events_json,
         updated_at = excluded.updated_at`,
    )
      .bind(date, poste, JSON.stringify(body), now)
      .run();
    return json({ ok: true, updated_at: now }, cors);
  }

  return json({ error: 'method_not_allowed' }, cors, 405);
}

// Protection plates of a shift (migration 0008): its lines, not rejects. The
// shape is checked so that every device can read what any device stored.
const MAX_PROTECTION_LINES = 50;
function protectionState(body: unknown): { lines: { id: string; longueur: string; epaisseur: string; nombre: number }[]; comment: string } | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const { lines, comment } = body as { lines?: unknown; comment?: unknown };
  if (!Array.isArray(lines) || lines.length > MAX_PROTECTION_LINES) return null;
  const out = [];
  for (const l of lines) {
    if (!l || typeof l !== 'object') return null;
    const { id, longueur, epaisseur, nombre } = l as Record<string, unknown>;
    if (typeof id !== 'string' || id.length > 40) return null;
    if (typeof longueur !== 'string' || longueur.length > 20 || typeof epaisseur !== 'string' || epaisseur.length > 20) return null;
    if (typeof nombre !== 'number' || !Number.isInteger(nombre) || nombre < 0 || nombre > 9999) return null;
    out.push({ id, longueur, epaisseur, nombre });
  }
  if (comment !== undefined && (typeof comment !== 'string' || comment.length > 500)) return null;
  return { lines: out, comment: typeof comment === 'string' ? comment : '' };
}

async function handleProtection(request: Request, url: URL, env: Env, cors: Record<string, string>): Promise<Response> {
  const date = url.searchParams.get('date');
  const poste = url.searchParams.get('poste');
  if (!date || !poste) return json({ error: 'missing_params' }, cors, 400);
  if (!ISO_DATE_RE.test(date) || !POSTE_RE.test(poste)) return json({ error: 'invalid_params' }, cors, 400);

  if (request.method === 'GET') {
    const row = await env.DB.prepare('SELECT state_json, updated_at FROM protection_plates WHERE date = ? AND poste = ?')
      .bind(date, poste)
      .first<{ state_json: string; updated_at: number }>();
    if (!row) return json({ data: null, updated_at: null }, cors);
    return json({ data: JSON.parse(row.state_json), updated_at: row.updated_at }, cors);
  }

  if (request.method === 'PUT') {
    const state = protectionState(await readJsonBody(request));
    if (!state) return json({ error: 'expected_protection_state' }, cors, 400);
    const now = Date.now();
    await env.DB.prepare(
      `INSERT INTO protection_plates (date, poste, state_json, updated_at)
       VALUES (?1, ?2, ?3, ?4)
       ON CONFLICT(date, poste) DO UPDATE SET
         state_json = excluded.state_json,
         updated_at = excluded.updated_at`,
    )
      .bind(date, poste, JSON.stringify(state), now)
      .run();
    return json({ ok: true, updated_at: now }, cors);
  }

  return json({ error: 'method_not_allowed' }, cors, 405);
}

// Dimension gaps closed in a shift's bilan (migration 0015). Stored like the
// protection plates: one row per (date, poste), last write wins.
const MOTIFS = ['decoupe', 'autre-poste', 'autre'];
function validationState(body: unknown): { items: { key: string; motif: string }[] } | null {
  const items = (body as { items?: unknown } | null)?.items;
  if (!Array.isArray(items) || items.length > 100) return null;
  const out = [];
  for (const x of items) {
    if (!x || typeof x !== 'object') return null;
    const { key, motif } = x as Record<string, unknown>;
    if (typeof key !== 'string' || key.length > 300 || typeof motif !== 'string' || !MOTIFS.includes(motif)) return null;
    out.push({ key, motif });
  }
  return { items: out };
}

async function handleValidations(request: Request, url: URL, env: Env, cors: Record<string, string>): Promise<Response> {
  const date = url.searchParams.get('date');
  const poste = url.searchParams.get('poste');
  if (!date || !poste) return json({ error: 'missing_params' }, cors, 400);
  if (!ISO_DATE_RE.test(date) || !POSTE_RE.test(poste)) return json({ error: 'invalid_params' }, cors, 400);

  if (request.method === 'GET') {
    const row = await env.DB.prepare('SELECT state_json, updated_at FROM bilan_validations WHERE date = ? AND poste = ?')
      .bind(date, poste)
      .first<{ state_json: string; updated_at: number }>();
    if (!row) return json({ data: null, updated_at: null }, cors);
    return json({ data: JSON.parse(row.state_json), updated_at: row.updated_at }, cors);
  }

  if (request.method === 'PUT') {
    const state = validationState(await readJsonBody(request));
    if (!state) return json({ error: 'expected_validation_state' }, cors, 400);
    const now = Date.now();
    await env.DB.prepare(
      `INSERT INTO bilan_validations (date, poste, state_json, updated_at)
       VALUES (?1, ?2, ?3, ?4)
       ON CONFLICT(date, poste) DO UPDATE SET
         state_json = excluded.state_json,
         updated_at = excluded.updated_at`,
    )
      .bind(date, poste, JSON.stringify(state), now)
      .run();
    return json({ ok: true, updated_at: now }, cors);
  }

  return json({ error: 'method_not_allowed' }, cors, 405);
}

// Anonymous usage counters (migration 0014): a closed list of what can be counted,
// so the table can't be filled with anything else.
const STATS: Record<string, string[]> = {
  'bilan-table': ['open:defects', 'open:dims', 'rotate:defects', 'rotate:dims'],
};
const STATS_DEVICES = ['pc', 'touch'];

async function handleStats(request: Request, env: Env, cors: Record<string, string>): Promise<Response> {
  if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, cors, 405);
  const body = (await readJsonBody(request, 1024)) as { feature?: unknown; event?: unknown; device?: unknown } | null;
  const feature = typeof body?.feature === 'string' ? body.feature : '';
  const event = typeof body?.event === 'string' ? body.event : '';
  const device = typeof body?.device === 'string' ? body.device : '';
  if (!STATS[feature]?.includes(event) || !STATS_DEVICES.includes(device)) return json({ error: 'invalid_stat' }, cors, 400);
  const day = new Date().toISOString().slice(0, 10);
  // A counter must never be a failure: without the table (migration not applied yet) it is just not counted.
  try {
    await env.DB.prepare(
      `INSERT INTO ui_stats (day, feature, event, device, n) VALUES (?1, ?2, ?3, ?4, 1)
       ON CONFLICT(day, feature, event, device) DO UPDATE SET n = n + 1`,
    )
      .bind(day, feature, event, device)
      .run();
  } catch {
    return json({ ok: false }, cors);
  }
  return json({ ok: true }, cors);
}

async function handleProdTest(
  request: Request,
  url: URL,
  env: Env,
  cors: Record<string, string>,
): Promise<Response> {
  const date = url.searchParams.get('date');
  const shift = url.searchParams.get('shift');
  if (!date || !shift) return json({ error: 'missing_params' }, cors, 400);
  if (!ISO_DATE_RE.test(date) || !SHIFT_RE.test(shift)) {
    return json({ error: 'invalid_params' }, cors, 400);
  }

  if (request.method === 'GET') {
    const row = await env.DB.prepare(
      'SELECT state_json, updated_at FROM production_tests WHERE date = ? AND shift_key = ?',
    )
      .bind(date, shift)
      .first<{ state_json: string; updated_at: number }>();
    if (!row) return json({ data: null, updated_at: null }, cors);
    return json({ data: JSON.parse(row.state_json), updated_at: row.updated_at }, cors);
  }

  if (request.method === 'PUT') {
    const body = await readJsonBody(request);
    if (!body || typeof body !== 'object') return json({ error: 'expected_object' }, cors, 400);
    const now = Date.now();
    await env.DB.prepare(
      `INSERT INTO production_tests (date, shift_key, state_json, updated_at)
       VALUES (?1, ?2, ?3, ?4)
       ON CONFLICT(date, shift_key) DO UPDATE SET
         state_json = excluded.state_json,
         updated_at = excluded.updated_at`,
    )
      .bind(date, shift, JSON.stringify(body), now)
      .run();
    return json({ ok: true, updated_at: now }, cors);
  }

  return json({ error: 'method_not_allowed' }, cors, 405);
}

async function handleSuivi(
  request: Request,
  env: Env,
  cors: Record<string, string>,
): Promise<Response> {
  if (request.method === 'GET') {
    const row = await env.DB.prepare(
      'SELECT state_json, updated_at FROM suivi WHERE id = 1',
    ).first<{ state_json: string; updated_at: number }>();
    if (!row) return json({ data: null, updated_at: null }, cors);
    return json({ data: JSON.parse(row.state_json), updated_at: row.updated_at }, cors);
  }

  if (request.method === 'PUT') {
    const body = await readJsonBody(request);
    if (!body || typeof body !== 'object') return json({ error: 'expected_object' }, cors, 400);
    const now = Date.now();
    await env.DB.prepare(
      `INSERT INTO suivi (id, state_json, updated_at)
       VALUES (1, ?1, ?2)
       ON CONFLICT(id) DO UPDATE SET
         state_json = excluded.state_json,
         updated_at = excluded.updated_at`,
    )
      .bind(JSON.stringify(body), now)
      .run();
    return json({ ok: true, updated_at: now }, cors);
  }

  return json({ error: 'method_not_allowed' }, cors, 405);
}

// PMS230 schedule report — singleton, gated by the user's local/sync mode.
// Same wire shape as suivi.
async function handleSchedules(
  request: Request,
  env: Env,
  cors: Record<string, string>,
): Promise<Response> {
  if (request.method === 'GET') {
    const row = await env.DB.prepare(
      'SELECT state_json, updated_at FROM schedules WHERE id = 1',
    ).first<{ state_json: string; updated_at: number }>();
    if (!row) return json({ data: null, updated_at: null }, cors);
    return json({ data: JSON.parse(row.state_json), updated_at: row.updated_at }, cors);
  }

  if (request.method === 'PUT') {
    const body = await readJsonBody(request, SCHEDULES_MAX_BODY_BYTES);
    if (body !== null && typeof body !== 'object') return json({ error: 'expected_object_or_null' }, cors, 400);
    const now = await writeSchedules(env, body);
    return json({ ok: true, updated_at: now }, cors);
  }

  return json({ error: 'method_not_allowed' }, cors, 405);
}

// Coater speed per schedule — singleton holding a `{ schedule: m/min }` map.
// Its own partition rather than a field on the report: the ingest endpoint
// rewrites `schedules` from the Infor portal, and a client PUTing its copy of
// the report just to record a speed would undo an import that landed meanwhile.
async function handleSpeeds(
  request: Request,
  env: Env,
  cors: Record<string, string>,
): Promise<Response> {
  if (request.method === 'GET') {
    const row = await env.DB.prepare(
      'SELECT state_json, updated_at FROM schedule_speeds WHERE id = 1',
    ).first<{ state_json: string; updated_at: number }>();
    if (!row) return json({ data: null, updated_at: null }, cors);
    return json({ data: JSON.parse(row.state_json), updated_at: row.updated_at }, cors);
  }

  if (request.method === 'PUT') {
    const body = await readJsonBody(request);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return json({ error: 'expected_object' }, cors, 400);
    }
    const now = Date.now();
    await env.DB.prepare(
      `INSERT INTO schedule_speeds (id, state_json, updated_at)
       VALUES (1, ?1, ?2)
       ON CONFLICT(id) DO UPDATE SET
         state_json = excluded.state_json,
         updated_at = excluded.updated_at`,
    )
      .bind(JSON.stringify(body), now)
      .run();
    return json({ ok: true, updated_at: now }, cors);
  }

  return json({ error: 'method_not_allowed' }, cors, 405);
}

// Schedules retirés du planning — singleton holding a `{ schedule: ISO date }`
// map. Its own partition for the same reason as the speeds: the ingest endpoint
// rewrites `schedules` from the Infor portal, and a client PUTing its copy of
// the report just to retire one schedule would undo an import that landed
// meanwhile. Retiring is deliberately not a delete — the rows stay in the
// report, they only leave the planning rail — so this map is the whole record
// of the decision and every client has to see it.
async function handleArchives(
  request: Request,
  env: Env,
  cors: Record<string, string>,
): Promise<Response> {
  if (request.method === 'GET') {
    const row = await env.DB.prepare(
      'SELECT state_json, updated_at FROM schedule_archives WHERE id = 1',
    ).first<{ state_json: string; updated_at: number }>();
    if (!row) return json({ data: null, updated_at: null }, cors);
    return json({ data: JSON.parse(row.state_json), updated_at: row.updated_at }, cors);
  }

  if (request.method === 'PUT') {
    const body = await readJsonBody(request);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return json({ error: 'expected_object' }, cors, 400);
    }
    const now = Date.now();
    await env.DB.prepare(
      `INSERT INTO schedule_archives (id, state_json, updated_at)
       VALUES (1, ?1, ?2)
       ON CONFLICT(id) DO UPDATE SET
         state_json = excluded.state_json,
         updated_at = excluded.updated_at`,
    )
      .bind(JSON.stringify(body), now)
      .run();
    return json({ ok: true, updated_at: now }, cors);
  }

  return json({ error: 'method_not_allowed' }, cors, 405);
}

// "Has anything changed?" probe for the clients' live poller. Answers with the
// `updated_at` of every partition that can be on screen and nothing else — a
// couple of hundred bytes, against a report blob that runs past a hundred
// kilobytes. That ratio is the whole point: a tablet can ask every fifteen
// seconds and only pay for a full GET of a partition whose stamp actually moved.
async function handleUpdates(
  request: Request,
  url: URL,
  env: Env,
  cors: Record<string, string>,
): Promise<Response> {
  if (request.method !== 'GET') return json({ error: 'method_not_allowed' }, cors, 405);

  // Keys match the front's `SyncDomain`, so a client can look its own partition
  // up by name without a translation table.
  const domains = ['suivi', 'policy', 'schedules', 'speeds', 'archives'];
  const statements = [
    env.DB.prepare('SELECT updated_at FROM suivi WHERE id = 1'),
    env.DB.prepare('SELECT updated_at FROM policy WHERE id = 1'),
    env.DB.prepare('SELECT updated_at FROM schedules WHERE id = 1'),
    env.DB.prepare('SELECT updated_at FROM schedule_speeds WHERE id = 1'),
    env.DB.prepare('SELECT updated_at FROM schedule_archives WHERE id = 1'),
  ];

  // The keyed partitions only answer when the caller says which shift it is
  // looking at. Bad or missing params leave them out of the reply rather than
  // failing the probe — the singletons are still worth returning.
  const date = url.searchParams.get('date');
  const poste = url.searchParams.get('poste');
  const shift = url.searchParams.get('shift');
  const dateOk = !!date && ISO_DATE_RE.test(date);
  if (dateOk && poste && POSTE_RE.test(poste)) {
    domains.push('logbook');
    statements.push(
      env.DB.prepare('SELECT updated_at FROM log_events WHERE date = ? AND poste = ?').bind(
        date,
        poste,
      ),
    );
    domains.push('protection');
    statements.push(env.DB.prepare('SELECT updated_at FROM protection_plates WHERE date = ? AND poste = ?').bind(date, poste));
    domains.push('validations');
    statements.push(env.DB.prepare('SELECT updated_at FROM bilan_validations WHERE date = ? AND poste = ?').bind(date, poste));
  }
  if (dateOk && shift && SHIFT_RE.test(shift)) {
    domains.push('prodtest');
    statements.push(
      env.DB.prepare(
        'SELECT updated_at FROM production_tests WHERE date = ? AND shift_key = ?',
      ).bind(date, shift),
    );
  }

  const rows = await env.DB.batch<{ updated_at: number }>(statements);
  const data: Record<string, number | null> = {};
  domains.forEach((domain, i) => {
    data[domain] = rows[i]?.results?.[0]?.updated_at ?? null;
  });

  // Explicitly uncacheable: without a freshness hint a browser may apply its
  // own heuristic to a plain 200, and a cached probe would pin a tab on a
  // stale timestamp — exactly the failure this endpoint exists to prevent.
  return json({ data, updated_at: Date.now() }, { ...cors, 'Cache-Control': 'no-store' });
}

async function readSchedules(env: Env): Promise<PMS230Result | null> {
  const row = await env.DB.prepare(
    'SELECT state_json FROM schedules WHERE id = 1',
  ).first<{ state_json: string }>();
  if (!row) return null;
  try {
    return JSON.parse(row.state_json) as PMS230Result | null;
  } catch {
    // A corrupt blob shouldn't block a fresh import — treat it as empty and let
    // the incoming report overwrite it.
    return null;
  }
}

async function writeSchedules(env: Env, value: unknown): Promise<number> {
  const now = Date.now();
  await env.DB.prepare(
    `INSERT INTO schedules (id, state_json, updated_at)
     VALUES (1, ?1, ?2)
     ON CONFLICT(id) DO UPDATE SET
       state_json = excluded.state_json,
       updated_at = excluded.updated_at`,
  )
    .bind(JSON.stringify(value), now)
    .run();
  return now;
}

// Direct import from the Infor portal. The "Import direct" browser extension
// posts the raw Operator Mashup text here; we run it through the very same
// parser the paste sheet uses, so no route can drift from the others, and merge
// the result into the shared report.
//
// Every page adds. There is no replace: an operator walking a multi-page
// report, or re-importing after a fresh search, only ever wants more rows —
// and `mergePMS230` keys on schedule|MO, so re-sending the same page updates
// those rows in place instead of duplicating them. The one removal is the end
// of a walk that read the whole report (`endSweep`): lines M3 no longer
// reports. Taking a schedule out of the
// planning is a deliberate act done from the Schedule tab, and it retires the
// schedule (see `/api/archives`) rather than deleting it.
async function handleSchedulesIngest(
  request: Request,
  env: Env,
  cors: Record<string, string>,
  ctx: ExecutionContext,
): Promise<Response> {
  if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, cors, 405);

  const body = await readJsonBody(request, INGEST_MAX_BODY_BYTES);
  if (!body || typeof body !== 'object') return json({ error: 'expected_object' }, cors, 400);
  if ('sweep' in body) return await endSweep((body as { sweep?: unknown }).sweep, env, cors);
  if ('run' in body) return await noteRun((body as { run?: unknown }).run, env, cors);
  const { text } = body as { text?: unknown };
  if (typeof text !== 'string' || !text.trim()) return json({ error: 'missing_text' }, cors, 400);

  const parsed = parsePMS230(text);
  // Before anything can refuse the page: a page nothing decoded from is the
  // one worth reading back. In the background: the page's answer does not
  // wait for a copy kept for whoever looks into it.
  ctx.waitUntil(keepRawPage(env, text, parsed));
  if (parsed.records.length === 0) {
    // Text arrived but no row survived decoding — usually the wrong screen, or
    // a search that returned nothing. Say so rather than touching the report.
    // `skipped` says when it was rows that failed to decode, not an empty
    // screen: the extension must not blame the server for the decoder.
    return json({ error: 'no_records', skipped: parsed.dropped ?? 0, warnings: parsed.warnings.slice(0, 10) }, cors, 422);
  }

  const { result: merged, purged } = mergePMS230(await readSchedules(env), parsed);
  const updatedAt = await writeSchedules(env, merged);

  return json(
    {
      ok: true,
      imported: parsed.records.length,
      records: merged.records.length,
      schedules: merged.schedules.length,
      // Oldest schedules the trim dropped to keep the report under budget.
      // Reported rather than silent: the extension is the one import route
      // with no screen of its own, and this is the only place it can be said.
      purged: purged.length,
      warnings: parsed.warnings.length,
      // Rows of this page the decoder could not read and left out: what the
      // extension has to say out loud, since « imported » alone looked like a
      // clean run while fifty of them were being dropped.
      skipped: parsed.dropped ?? 0,
      // The lines this page holds: the extension gathers them over a walk and
      // hands them back once every page is read, so the lines M3 no longer
      // reports can be taken out (see endSweep).
      seen: parsed.records.map((r) => `${r.schedule}|${r.mo}`),
      updated_at: updatedAt,
    },
    cors,
  );
}

// The raw text of each page the extension sends, to replay the decoder on the
// real report (table schedule_raw). A page already kept only has its last-seen
// date moved on. Nothing is ever deleted: the report's history is the raw
// material for whatever goes wrong next (a page costs ~15 KB, and only a page
// that changed adds one). Never allowed to fail an import: this is for
// whoever looks into one.
// D1 refuses a value over 2 000 000 bytes — bytes, not characters: an
// accented customer name weighs two.
const RAW_MAX_BYTES = 1_900_000;

async function keepRawPage(env: Env, text: string, parsed: ReturnType<typeof parsePMS230>): Promise<void> {
  try {
    const bytes = new TextEncoder().encode(text);
    if (bytes.length > RAW_MAX_BYTES) return;
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    const hash = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
    // What the page decodes to is today's decoder's word, refreshed every time
    // it comes back: after a decoder fix, the same text reads differently.
    await env.DB.prepare(
      `INSERT INTO schedule_raw (hash, first_at, last_at, records, dropped, lost, text)
       VALUES (?1, ?2, ?2, ?3, ?4, ?5, ?6)
       ON CONFLICT(hash) DO UPDATE SET last_at = ?2, seen = seen + 1,
         records = excluded.records, dropped = excluded.dropped, lost = excluded.lost`,
    )
      .bind(hash, Date.now(), parsed.records.length, parsed.dropped ?? 0, parsed.lost?.length ? JSON.stringify(parsed.lost) : null, text)
      .run();
  } catch (err) {
    console.error('schedule_raw', err);
  }
}

// The extension's account of a run (2.9.0+), as it saw it: kept whole in
// schedule_runs, beside the pages it read (schedule_raw). What the walk did —
// pages, waits, refusals, why a cleanup did not happen — only ever reached the
// extension's tooltip before. Nothing is deleted.
const RUN_MAX_BYTES = 512 * 1024;

async function noteRun(run: unknown, env: Env, cors: Record<string, string>): Promise<Response> {
  if (!run || typeof run !== 'object' || Array.isArray(run)) return json({ error: 'bad_run' }, cors, 400);
  const data = JSON.stringify(run);
  if (new TextEncoder().encode(data).length > RUN_MAX_BYTES) return json({ error: 'run_too_large' }, cors, 413);
  const r = run as { version?: unknown; trigger?: unknown; summary?: { kind?: unknown } };
  const text = (v: unknown) => (typeof v === 'string' ? v.slice(0, 40) : null);
  await env.DB.prepare('INSERT INTO schedule_runs (at, version, trigger, kind, data) VALUES (?1, ?2, ?3, ?4, ?5)')
    .bind(Date.now(), text(r.version), text(r.trigger), text(r.summary?.kind), data)
    .run();
  return json({ ok: true }, cors);
}

// The end of a walk that read every page of a search without losing a row:
// `{ sweep: { seen, search } }`. Imports only add, so a line M3 replaced or
// cancelled stayed at 0 produced for good; this is where it goes. The rules
// (only a schedule and work center the walk saw, only inside the search's
// dates) are `dropVanished`'s.
const SWEEP_MAX_KEYS = 20000;
const KEY_RE = /^22\d{8}\|1\d{9}$/;

async function endSweep(sweep: unknown, env: Env, cors: Record<string, string>): Promise<Response> {
  const { seen, search } = (sweep ?? {}) as { seen?: unknown; search?: unknown };
  const s = search as Partial<PMS230Search> | null | undefined;
  if (
    !Array.isArray(seen) ||
    seen.length > SWEEP_MAX_KEYS ||
    !seen.every((k) => typeof k === 'string' && KEY_RE.test(k)) ||
    !s ||
    typeof s.from !== 'string' ||
    typeof s.to !== 'string' ||
    !/^\d{8}$/.test(s.from) ||
    !/^\d{8}$/.test(s.to)
  ) {
    return json({ error: 'bad_sweep' }, cors, 400);
  }
  const prev = await readSchedules(env);
  if (!prev) return json({ ok: true, removed: 0, held: 0 }, cors);
  const { result, removed, held } = dropVanished(prev, seen as string[], s as PMS230Search);
  if (removed.length) await writeSchedules(env, result);
  // `held`: lines missing from the walk but left in place, too many at once.
  return json({ ok: true, removed: removed.length, mos: removed.map((r) => `${r.schedule}|${r.mo}`), held }, cors);
}

// MTO/MTS policy — singleton lookup table shared across every client. Same
// shape as suivi (no params, body is the parsed PolicyResult).
async function handlePolicy(
  request: Request,
  env: Env,
  cors: Record<string, string>,
): Promise<Response> {
  if (request.method === 'GET') {
    const row = await env.DB.prepare(
      'SELECT state_json, updated_at FROM policy WHERE id = 1',
    ).first<{ state_json: string; updated_at: number }>();
    if (!row) return json({ data: null, updated_at: null }, cors);
    return json({ data: JSON.parse(row.state_json), updated_at: row.updated_at }, cors);
  }

  if (request.method === 'PUT') {
    const body = await readJsonBody(request);
    if (!body || typeof body !== 'object') return json({ error: 'expected_object' }, cors, 400);
    const now = Date.now();
    await env.DB.prepare(
      `INSERT INTO policy (id, state_json, updated_at)
       VALUES (1, ?1, ?2)
       ON CONFLICT(id) DO UPDATE SET
         state_json = excluded.state_json,
         updated_at = excluded.updated_at`,
    )
      .bind(JSON.stringify(body), now)
      .run();
    return json({ ok: true, updated_at: now }, cors);
  }

  return json({ error: 'method_not_allowed' }, cors, 405);
}

interface UploadMeta {
  id: string;
  name: string;
  type: string;
  size: number;
  note: string | null;
  created_at: number;
}

// Fichiers envoyés à Claude — the app's side: list them, send one, take one
// back. The body of a POST is the file itself, as the browser read it; its
// name and the operator's note ride in the query string.
async function handleUploads(
  request: Request,
  url: URL,
  env: Env,
  cors: Record<string, string>,
): Promise<Response> {
  if (request.method === 'GET') {
    const { results } = await env.DB.prepare(
      'SELECT id, name, type, size, note, created_at FROM uploads ORDER BY created_at DESC',
    ).all<UploadMeta>();
    return json({ data: results, updated_at: Date.now() }, { ...cors, 'Cache-Control': 'no-store' });
  }

  if (request.method === 'POST') return await storeUpload(request, url, env, cors);

  if (request.method === 'DELETE') {
    const id = url.searchParams.get('id');
    if (!id) return json({ error: 'missing_params' }, cors, 400);
    await env.DB.batch([
      env.DB.prepare('DELETE FROM uploads WHERE id = ?').bind(id),
      env.DB.prepare('DELETE FROM upload_chunks WHERE upload_id = ?').bind(id),
    ]);
    return json({ ok: true, updated_at: Date.now() }, cors);
  }

  return json({ error: 'method_not_allowed' }, cors, 405);
}

async function storeUpload(
  request: Request,
  url: URL,
  env: Env,
  cors: Record<string, string>,
): Promise<Response> {
  const name = (url.searchParams.get('name') ?? '').trim().slice(0, UPLOAD_NAME_MAX);
  if (!name) return json({ error: 'missing_name' }, cors, 400);
  const note = (url.searchParams.get('note') ?? '').trim().slice(0, UPLOAD_NOTE_MAX) || null;

  const lenHeader = request.headers.get('Content-Length');
  if (lenHeader && Number(lenHeader) > UPLOAD_MAX_BYTES) {
    throw new HttpError(413, 'payload_too_large');
  }
  const body = await request.arrayBuffer();
  if (body.byteLength > UPLOAD_MAX_BYTES) throw new HttpError(413, 'payload_too_large');
  if (body.byteLength === 0) return json({ error: 'empty_file' }, cors, 400);

  const stored = await env.DB.prepare(
    'SELECT COALESCE(SUM(size), 0) AS total FROM uploads',
  ).first<{ total: number }>();
  if ((stored?.total ?? 0) + body.byteLength > UPLOADS_MAX_TOTAL_BYTES) {
    return json({ error: 'storage_full' }, cors, 507);
  }

  const id = crypto.randomUUID();
  const type =
    (request.headers.get('Content-Type') ?? '').split(';')[0].trim() || 'application/octet-stream';
  const chunks = Math.ceil(body.byteLength / UPLOAD_CHUNK_BYTES);
  // One statement per chunk rather than one batch: a batch carries every chunk
  // in a single request, and 25 MB is more than that request is meant to hold.
  try {
    for (let seq = 0; seq < chunks; seq++) {
      const part = body.slice(seq * UPLOAD_CHUNK_BYTES, (seq + 1) * UPLOAD_CHUNK_BYTES);
      await env.DB.prepare('INSERT INTO upload_chunks (upload_id, seq, data) VALUES (?1, ?2, ?3)')
        .bind(id, seq, part)
        .run();
    }
    const now = Date.now();
    await env.DB.prepare(
      `INSERT INTO uploads (id, name, type, size, note, chunks, created_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)`,
    )
      .bind(id, name, type, body.byteLength, note, chunks, now)
      .run();
    const meta: UploadMeta = { id, name, type, size: body.byteLength, note, created_at: now };
    return json({ data: meta, updated_at: now }, cors, 201);
  } catch (err) {
    // Half a file is worth nothing and nothing lists it: give its space back.
    await env.DB.prepare('DELETE FROM upload_chunks WHERE upload_id = ?')
      .bind(id)
      .run()
      .catch(() => undefined);
    throw err;
  }
}

// Claude's side: a file's bytes, for whoever holds the key drawn by migration
// 0006 (`SELECT token FROM upload_access`). No browser ever calls this.
async function handleUploadFile(
  request: Request,
  url: URL,
  env: Env,
  cors: Record<string, string>,
): Promise<Response> {
  if (request.method !== 'GET') return json({ error: 'method_not_allowed' }, cors, 405);

  const access = await env.DB.prepare('SELECT token FROM upload_access WHERE id = 1').first<{
    token: string;
  }>();
  const given = (request.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!access || !sameToken(given, access.token)) {
    return json({ error: 'unauthorized' }, cors, 401);
  }

  const id = url.searchParams.get('id');
  if (!id) return json({ error: 'missing_params' }, cors, 400);
  const meta = await env.DB.prepare('SELECT name, type, size, chunks FROM uploads WHERE id = ?')
    .bind(id)
    .first<{ name: string; type: string; size: number; chunks: number }>();
  if (!meta) return json({ error: 'not_found' }, cors, 404);

  const out = new Uint8Array(meta.size);
  let offset = 0;
  for (let seq = 0; seq < meta.chunks; seq++) {
    const row = await env.DB.prepare('SELECT data FROM upload_chunks WHERE upload_id = ? AND seq = ?')
      .bind(id, seq)
      .first<{ data: ArrayBuffer | number[] }>();
    if (!row) throw new HttpError(500, 'missing_chunk');
    // D1 has handed BLOBs back both as an ArrayBuffer and as a plain array of bytes.
    const part = row.data instanceof ArrayBuffer ? new Uint8Array(row.data) : Uint8Array.from(row.data);
    out.set(part, offset);
    offset += part.byteLength;
  }

  return new Response(out, {
    headers: {
      ...cors,
      'Content-Type': meta.type,
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(meta.name)}`,
      'Cache-Control': 'no-store',
    },
  });
}

function sameToken(given: string, expected: string): boolean {
  const enc = new TextEncoder();
  const a = enc.encode(given);
  const b = enc.encode(expected);
  return a.byteLength === b.byteLength && crypto.subtle.timingSafeEqual(a, b);
}
