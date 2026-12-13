// The shift's bilan, computed from its Loading and Unloading records
// (lib/lineBilan.ts, read off the Suivi workbook) and up to date as they change, or the day's, 06:00 to
// 06:00 (lib/dayBilan.ts): a sheet over any page (BilanSheet), the same
// content laid out for paper (BilanPrint), and the header's button with the
// count of rows to look at (BilanHeaderButton).
//
// The scraps say three things, in that order: how much (scrapped lites
// against what went through Unloading), what (the defects, largest first),
// and where (the scrap rate per dimension).

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import type { Partition } from '../lib/sharedGrid';
import { dayShifts, useDayBilan, type DayBilan } from '../lib/dayBilan';
import { area, type LineData } from '../lib/line';
import { computeLineBilan } from '../lib/lineBilan';
import { useShiftLine } from '../lib/shiftLine';
import { byDimension, dimLabel, newLineId, totalOf, useProtection, useProtectionOf, type ProtectionState } from '../lib/protection';
import { addDaysISO } from '../lib/shiftCalendar';
import { track } from '../lib/uiStats';
import { EMPTY_VALIDATIONS, MAX_COMMENT, splitChecks, unvalidate, validate, type ValidationState } from '../lib/validation';
import { AddIcon, BilanIcon, CloseIcon, MinusIcon, NextIcon } from './icons';
import type { BilanCheck, BilanColour, BilanRejects, BilanTotals, SuiviBilan } from '../lib/suiviBilan';

/** What the bilan covers: the shift on screen, or its whole day. */
export type BilanScope = 'poste' | 'jour';

const fmt = (v: number, digits = 3) => v.toLocaleString('fr-FR', { maximumFractionDigits: digits });
const m2 = (v: number) => fmt(v, 2);
/** Whole m², never « -0 » for a gap that rounds to nothing. */
const m2Whole = (v: number) => fmt(Math.round(v) || 0, 0);
const pct = (part: number, whole: number) => (whole > 0 ? `${(part / whole * 100).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} %` : '—');
/** A tint that grows with a reject rate, so the dimension and defect that lost the most stand out. */
const heat = (rate: number): CSSProperties | undefined =>
  rate > 0 ? { background: `color-mix(in srgb, var(--flag-unsched-bd) ${Math.min(55, Math.round(rate * 250))}%, transparent)` } : undefined;

// Every component showing the bilan asks for it on each change: computed once per change.
let cache: { data: LineData; bilan: SuiviBilan } | null = null;

/** The bilan of `part`, followed (every 2 s while `live`, as when the sheet is open); null before it's known. */
export function useBilan(part: Partition | null, live = false): SuiviBilan | null {
  const { data } = useShiftLine(part, live);
  if (!data) return null;
  if (cache?.data !== data) cache = { data, bilan: computeLineBilan(data) };
  return cache.bilan;
}

/** How many rows of the shift are still to look at. */
export function useToCheck(part: Partition | null, validations: ValidationState): number {
  return splitChecks(useBilan(part)?.checks ?? [], validations).open.length;
}

/**
 * One light bubble for the whole sheet: anything with a `data-tip` shows it on hover or
 * keyboard focus (lines split on « \n »). Drawn in a portal, so no box clips it.
 *
 * It sits above what it describes, its arrow on the text itself (a right-aligned number
 * sits far from a wide cell's middle), and drops below only when the top of the window
 * is too close. A short wait before the first bubble keeps a pointer crossing the table
 * from flashing one per cell; from one cell to the next it follows at once.
 */
function TipLayer({ root }: { root: RefObject<HTMLElement | null> }) {
  const [tip, setTip] = useState<{ text: string; x: number; y: number; above: boolean } | null>(null);
  const bubble = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    let shown = false;
    let hidden = 0;
    let wait = 0;
    const place = (t: HTMLElement) => {
      const box = t.getBoundingClientRect();
      // The text, kept within its box where an ellipsis cuts it short.
      const range = document.createRange();
      range.selectNodeContents(t);
      const r = range.getBoundingClientRect();
      const text = r.width
        ? { left: Math.max(r.left, box.left), right: Math.min(r.right, box.right), top: Math.max(r.top, box.top), bottom: Math.min(r.bottom, box.bottom) }
        : box;
      const above = text.top > 64;
      return { text: t.dataset.tip ?? '', x: (text.left + text.right) / 2, y: above ? text.top : text.bottom, above };
    };
    const hide = () => {
      window.clearTimeout(wait);
      if (shown) hidden = performance.now();
      shown = false;
      setTip(null);
    };
    const show = (e: Event) => {
      const t = (e.target as Element | null)?.closest?.('[data-tip]') as HTMLElement | null;
      if (!t || !el.contains(t)) return hide();
      window.clearTimeout(wait);
      const open = () => {
        shown = true;
        setTip(place(t));
      };
      // Back within a moment (across a border, a header): no new wait.
      if (shown || e.type === 'focusin' || performance.now() - hidden < 300) open();
      else wait = window.setTimeout(open, 120);
    };
    el.addEventListener('pointerover', show);
    el.addEventListener('focusin', show);
    el.addEventListener('pointerleave', hide);
    el.addEventListener('focusout', hide);
    el.addEventListener('scroll', hide, true);
    return () => {
      window.clearTimeout(wait);
      el.removeEventListener('pointerover', show);
      el.removeEventListener('focusin', show);
      el.removeEventListener('pointerleave', hide);
      el.removeEventListener('focusout', hide);
      el.removeEventListener('scroll', hide, true);
    };
  }, [root]);
  // Once drawn, its width is known: keep it inside the window, the arrow still on the text.
  useLayoutEffect(() => {
    const b = bubble.current;
    if (!b || !tip) return;
    const half = b.offsetWidth / 2;
    const x = Math.min(Math.max(tip.x, half + 8), window.innerWidth - half - 8);
    b.style.left = `${x}px`;
    b.style.setProperty('--tip-arrow', `${Math.min(Math.max(tip.x - x, 10 - half), half - 10)}px`);
  }, [tip]);
  if (!tip) return null;
  return createPortal(
    <div ref={bubble} className={`sb-tip${tip.above ? ' is-above' : ''}`} role="tooltip" style={{ left: tip.x, top: tip.y }}>
      {tip.text}
    </div>,
    document.body,
  );
}

/** Loading, Unloading, scraps and the gap: m² big, lites underneath. */
function Kpis({ t, sides = { dl: true, fl: true }, compact }: { t: BilanTotals; sides?: { dl: boolean; fl: boolean }; compact?: boolean }) {
  const both = sides.dl && sides.fl;
  const tile = (label: string, lites: number | null, area: number | null, bad?: boolean) => (
    <div className={`sb-kpi${bad ? ' is-bad' : ''}`}>
      <span className="sb-kpi-label">{label}</span>
      <strong className="sb-kpi-value">
        {area === null ? '—' : m2Whole(area)}
        {area !== null && <small> m²</small>}
      </strong>
      <span className="sb-kpi-sub">{lites === null ? 'lites' : `${fmt(lites)} lites`}</span>
    </div>
  );
  return (
    <div className={`sb-kpis${compact ? ' is-compact' : ''}`}>
      {tile('Loading', sides.dl ? t.dl : null, sides.dl ? t.dlM2 : null)}
      {tile('Unloading', sides.fl ? t.fl : null, sides.fl ? t.flM2 : null)}
      {tile('Scraps', sides.fl ? t.rejets : null, sides.fl ? t.rejetsM2 : null)}
      {tile('Delta', both ? t.delta : null, both ? t.deltaM2 : null, both && !!t.delta)}
    </div>
  );
}

/** How much, what, where. */
function Rejects({ r }: { r: BilanRejects }) {
  if (!r.passees) return <p className="sb-none">Rien n’est encore passé à l’unloading.</p>;
  if (!r.rejets)
    return (
      <p className="sb-rej-head">
        <strong>Aucun scrap</strong> sur {fmt(r.passees)} lites passées à l’unloading.
      </p>
    );
  const top = r.defects[0]?.total ?? 0;

  return (
    <>
      <p className="sb-rej-head">
        <strong>{fmt(r.rejets)} lites en scrap</strong> sur {fmt(r.passees)} passées à l’unloading · <strong>{pct(r.rejets, r.passees)}</strong> · {m2(r.m2)} m²
      </p>

      <table className="sb-table sb-pareto">
        <thead>
          <tr>
            <th>Défaut</th>
            <th className="sb-bar-col">Part des scraps</th>
            <th>Lites</th>
            <th>m²</th>
          </tr>
        </thead>
        <tbody>
          {r.defects.map((d) => (
            <tr key={d.defect}>
              <th>{d.defect}</th>
              <td className="sb-bar-col">
                {/* The bar, against the largest defect; its share of the rejects at its end. */}
                <span className="sb-bar-row">
                  <span className="sb-bar" style={{ width: `calc((100% - 4.5em) * ${d.total / top})` }} aria-hidden="true" />
                  <span className="sb-bar-pct">{pct(d.total, r.rejets)}</span>
                </span>
              </td>
              <td className="sb-strong">{fmt(d.total)}</td>
              <td>{m2(d.m2)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <h5>Par dimension</h5>
      {r.dims.length > 1 ? (
        <div className="sb-scroll">
          <table className="sb-table sb-matrix">
            <thead>
              <tr>
                <th>Défaut</th>
                {r.dims.map((d) => (
                  <th key={d.dim}>{d.dim}</th>
                ))}
              </tr>
              <tr className="sb-matrix-passed">
                <th>Passées</th>
                {r.dims.map((d) => (
                  <td key={d.dim}>{fmt(d.passees)}</td>
                ))}
              </tr>
            </thead>
            <tbody>
              {r.defects.map((def) => (
                <tr key={def.defect}>
                  <th>{def.defect}</th>
                  {r.dims.map((d) => {
                    const q = def.byDim[d.dim] ?? 0;
                    return (
                      <td key={d.dim} style={heat(q / d.passees)} title={q ? `${pct(q, d.passees)} des ${d.dim}` : undefined}>
                        {q ? fmt(q) : ''}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th>Taux de scrap</th>
                {r.dims.map((d) => (
                  <td key={d.dim} style={heat(d.rejets / d.passees)}>
                    {pct(d.rejets, d.passees)}
                  </td>
                ))}
              </tr>
            </tfoot>
          </table>
        </div>
      ) : (
        <p className="sb-line">
          Une seule dimension, {r.dims[0]?.dim} : {fmt(r.dims[0]?.rejets ?? 0)} scraps sur {fmt(r.dims[0]?.passees ?? 0)} ({pct(r.dims[0]?.rejets ?? 0, r.dims[0]?.passees ?? 0)}).
        </p>
      )}

    </>
  );
}

const ROTATE_KEY = 'wb-bilan-rotated';

/** The way the table was left: turned (a row per dimension) or not (a row per defect). */
const readRotated = () => {
  try {
    return localStorage.getItem(ROTATE_KEY) === '1';
  } catch {
    return false;
  }
};

/** A « 2250,5 x 6UC » label as its length and thickness; the length is NaN when there is none (« ? x 6 »). */
function splitDim(label: string) {
  const i = label.indexOf(' x ');
  const length = i < 0 ? label : label.slice(0, i);
  return { length, ep: i < 0 ? '' : label.slice(i + 3), mm: Number(length.replace(/\s/g, '').replace(',', '.')) };
}

/** Numbers first, then what follows (« 6 », « 6UC », « 8 », « 10 »). */
const byThickness = (a: string, b: string) => parseFloat(a) - parseFloat(b) || a.localeCompare(b, 'fr');

/**
 * The scraps on screen: a row per defect (its whole name), the dimensions across, grouped by
 * length (the thickness under it), a total per dimension; the m² of a cell on hover.
 */
function RejectsTable({ r }: { r: BilanRejects }) {
  const [rotated, setRotated] = useState(readRotated);
  const rotate = () => {
    setRotated(!rotated);
    track('bilan-table', rotated ? 'rotate:defects' : 'rotate:dims');
    try {
      localStorage.setItem(ROTATE_KEY, rotated ? '0' : '1');
    } catch {
      /* the choice just isn't kept */
    }
  };
  if (!r.passees) return <p className="sb-none">Rien n’est encore passé à l’unloading.</p>;
  if (!r.rejets)
    return (
      <p className="sb-rej-head">
        <strong>Aucun scrap</strong> sur {fmt(r.passees)} lites passées à l’unloading.
      </p>
    );
  // The defects from A to Z (the paper keeps them largest first).
  const defects = [...r.defects].sort((x, y) => x.defect.localeCompare(y.defect, 'fr', { numeric: true }));
  // A dimension nothing was scrapped in has nothing to say here.
  const cols = r.dims
    .filter((d) => d.rejets > 0)
    .map((d) => ({ ...d, ...splitDim(d.dim) }))
    .sort((a, b) => (Number.isNaN(a.mm) !== Number.isNaN(b.mm) ? (Number.isNaN(a.mm) ? 1 : -1) : a.mm - b.mm || 0) || a.length.localeCompare(b.length) || byThickness(a.ep, b.ep));
  const groups: { length: string; cols: typeof cols }[] = [];
  for (const c of cols) {
    const g = groups[groups.length - 1];
    if (g && g.length === c.length) g.cols.push(c);
    else groups.push({ length: c.length, cols: [c] });
  }
  const turn = (
    <button type="button" className="sb-rot" onClick={rotate} aria-label="Pivoter le tableau" title="Pivoter le tableau">
      <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M10 6a4 4 0 1 1-1.2-2.8" />
        <path d="M10 1.5v2.2H7.8" />
      </svg>
    </button>
  );
  const first = new Set(groups.map((g) => g.cols[0].dim));
  const sep = (dim: string) => (first.has(dim) ? ' is-group' : '');
  const tip = (mm: number, lites: number) => (lites && Number.isFinite(mm) ? `${m2(area(mm, lites))} m²` : undefined);
  if (rotated)
    return (
      <div className="sb-scroll">
        <table className="sb-table sb-rejects is-rotated">
          <thead>
            <tr>
              <th>
                <span className="sb-corner">Dimension {turn}</span>
              </th>
              {defects.map((d) => (
                <th key={d.defect} data-tip={d.defect} tabIndex={0}>
                  {d.defect}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {cols.map((c) => (
              <tr key={c.dim} className={first.has(c.dim) ? 'is-group' : undefined}>
                <th>{c.dim}</th>
                {defects.map((d) => (
                  <td key={d.defect} data-tip={tip(c.mm, d.byDim[c.dim])}>
                    {d.byDim[c.dim] ? fmt(d.byDim[c.dim]) : ''}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th>Total</th>
              {defects.map((d) => (
                <td key={d.defect} data-tip={`${m2(d.m2)} m²`}>
                  {fmt(d.total)}
                </td>
              ))}
            </tr>
          </tfoot>
        </table>
      </div>
    );
  return (
    <div className="sb-scroll">
      <table className="sb-table sb-rejects">
        <thead>
          <tr>
            <th rowSpan={2}>
              <span className="sb-corner">Défaut {turn}</span>
            </th>
            {groups.map((g, i) => (
              <th key={`${i}|${g.length}`} colSpan={g.cols.length} className="sb-grp is-group">
                {g.length}
              </th>
            ))}
            <th rowSpan={2} className="sb-tot">
              Total
            </th>
          </tr>
          <tr>
            {cols.map((c) => (
              <th key={c.dim} className={`sb-ep${sep(c.dim)}`}>
                {c.ep}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {defects.map((d) => (
            <tr key={d.defect}>
              <th>{d.defect}</th>
              {cols.map((c) => (
                <td key={c.dim} className={sep(c.dim).trim()} data-tip={tip(c.mm, d.byDim[c.dim])}>
                  {d.byDim[c.dim] ? fmt(d.byDim[c.dim]) : ''}
                </td>
              ))}
              <td className="sb-tot sb-strong" data-tip={`${m2(d.m2)} m²`}>
                {fmt(d.total)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Who a row to look at is for: the Loading or the Unloading operator. */
const SideTag = ({ side }: { side?: 'loading' | 'unloading' }) =>
  side ? <span className={`sb-side-tag is-${side}`}>{side === 'loading' ? 'Loading' : 'Unloading'}</span> : null;

const TickIcon = () => (
  <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M2.5 6.5l2.5 2.5 4.5-5.5" />
  </svg>
);

/** The rows to look at; with `onPick` (on screen), each one brings its cells up in Suivi.
 * With `onValidate`, a gap takes a « Valider » that opens a form like the plates': a typed comment, ✓.
 * The gaps already closed stay under them, faint, with their comment; ✕ reopens one. */
function Checks({ checks, done = [], showColour, onPick, onValidate, onUndo }: { checks: BilanCheck[]; done?: { check: BilanCheck; comment: string }[]; showColour?: boolean; onPick?: (range: string) => void; onValidate?: (key: string, comment: string) => void; onUndo?: (key: string) => void }) {
  const [asking, setAsking] = useState<string | null>(null);
  // The form being closed stays in its row while it folds away.
  const [leaving, setLeaving] = useState<string | null>(null);
  const [comment, setComment] = useState('');
  const ask = (key: string) => {
    setLeaving(asking);
    setAsking(key);
    setComment('');
  };
  const cancel = () => {
    setLeaving(asking);
    setAsking(null);
  };
  const confirm = (key: string) => {
    if (asking !== key || !comment.trim()) return;
    onValidate?.(key, comment);
    setAsking(null);
  };
  if (!checks.length && !done.length) return <p className="sb-none">Rien à signaler.</p>;
  return (
    <ul className="sb-checks">
      {checks.map((x, i) => (
        <li key={x.key ?? i}>
          <div className="sb-check-row">
          {onPick && x.range ? (
            <button type="button" className="sb-check" onClick={() => onPick(x.range as string)} title="Voir la ligne dans Suivi">
              <span className="sb-check-text">
                <SideTag side={x.side} />
                {x.text}
              </span>
              {!(onValidate && x.key) && (
                <span className="sb-go" aria-hidden="true">
                  <NextIcon size={14} />
                </span>
              )}
            </button>
          ) : (
            <span className="sb-check is-static">
              <span className="sb-check-text">
                <SideTag side={x.side} />
                {x.text}
              </span>
            </span>
          )}
          {onValidate && x.key && asking !== x.key && leaving !== x.key && (
            <button type="button" className="sb-protect-add sb-validate" onClick={() => ask(x.key as string)} aria-label={`Valider : ${x.text}`}>
              Valider
            </button>
          )}
          {onValidate && x.key && (asking === x.key || leaving === x.key) && (
            <div
              className={`sb-protect-form sb-motifs${asking === x.key ? '' : ' is-leaving'}`}
              role="group"
              aria-label="Commentaire"
              onAnimationEnd={(e) => {
                if (leaving === x.key && e.target === e.currentTarget) setLeaving(null);
              }}
              onKeyDown={(e) => {
                if (asking !== x.key) return;
                if (e.key === 'Enter' && e.target instanceof HTMLInputElement) confirm(x.key as string);
                else if (e.key === 'Escape') {
                  e.stopPropagation();
                  cancel();
                }
              }}
            >
              <input value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Commentaire" aria-label="Commentaire" maxLength={MAX_COMMENT} autoFocus />
              <button
                type="button"
                className="sb-protect-ok"
                disabled={!comment.trim()}
                onClick={() => confirm(x.key as string)}
                aria-label="Valider l’écart"
              >
                <TickIcon />
              </button>
              <button type="button" className="sb-protect-remove" onClick={cancel} aria-label="Annuler">
                <CloseIcon size={12} />
              </button>
            </div>
          )}
          {/* On a gap the chevron goes last, after « Valider »; the sentence beside it is the named button. */}
          {onValidate && x.key && onPick && x.range && (
            <button type="button" className="sb-go sb-go-last" onClick={() => onPick(x.range as string)} tabIndex={-1} aria-hidden="true">
              <NextIcon size={14} />
            </button>
          )}
          </div>
        </li>
      ))}
      {done.map(({ check, comment }) => {
        const key = check.key as string;
        return (
          <li key={key} className="sb-done">
            <span className="sb-done-tick" aria-hidden="true">
              <TickIcon />
            </span>
            <button type="button" className="sb-done-text" onClick={() => check.range && onPick?.(check.range)} title="Voir la ligne dans Suivi">
              {showColour && `${key.slice(0, key.indexOf('|'))} · `}
              {check.text} <span className="sb-done-com">· {comment}</span>
            </button>
            <button type="button" className="sb-protect-remove" onClick={() => onUndo?.(key)} aria-label={`Rouvrir : ${check.text}`} title="Rouvrir">
              <CloseIcon size={12} />
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function Section({ title, count, aside, children }: { title: string; count?: number; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="sb-section">
      <h4>
        {title}
        {count ? <span className="sb-count">{count}</span> : null}
        {aside && <span className="sb-aside">{aside}</span>}
      </h4>
      {children}
    </section>
  );
}

/** A tab's content: a colour's own figures above its rejects, or the whole shift's; then the
 * rows to look at, on screen only (`checks` isn't given on paper). */
function Panel({ colour, rejects, checks, onPick }: { colour?: BilanColour; rejects: BilanRejects; checks?: BilanCheck[]; onPick?: (range: string) => void }) {
  return (
    <>
      {colour && <Kpis t={colour.totals} sides={{ dl: colour.inDl, fl: colour.inFl }} compact />}
      <Section title="Scraps par défaut">
        <Rejects r={rejects} />
      </Section>
      {checks && (
        <Section title="À vérifier" count={checks.length}>
          <Checks checks={checks} onPick={onPick} />
        </Section>
      )}
    </>
  );
}

/** The shift's protection plates, typed in: « + Ajouter une dimension », its dimension, ✓, then its number. Never rejects. */
function ProtectionEditor({ state, onChange }: { state: ProtectionState; onChange: (next: (prev: ProtectionState) => ProtectionState) => void }) {
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState({ longueur: '', epaisseur: '' });
  const [fresh, setFresh] = useState<string | null>(null);
  const count = (raw: string) => Math.min(9999, Math.max(0, Math.round(Number(raw.replace(/\D/g, '')) || 0)));
  const ready = draft.longueur.trim() !== '' && draft.epaisseur.trim() !== '';
  const cancel = () => {
    setAdding(false);
    setDraft({ longueur: '', epaisseur: '' });
  };
  const confirm = () => {
    if (!ready) return;
    const id = newLineId();
    setFresh(id);
    onChange((p) => ({ ...p, lines: [...p.lines, { id, longueur: draft.longueur.trim(), epaisseur: draft.epaisseur.trim(), nombre: 0 }] }));
    cancel();
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') confirm();
    else if (e.key === 'Escape') {
      e.stopPropagation();
      cancel();
    }
  };
  return (
    <Section title="Plaques de protection">
      {state.lines.length > 0 && (
        <ul className="sb-protect">
          {state.lines.map((l) => (
            <li key={l.id}>
              <span className="sb-protect-dim">{dimLabel(l)}</span>
              <input
                className="sb-protect-count"
                value={String(l.nombre)}
                onChange={(e) => onChange((p) => ({ ...p, lines: p.lines.map((x) => (x.id === l.id ? { ...x, nombre: count(e.target.value) } : x)) }))}
                onFocus={(e) => e.target.select()}
                inputMode="numeric"
                aria-label={`Nombre de plaques ${dimLabel(l)}`}
                autoFocus={fresh === l.id}
              />
              <button type="button" className="sb-protect-remove" onClick={() => onChange((p) => ({ ...p, lines: p.lines.filter((x) => x.id !== l.id) }))} aria-label={`Retirer ${dimLabel(l)}`}>
                <CloseIcon size={12} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {adding ? (
        <div className="sb-protect-form" onKeyDown={onKey}>
          <input value={draft.longueur} onChange={(e) => setDraft((d) => ({ ...d, longueur: e.target.value }))} inputMode="numeric" placeholder="Long." aria-label="Longueur en mm" autoFocus maxLength={20} />
          <span aria-hidden="true">x</span>
          <input value={draft.epaisseur} onChange={(e) => setDraft((d) => ({ ...d, epaisseur: e.target.value }))} placeholder="Ép." aria-label="Épaisseur" maxLength={20} />
          <button type="button" className="sb-protect-ok" onClick={confirm} disabled={!ready} aria-label="Valider la dimension">
            <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M2.5 6.5l2.5 2.5 4.5-5.5" />
            </svg>
          </button>
          <button type="button" className="sb-protect-remove" onClick={cancel} aria-label="Annuler">
            <CloseIcon size={12} />
          </button>
        </div>
      ) : (
        <button type="button" className="sb-protect-add" onClick={() => setAdding(true)}>
          + Ajouter une dimension
        </button>
      )}
    </Section>
  );
}

/** Protection plates on paper, or over several shifts: totals by dimension. */
function ProtectionSummary({ states }: { states: ProtectionState[] }) {
  const dims = byDimension(states);
  const total = dims.reduce((n, d) => n + d.nombre, 0);
  return (
    <Section title="Plaques de protection" aside={total ? `${fmt(total)} au total · hors rejets` : undefined}>
      {dims.length ? (
        <table className="sb-table sb-protect-table">
          <thead>
            <tr>
              <th>Dimension</th>
              <th>Plaques</th>
            </tr>
          </thead>
          <tbody>
            {dims.map((d) => (
              <tr key={d.dim}>
                <th>{d.dim}</th>
                <td className="sb-strong">{fmt(d.nombre)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="sb-none">Aucune plaque de protection.</p>
      )}
    </Section>
  );
}

const dayLabel = (iso: string) => iso.split('-').reverse().join('/');
const shortDay = (iso: string) => iso.split('-').reverse().slice(0, 2).join('/');
const ALL = -1;

/** 06:00 on `date` to 06:00 the next day. */
const daySpan = (date: string) => `du ${shortDay(date)} 06:00 au ${shortDay(addDaysISO(date, 1))} 06:00`;

/** A Δ badge: red when the gap isn't zero. */
const Delta = ({ t }: { t: BilanTotals }) => <span className={`sb-delta${t.delta ? ' is-bad' : ''}`}>Δ {fmt(t.delta)}</span>;

/**
 * The whole and each colour as a list on the left (with `side` under it), the
 * selection's figures on the right: `lead` above them, then the four tiles and the scraps. The rows to look at come as a bar above, opening on their list.
 */
function BilanBody({ bilan, allLabel, onPick, showChecks, lead, side, validations, onValidations }: { bilan: SuiviBilan; allLabel: string; onPick?: (range: string) => void; showChecks: boolean; lead?: ReactNode; side?: ReactNode; validations?: ValidationState; onValidations?: (next: (prev: ValidationState) => ValidationState) => void }) {
  const [sel, setSel] = useState(ALL);
  const [open, setOpen] = useState(false);
  const colours = bilan.colours;
  const several = colours.length > 1;
  const current = several && sel !== ALL ? colours[Math.min(sel, colours.length - 1)] : undefined;
  const checks = current ? current.checks : bilan.checks;
  const { open: toCheck, done } = splitChecks(showChecks ? checks : [], validations ?? EMPTY_VALIDATIONS);
  const n = toCheck.length;
  return (
    <>
      {(n > 0 || done.length > 0) && (
        <div className="sb-alert">
          <button type="button" className={`sb-alert-bar${n ? '' : ' is-quiet'}`} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
            {n > 0 ? (
              <>
                <span className="sb-count">{n}</span>
                <strong>
                  {n} ligne{n > 1 ? 's' : ''} à vérifier
                </strong>
                {done.length > 0 && <span className="sb-alert-also">· {done.length} validé{done.length > 1 ? 's' : ''}</span>}
              </>
            ) : (
              <span>
                {done.length} écart{done.length > 1 ? 's' : ''} validé{done.length > 1 ? 's' : ''}
              </span>
            )}
            <span className="sb-alert-go">{open ? 'Masquer' : 'Voir'}</span>
          </button>
          {/* Kept in the page so it can fold back; folded, CSS hides it. */}
          <div className={`sb-unfold${open ? ' is-open' : ''}`}>
            <div>
              <Checks
                checks={toCheck}
                done={done}
                showColour={several && !current}
                onPick={onPick}
                onValidate={onValidations && ((key, comment) => onValidations((p) => validate(p, key, comment)))}
                onUndo={onValidations && ((key) => onValidations((p) => unvalidate(p, key)))}
              />
            </div>
          </div>
        </div>
      )}
      <div className={`sb-layout${several || side ? '' : ' is-single'}`}>
        {(several || side) && (
          <div className="sb-side">
            {several && (
              <div className="sb-nav" role="tablist" aria-label="Couleurs">
                <button type="button" role="tab" aria-selected={!current} className={`sb-nav-item${!current ? ' active' : ''}`} onClick={() => setSel(ALL)}>
                  <span className="sb-nav-name">{allLabel}</span>
                  <Delta t={bilan.totals} />
                </button>
                {colours.map((c, i) => (
                  <button
                    key={c.name}
                    type="button"
                    role="tab"
                    aria-selected={c === current}
                    className={['sb-nav-item', c === current && 'active', c.none && 'is-none'].filter(Boolean).join(' ')}
                    onClick={() => setSel(i)}
                  >
                    <span className="sb-nav-name">{c.name}</span>
                    {c.inDl && c.inFl && <Delta t={c.totals} />}
                  </button>
                ))}
              </div>
            )}
            {side}
          </div>
        )}
        <div className="sb-main" role={several ? 'tabpanel' : undefined} key={current?.name ?? 'all'}>
          {lead}
          {current ? <Kpis t={current.totals} sides={{ dl: current.inDl, fl: current.inFl }} /> : <Kpis t={bilan.totals} />}
          <div className="sb-card">
            <RejectsTable r={current ? current.rejects : bilan.rejects} />
          </div>

        </div>
      </div>
    </>
  );
}

/**
 * The day's three shifts side by side: who worked, what went through, the gap each left.
 * On screen in m², the lites on hover; on paper, with no hover, in lites.
 */
function ShiftsTable({ day, protection, screen }: { day: DayBilan; protection?: Map<string, number>; screen?: boolean }) {
  const head = (label: string) => (screen ? <th>{label} <span className="sb-unit">m²</span></th> : <th>{label}</th>);
  const cell = (lites: number, area: number, bad?: boolean) =>
    screen ? (
      <td className={bad ? 'is-bad' : undefined} data-tip={`${fmt(lites)} lites`}>{m2Whole(area)}</td>
    ) : (
      <td className={bad ? 'is-bad' : undefined}>{fmt(lites)}</td>
    );
  const table = (
    <div className="sb-scroll">
        <table className="sb-table sb-shifts">
          <thead>
            <tr>
              <th>Poste</th>
              {head('Loading')}
              {head('Unloading')}
              {head('Scraps')}
              {!screen && <th>Taux</th>}
              {head('Delta')}
              {protection && <th>Protection</th>}
            </tr>
          </thead>
          <tbody>
            {day.shifts.map((s) => {
              const t = s.bilan?.totals;
              return (
                <tr key={s.key}>
                  <th>
                    {s.label} · {s.poste}
                    {!screen && <span className="sb-shift-hours">{s.hours}</span>}
                  </th>
                  {!t || s.bilan?.empty ? (
                    <td colSpan={screen ? 4 : 5} className="sb-shift-none">
                      {!s.bilan && day.status === 'loading' ? 'lecture…' : 'rien de saisi'}
                    </td>
                  ) : (
                    <>
                      {cell(t.dl, t.dlM2)}
                      {cell(t.fl, t.flM2)}
                      {cell(t.rejets, t.rejetsM2)}
                      {!screen && <td>{pct(t.rejets, t.fl + t.rejets)}</td>}
                      {cell(t.delta, t.deltaM2, !!t.delta)}
                    </>
                  )}
                  {protection && <td className="sb-protect-col">{protection.get(s.poste) ? fmt(protection.get(s.poste) as number) : '—'}</td>}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
  );
  return screen ? <div className="sb-card">{table}</div> : <Section title="Par poste">{table}</Section>;
}

/** The day's protection plates: the shift on screen as it is being typed, the other two as read. */
function useDayProtection(part: Partition, live: ProtectionState, enabled: boolean) {
  const shifts = dayShifts(part.date);
  const read = useProtectionOf(
    shifts.map((x) => ({ date: part.date, poste: x.poste })),
    enabled,
  );
  const of = (poste: string) => (poste === part.poste ? live : (read.get(`${part.date}|${poste}`) ?? { lines: [], comment: '' }));
  return {
    states: shifts.map((x) => of(x.poste)),
    totals: new Map(shifts.map((x) => [x.poste, totalOf(of(x.poste))])),
  };
}

interface BilanSheetProps {
  part: Partition;
  shiftLabel: string;
  scope: BilanScope;
  onScope: (scope: BilanScope) => void;
  onClose: () => void;
  /** Prints the bilan alone, whatever page is under the sheet. */
  onPrint: () => void;
  /** A row to look at was picked: bring its tab up (the row comes into view there). */
  /** Brings `range` up in Suivi ("Suivi!N47:AA47"). */
  onShowRow: (range: string) => void;
  /** The gaps of this shift already closed. */
  validations: ValidationState;
  onValidations: (next: (prev: ValidationState) => ValidationState) => void;
}

export function BilanSheet({ part, shiftLabel, scope, onScope, onClose, onPrint, onShowRow, validations, onValidations }: BilanSheetProps) {
  const bilan = useBilan(part, true);
  const day = useDayBilan(part.date, part, scope === 'jour');
  const [protection, setProtection] = useProtection(part);
  const sheetRef = useRef<HTMLDivElement>(null);
  // How the table is read: counted once per opening, when there is a table to read.
  const counted = useRef(false);
  const hasTable = scope === 'poste' && !!bilan && !bilan.empty && bilan.rejects.rejets > 0;
  useEffect(() => {
    if (!hasTable || counted.current) return;
    counted.current = true;
    track('bilan-table', readRotated() ? 'open:dims' : 'open:defects');
  }, [hasTable]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  // A row to look at: the sheet makes way for its tab, on that row.
  const pick = (range: string) => {
    onClose();
    onShowRow(range);
  };
  const single = bilan && bilan.colours.length === 1 ? bilan.colours[0] : undefined;
  const printable = scope === 'jour' ? !!day && !day.bilan.empty : !!bilan && !bilan.empty;

  return (
    <>
      <div className="sheet-backdrop" onClick={onClose} />
      <div className="sheet sb-sheet" ref={sheetRef} role="dialog" aria-modal="true" aria-label={scope === 'jour' ? `Bilan du ${dayLabel(part.date)}` : 'Bilan du poste'}>
        <TipLayer root={sheetRef} />
        <div className="grabber" />
        <div className="sheet-head">
          <div className="sheet-head-titles">
            <h3>Bilan</h3>
            <span className="sheet-head-sub">
              {scope === 'jour'
                ? daySpan(part.date)
                : `Poste ${part.poste} du ${dayLabel(part.date)} · ${shiftLabel}${single && !single.none ? ` · ${single.name}` : ''}`}
            </span>
          </div>
          <div className="sheet-head-actions">
            <div className="seg sb-scope" role="group" aria-label="Période du bilan">
              <button type="button" className={scope === 'poste' ? 'active' : ''} aria-pressed={scope === 'poste'} onClick={() => onScope('poste')}>
                Poste {part.poste} · {shiftLabel}
              </button>
              <button type="button" className={scope === 'jour' ? 'active' : ''} aria-pressed={scope === 'jour'} onClick={() => onScope('jour')}>
                Journée du {shortDay(part.date)}
              </button>
            </div>
            <button type="button" className="btn ghost mini" onClick={onPrint} disabled={!printable}>
              Imprimer
            </button>
            <button type="button" className="btn ghost icon" onClick={onClose} aria-label="Fermer">
              <CloseIcon />
            </button>
          </div>
        </div>

        {scope === 'jour' ? (
          !day ? null : (
            <div className="sb">
              {day.status !== 'ready' && (
                <p className="sb-day-status">{day.status === 'loading' ? 'Lecture des autres postes…' : `Autres postes illisibles (${day.error}) : le bilan ne compte que ceux affichés.`}</p>
              )}
              <BilanBody key="jour" bilan={day.bilan} allLabel="Toute la journée" showChecks={false} lead={<ShiftsTable day={day} screen />} />
            </div>
          )
        ) : !bilan || bilan.empty ? (
          <div className="sb">
            <p className="sb-none">{!bilan ? 'Chargement du poste…' : 'Rien de saisi pour ce poste dans Loading ni Unloading.'}</p>
            <ProtectionEditor state={protection} onChange={setProtection} />
          </div>
        ) : (
          <div className="sb">
            <BilanBody key="poste" bilan={bilan} allLabel="Tout le poste" onPick={pick} showChecks side={<ProtectionEditor state={protection} onChange={setProtection} />} validations={validations} onValidations={onValidations} />
          </div>
        )}
      </div>
    </>
  );
}

/**
 * The header's Bilan button, an icon beside the calculator and the printer,
 * on every page: `onOpen` opens the sheet over it. The badge counts the rows
 * to look at once the shift's records are known.
 */
export function BilanHeaderButton({ part, validations, onOpen }: { part: Partition | null; validations: ValidationState; onOpen: () => void }) {
  const n = useToCheck(part, validations);
  return (
    <button
      type="button"
      className="btn ghost icon sb-open"
      onClick={onOpen}
      aria-label={n ? `Bilan du poste, ${n} ligne${n > 1 ? 's' : ''} à vérifier` : 'Bilan du poste'}
      title={n ? `Bilan du poste · ${n} ligne${n > 1 ? 's' : ''} à vérifier` : 'Bilan du poste'}
    >
      <BilanIcon />
      {n > 0 && (
        <span className="sb-count sb-badge" aria-hidden="true">
          {n > 99 ? '99+' : n}
        </span>
      )}
    </button>
  );
}

interface BilanPrintProps {
  part: Partition;
  shiftLabel: string;
  dateLabel: string;
  scope: BilanScope;
}

/** The figures, then the rejects: for the whole, then every colour in turn when there are several. */
function PrintBody({ bilan, wholeTitle, children }: { bilan: SuiviBilan; wholeTitle: string; children?: ReactNode }) {
  if (bilan.empty)
    return (
      <>
        <p className="sb-none">Rien de saisi.</p>
        {children}
      </>
    );
  const several = bilan.colours.length > 1;
  return (
    <>
      <Kpis t={bilan.totals} />
      {children}
      {several ? (
        <>
          <Section title={wholeTitle}>
            <Rejects r={bilan.rejects} />
          </Section>
          {bilan.colours.map((c) => (
            <div key={c.name} className="sb-print-colour">
              <h2>{c.name}</h2>
              <Panel colour={c} rejects={c.rejects} />
            </div>
          ))}
        </>
      ) : (
        <Panel rejects={bilan.rejects} />
      )}
    </>
  );
}

/** The bilan on paper, the shift's or the day's: what printing from the sheet, Loading or Unloading gives. */
export function BilanPrint({ part, shiftLabel, dateLabel, scope }: BilanPrintProps) {
  const bilan = useBilan(part);
  const day = useDayBilan(part.date, part, scope === 'jour');
  const [protection] = useProtection(part);
  const dayProtection = useDayProtection(part, protection, scope === 'jour');
  // The time it goes to paper (`beforeprint`, where the engine fires it; the
  // last render otherwise).
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const tick = () => setNow(new Date());
    window.addEventListener('beforeprint', tick);
    return () => window.removeEventListener('beforeprint', tick);
  }, []);
  const printed = now.toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' });
  const colourNames = (b: SuiviBilan) => b.colours.filter((c) => !c.none).map((c) => c.name).join(', ') || '—';

  if (scope === 'jour') {
    if (!day) return null;
    return (
      <section className="sb sb-print print-only">
        <div className="print-header">
          <h1>Bilan du {dateLabel}</h1>
          <div className="meta">
            <span>
              <strong>Période :</strong> {daySpan(part.date)}
            </span>
            <span>
              <strong>Postes :</strong> {day.shifts.map((s) => `${s.label} ${s.poste}`).join(', ')}
            </span>
            <span>
              <strong>Couleurs :</strong> {colourNames(day.bilan)}
            </span>
            <span>
              <strong>Imprimé le</strong> {printed}
            </span>
          </div>
        </div>
        <PrintBody bilan={day.bilan} wholeTitle="Scraps de la journée">
          <ShiftsTable day={day} protection={dayProtection.totals} />
          <ProtectionSummary states={dayProtection.states} />
        </PrintBody>
      </section>
    );
  }

  if (!bilan) return null;
  return (
    <section className="sb sb-print print-only">
      <div className="print-header">
        <h1>
          Bilan · Poste {part.poste} · {shiftLabel}
        </h1>
        <div className="meta">
          <span>
            <strong>Date :</strong> {dateLabel}
          </span>
          <span>
            <strong>Couleurs :</strong> {colourNames(bilan)}
          </span>
          <span>
            <strong>Imprimé le</strong> {printed}
          </span>
        </div>
      </div>
      <PrintBody bilan={bilan} wholeTitle="Scraps du poste">
        <ProtectionSummary states={[protection]} />
      </PrintBody>
    </section>
  );
}
