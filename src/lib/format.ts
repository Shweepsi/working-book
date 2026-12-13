// Number and stamp formats: the schedule's two printouts, and the bilan.
//
// The printouts are read side by side by the same people: a thousands separator or a
// date written one way on the detailed sheet and another on the récap reads as
// two different reports. Both were spelled out twice, once per component, and
// had already drifted — one of the two copies grew a guard against a missing
// number, the other didn't.

const numbers = new Map<string, Intl.NumberFormat>();

/** The fr-FR formatter for this precision, built once: `toLocaleString` with
 * options builds one per call, too dear for the bilan's figures. */
export function frNumber(maximumFractionDigits: number, useGrouping = true): Intl.NumberFormat {
  const key = `${maximumFractionDigits}${useGrouping ? 'g' : ''}`;
  let f = numbers.get(key);
  // Grouping is left to the locale's default: `useGrouping: true` means « always ».
  if (!f) numbers.set(key, (f = new Intl.NumberFormat('fr-FR', { maximumFractionDigits, ...(useGrouping ? {} : { useGrouping: false }) })));
  return f;
}

/** fr-FR, fixed decimals. Anything unusable prints as nothing rather than as "NaN". */
export function fmtNum(n: number | null | undefined, digits = 0): string {
  if (n == null || !Number.isFinite(n)) return '';
  return n.toLocaleString('fr-FR', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

/** "08/08/2026 06:12" — the provenance stamp both sheets open on. */
export function fmtStamp(when: string | number | Date): string {
  return new Date(when).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' });
}
