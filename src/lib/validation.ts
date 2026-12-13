// Closing a dimension gap: the operator types why (cut glass, the other shift…)
// and it leaves the count. Only those checks carry a `gap`; its key holds the
// colour and the sentence, so new figures bring the gap back.

import type { BilanCheck } from './suiviBilan.ts';

export interface Validation {
  key: string;
  comment: string;
}

export interface ValidationState {
  items: Validation[];
}

/** The longest key the Worker takes. */
const MAX_KEY = 300;

/** A dimension gap: `id` whatever its figures, `key` what it is closed under. */
export const closable = (colour: string, dim: string, text: string) => ({
  colour,
  id: `${colour}|${dim}`,
  key: `${colour.slice(0, 80)}|${text}`.slice(0, MAX_KEY),
});

export const EMPTY_VALIDATIONS: ValidationState = { items: [] };

/** What the Worker takes: the oldest go first beyond that. */
const MAX_ITEMS = 100;
export const MAX_COMMENT = 200;

/** Whatever is stored, in shape (an old or foreign value reads as empty). */
export function normalizeValidations(v: unknown): ValidationState {
  const items = (v as { items?: unknown } | null)?.items;
  if (!Array.isArray(items)) return EMPTY_VALIDATIONS;
  return {
    items: items.filter((x): x is Validation => !!x && typeof x === 'object' && typeof (x as Validation).key === 'string' && typeof (x as Validation).comment === 'string' && !!(x as Validation).comment),
  };
}

export const unvalidate = (s: ValidationState, key: string): ValidationState => ({ items: s.items.filter((x) => x.key !== key) });

export const validate = (s: ValidationState, key: string, comment: string): ValidationState => {
  const text = comment.trim().slice(0, MAX_COMMENT);
  return text ? { items: [...unvalidate(s, key).items, { key, comment: text }].slice(-MAX_ITEMS) } : s;
};

/** The checks still to look at, and those closed with their comment. */
export function splitChecks(checks: BilanCheck[], s: ValidationState): { open: BilanCheck[]; done: { check: BilanCheck; comment: string }[] } {
  const comments = new Map(s.items.map((x) => [x.key, x.comment]));
  const open: BilanCheck[] = [];
  const done: { check: BilanCheck; comment: string }[] = [];
  for (const check of checks) {
    const comment = check.gap && comments.get(check.gap.key);
    if (comment) done.push({ check, comment });
    else open.push(check);
  }
  return { open, done };
}
