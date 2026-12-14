// The shifts the header's menu lists (components/ShiftPicker.tsx).

import type { ShiftKey } from '../types';

export type DayShiftKey = Exclude<ShiftKey, 'R'>;

/** The day's shifts in time order; the night belongs to the day it starts on. */
const ORDER: readonly DayShiftKey[] = ['M', 'A', 'N'];
const DAY_MS = 24 * 60 * 60 * 1000;

const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);

/** Whether `a` comes later than `b`: nothing may go past the running shift. */
export function isAfter(a: { date: string; shiftKey: DayShiftKey }, b: { date: string; shiftKey: DayShiftKey }): boolean {
  return a.date > b.date || (a.date === b.date && ORDER.indexOf(a.shiftKey) > ORDER.indexOf(b.shiftKey));
}

/** Days newest first from `from` (the running shift's day or an earlier one),
 *  with the shifts up to the running one. */
export function menuDays(from: string, live: { date: string; shiftKey: DayShiftKey }, count: number): { date: string; keys: DayShiftKey[] }[] {
  return Array.from({ length: count }, (_, i) => {
    const date = addDays(from, -i);
    const upTo = date === live.date ? ORDER.indexOf(live.shiftKey) + 1 : ORDER.length;
    return { date, keys: ORDER.slice(0, upTo).reverse() };
  });
}
