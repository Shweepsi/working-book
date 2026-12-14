// The shifts the header's menu lists (components/ShiftPicker.tsx).

import type { ShiftKey } from '../types';

export type DayShiftKey = Exclude<ShiftKey, 'R'>;

/** The day's shifts in time order; the night belongs to the day it starts on. */
const ORDER: readonly DayShiftKey[] = ['M', 'A', 'N'];
const DAY_MS = 24 * 60 * 60 * 1000;

const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);

/** Days newest first from `from`: the shifts up to the running one, and whole
 *  days when `from` is ahead of it. */
export function menuDays(from: string, live: { date: string; shiftKey: DayShiftKey }, count: number): { date: string; keys: DayShiftKey[] }[] {
  return Array.from({ length: count }, (_, i) => {
    const date = addDays(from, -i);
    const upTo = date === live.date ? ORDER.indexOf(live.shiftKey) + 1 : ORDER.length;
    return { date, keys: ORDER.slice(0, upTo).reverse() };
  });
}
