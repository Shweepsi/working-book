// The shift's bilan from its Loading and Unloading records (lib/line.ts, read
// off the Suivi workbook by lib/suiviCells.ts), by the Rapport's rules
// (lib/suiviBilan.ts):
//   - Loading = Consommées of the jumbos, Unloading = Lites of the racks,
//     Scraps = the scraps' quantities; delta = loading − unloading − scraps;
//   - m² = length × 3210 mm × lites;
//   - a scrap counts against its own dimension, « length x thickness »;
//   - what went through a dimension = its racks' lites plus its scraps.
// A colour is its name: two colours typed alike on two tablets are one.
//
// The delta is also checked dimension by dimension (« length x thickness »)
// in every colour with rows on both sides: a colour whose gap is nil can
// still hide a dimension typed wrong on one side (6000 x 442 loaded, 6000 x
// 424 unloaded). Each dimension off becomes a row to look at, aimed at the
// side most likely wrong (dimGapCheck).

import { area, dimLabel, fmtNum, loadingFilled, loadingIssues, scrapFilled, scrapIssues, unloadingFilled, unloadingIssues, type LineData } from './line.ts';
import { closable } from './validation.ts';
import {
  closeRejects,
  closeTotals,
  emptyTotals,
  NO_COLOUR,
  rejectAcc,
  type BilanCheck,
  type BilanColour,
  type BilanTotals,
  type RejectAcc,
  type SuiviBilan,
} from './suiviBilan.ts';

interface Acc {
  name: string;
  none: boolean;
  inDl: boolean;
  inFl: boolean;
  raw: BilanTotals;
  acc: RejectAcc;
  /** Rows to look at, with where they sit: Début de Ligne before Fin de Ligne on a row. */
  checks: { at: number; check: BilanCheck }[];
  /** Lites consumed and gone out (racks + scraps), by « length x thickness ». */
  gaps: Map<string, DimGap>;
  /** A paquet has been entered at Unloading (a scrap alone doesn’t count). */
  packs: boolean;
  /** A row lacks its length or thickness: its lites would be missing from one side of a dimension. */
  partial: boolean;
}

interface Where {
  row: number;
  range: string;
}

/** One dimension of a colour: consumed at Loading, gone out at Unloading, and the first row of each side. */
export interface DimGap {
  dim: string;
  dl: number;
  out: number;
  dlAt?: Where;
  outAt?: Where;
}

const lites = (n: number) => `${fmtNum(n)} lite${Math.abs(n) > 1 ? 's' : ''}`;

/**
 * A dimension whose lites don't add up, as a row to look at; null when it adds up.
 * Either side can be the one at fault, so the check has no side (no badge): a click
 * goes to the side most likely wrong, which is where the first row is taken from:
 *   - only one side has rows of the dimension: that side;
 *   - more out than consumed: Loading (its Consommées are short);
 *   - more consumed than out: Unloading (lites or scraps are missing).
 */
export function dimGapCheck(g: DimGap): { at: number; check: BilanCheck } | null {
  const delta = Math.round((g.dl - g.out) * 1000) / 1000;
  if (!delta) return null;
  const toLoading = !g.outAt || (!!g.dlAt && delta < 0);
  const at = toLoading ? g.dlAt : g.outAt;
  if (!at) return null;
  let what: string;
  if (!g.outAt) what = `${lites(g.dl)} consommée${g.dl > 1 ? 's' : ''}, rien de cette dimension à l’unloading`;
  else if (!g.dlAt) what = `${lites(g.out)} sortie${g.out > 1 ? 's' : ''}, cette dimension n’est pas consommée au loading`;
  else what = `${fmtNum(g.dl)} consommée${g.dl > 1 ? 's' : ''} pour ${fmtNum(g.out)} sortie${g.out > 1 ? 's' : ''}`;
  return { at: at.row * 3 + (toLoading ? 0 : 1), check: { text: `${g.dim} : ${what}.`, range: at.range } };
}

const short = (defect: string) => defect.split(' - ')[0] || defect;

export function computeLineBilan(d: LineData): SuiviBilan {
  const names = new Map(d.colours.map((c) => [c.id, c.name.trim().toUpperCase()]));
  const colours = new Map<string, Acc>();
  const colourOf = (id: string | null): Acc => {
    const name = (id && names.get(id)) || null;
    const key = name ?? NO_COLOUR;
    let c = colours.get(key);
    if (!c) {
      c = { name: key, none: name === null, inDl: false, inFl: false, raw: emptyTotals(), acc: rejectAcc(), checks: [], gaps: new Map(), packs: false, partial: false };
      colours.set(key, c);
    }
    return c;
  };
  // The colours in the order they started, whatever was typed first.
  for (const c of d.colours) if (c.name.trim()) colourOf(c.id);

  // What a row is called (its TAG, a scrap's defect) leads the text; the row number doesn't: the operator clicks the check to get there.
  const look = (c: Acc, side: number, r: { row: number; range: string }, label: string, issues: string[]) => {
    if (issues.length) {
      const body = issues.join(', ');
      c.checks.push({ at: r.row * 3 + side, check: { text: label ? `${label} : ${body}.` : `${body[0].toUpperCase()}${body.slice(1)}.`, side: side === 0 ? 'loading' : 'unloading', range: r.range } });
    }
  };
  let empty = true;
  // A row's dimension, when both its length and its thickness are typed (a half-typed one has its own check).
  const gapOf = (c: Acc, dim: number | null, ep: string): DimGap | null => {
    if (dim === null || !ep.trim()) {
      c.partial = true;
      return null;
    }
    const label = dimLabel(dim, ep);
    let g = c.gaps.get(label);
    if (!g) c.gaps.set(label, (g = { dim: label, dl: 0, out: 0 }));
    return g;
  };
  const first = (w: Where | undefined, r: Where) => (w && w.row <= r.row ? w : { row: r.row, range: r.range });

  for (const r of d.loading) {
    if (!loadingFilled(r)) continue;
    empty = false;
    const c = colourOf(r.colour);
    c.inDl = true;
    c.raw.dl += r.conso ?? 0;
    c.raw.dlM2 += area(r.dim, r.conso);
    const g = gapOf(c, r.dim, r.ep);
    if (g) {
      g.dl += r.conso ?? 0;
      g.dlAt = first(g.dlAt, r);
    }
    look(c, 0, r, r.tag.trim(), loadingIssues(r));
  }

  for (const r of d.unloading) {
    if (!unloadingFilled(r)) continue;
    empty = false;
    const c = colourOf(r.colour);
    c.inFl = true;
    c.packs = true;
    c.raw.fl += r.lites ?? 0;
    c.raw.flM2 += area(r.dim, r.lites);
    const label = dimLabel(r.dim, r.ep);
    const dim = c.acc.dims.get(label) ?? { dim: label, passees: 0, rejets: 0 };
    dim.passees += r.lites ?? 0;
    c.acc.dims.set(label, dim);
    const g = gapOf(c, r.dim, r.ep);
    if (g) {
      g.out += r.lites ?? 0;
      g.outAt = first(g.outAt, r);
    }
    look(c, 1, r, r.tag.trim(), unloadingIssues(r));
  }

  for (const s of d.scraps) {
    if (!scrapFilled(s)) continue;
    empty = false;
    const c = colourOf(s.colour);
    c.inFl = true;
    const q = s.qty ?? 0;
    const label = dimLabel(s.dim, s.ep);
    c.raw.rejets += q;
    c.raw.rejetsM2 += area(s.dim, q);
    const g = gapOf(c, s.dim, s.ep);
    if (g) {
      g.out += q;
      g.outAt = first(g.outAt, s);
    }
    const name = s.defect.trim();
    if (name && q) {
      const def = c.acc.defects.get(name) ?? { defect: name, total: 0, m2: 0, byDim: {} };
      def.total += q;
      def.m2 += area(s.dim, q);
      def.byDim[label] = (def.byDim[label] ?? 0) + q;
      c.acc.defects.set(name, def);
    }
    const dim = c.acc.dims.get(label) ?? { dim: label, passees: 0, rejets: 0 };
    dim.passees += q;
    dim.rejets += q;
    c.acc.dims.set(label, dim);
    const what = name ? short(name) : q ? `${fmtNum(q)} lites` : '';
    look(c, 2, s, `Scrap${what ? ` ${what}` : ''}`, scrapIssues(s));
  }

  const all = emptyTotals();
  const out: BilanColour[] = [];
  const used: Acc[] = [];
  for (const c of colours.values()) {
    // A colour started but with nothing under it yet.
    if (!(c.raw.dl || c.raw.fl || c.raw.rejets || c.checks.length || c.acc.dims.size || c.inDl || c.inFl)) continue;
    used.push(c);
    for (const k of Object.keys(all) as (keyof BilanTotals)[]) all[k] += c.raw[k];
    // Dimension by dimension, once a colour has jumbos and paquets (before, every lite is legitimately on one side).
    if (!c.none && c.inDl && c.packs && !c.partial)
      for (const g of c.gaps.values()) {
        const x = dimGapCheck(g);
        if (x) c.checks.push({ at: x.at, check: { ...x.check, gap: closable(c.name, g.dim, x.check.text) } });
      }
    const checks = c.checks.sort((a, b) => a.at - b.at).map((x) => x.check);
    if (c.none) checks.unshift({ text: 'Ces lignes ne sont sous aucune couleur.' });
    out.push({ name: c.name, none: c.none, inDl: c.inDl, inFl: c.inFl, totals: closeTotals(c.raw), rejects: closeRejects([c.acc], c.raw.rejetsM2), checks });
  }
  // Rows under no colour last: what to fix, after the production.
  out.sort((a, b) => Number(a.none) - Number(b.none));
  return {
    totals: closeTotals(all),
    rejects: closeRejects(
      used.map((c) => c.acc),
      all.rejetsM2,
    ),
    checks: out.flatMap((c) => c.checks),
    colours: out,
    empty,
  };
}
