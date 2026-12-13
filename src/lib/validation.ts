// Closing a dimension gap: the operator says why (cut glass, the other shift…)
// and it leaves the count. Only those checks carry a `key`; it holds the colour
// and the sentence, so new figures bring the gap back.

import type { BilanCheck } from './suiviBilan.ts';

export const MOTIFS = [
  { id: 'decoupe', label: 'Découpe' },
  { id: 'autre-poste', label: 'Autre poste' },
  { id: 'autre', label: 'Autre' },
] as const;

export type Motif = (typeof MOTIFS)[number]['id'];

export interface Validation {
  key: string;
  motif: Motif;
}

export interface ValidationState {
  items: Validation[];
}

export const EMPTY_VALIDATIONS: ValidationState = { items: [] };

/** What the Worker takes: the oldest go first beyond that. */
const MAX_ITEMS = 100;

export const motifLabel = (id: Motif) => MOTIFS.find((m) => m.id === id)?.label ?? id;

/** Whatever is stored, in shape (an old or foreign value reads as empty). */
export function normalizeValidations(v: unknown): ValidationState {
  const items = (v as { items?: unknown } | null)?.items;
  if (!Array.isArray(items)) return EMPTY_VALIDATIONS;
  return {
    items: items.filter((x): x is Validation => !!x && typeof x === 'object' && typeof (x as Validation).key === 'string' && MOTIFS.some((m) => m.id === (x as Validation).motif)),
  };
}

export const unvalidate = (s: ValidationState, key: string): ValidationState => ({ items: s.items.filter((x) => x.key !== key) });

export const validate = (s: ValidationState, key: string, motif: Motif): ValidationState => ({
  items: [...unvalidate(s, key).items, { key, motif }].slice(-MAX_ITEMS),
});

/** The checks still to look at, and those closed with their reason. */
export function splitChecks(checks: BilanCheck[], s: ValidationState): { open: BilanCheck[]; done: { check: BilanCheck; motif: Motif }[] } {
  const motifs = new Map(s.items.map((x) => [x.key, x.motif]));
  const open: BilanCheck[] = [];
  const done: { check: BilanCheck; motif: Motif }[] = [];
  for (const check of checks) {
    const motif = check.key ? motifs.get(check.key) : undefined;
    if (motif) done.push({ check, motif });
    else open.push(check);
  }
  return { open, done };
}
