// The header's shift picker without its UI (components/ShiftPicker.tsx).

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

/** One wheel notch or one trackpad flick is one step: the first event of a
 *  burst that moves enough counts, the momentum behind it does not. */
export function wheelGate(quietMs = 200): (time: number, delta: number) => boolean {
  let last = -Infinity;
  let done = false;
  return (time, delta) => {
    if (time - last > quietMs) done = false;
    last = time;
    if (done || Math.abs(delta) < 4) return false;
    done = true;
    return true;
  };
}

/** Says when a row is there to be read: once it has stayed in view `ms` (a scroll
 *  passing over it doesn't count), and no longer as soon as it leaves. */
export function dwell(say: (on: boolean) => void, ms = 250): (inView: boolean) => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return (inView) => {
    clearTimeout(timer);
    if (inView) timer = setTimeout(() => say(true), ms);
    else say(false);
  };
}

/** « Lundi 14 décembre », capitalised, from an ISO day. */
export function formatDay(iso: string, options: Intl.DateTimeFormatOptions): string {
  const text = new Date(`${iso}T00:00:00Z`).toLocaleDateString('fr-FR', { ...options, timeZone: 'UTC' });
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** The calendar's months from `first` (YYYY-MM) to the one of `last`, weeks
 *  starting on Monday (`lead`: the blank cells before the 1st). The days stop
 *  with the week of `last`: nothing below it could be picked. */
export function calendarMonths(first: string, last: string): { month: string; lead: number; days: string[] }[] {
  const weekday = (iso: string) => (new Date(`${iso}T00:00:00Z`).getUTCDay() + 6) % 7;
  const end = addDays(last, 6 - weekday(last));
  const months = [];
  for (let start = `${first}-01`; start <= last; ) {
    const month = start.slice(0, 7);
    const days = [];
    let day = start;
    for (; day.startsWith(month) && day <= end; day = addDays(day, 1)) days.push(day);
    months.push({ month, lead: weekday(start), days });
    start = day;
  }
  return months;
}
