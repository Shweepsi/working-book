// The header's shift picker: the day (‹ › by day, the calendar on a tap), the
// shift (‹ › shift by shift, across midnight) and « Live » back to now.

import { addDaysISO, dateFromISO } from '../lib/shiftCalendar';
import type { Poste, ShiftKey } from '../types';
import { LiveIcon, NextIcon, PrevIcon } from './icons';

// Built once: the header re-renders with most of the app's state.
const dayFormat = (options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: 'numeric', timeZone: 'UTC', ...options });
const DAY = dayFormat({ month: 'short' });
const DAY_AND_YEAR = dayFormat({ month: 'short', year: 'numeric' });
const NIGHT_END = dayFormat({});

interface ShiftPickerProps<K extends ShiftKey> {
  date: string;
  shiftKey: K;
  live: { date: string; shiftKey: K };
  /** The day's shifts in order, with the poste that works each. */
  shifts: readonly { key: K; label: string; poste: Poste | null }[];
  onDate: (date: string) => void;
  onShift: (key: K) => void;
  /** The previous or next shift in time. */
  onStep: (delta: 1 | -1) => void;
  onLive: () => void;
}

export default function ShiftPicker<K extends ShiftKey>({ date, shiftKey, live, shifts, onDate, onShift, onStep, onLive }: ShiftPickerProps<K>) {
  const rank = (key: K) => shifts.findIndex((s) => s.key === key);
  const away = date !== live.date || shiftKey !== live.shiftKey;
  const past = date < live.date || (date === live.date && rank(shiftKey) < rank(live.shiftKey));
  // The night belongs to the day it starts on: say where it ends.
  const end = shiftKey === 'N' ? NIGHT_END.format(dateFromISO(addDaysISO(date, 1))) : null;
  const note = away
    ? `${past ? 'passé' : 'à venir'}${end ? ` · fin ${end}` : ''}`
    : end
      ? `nuit jusqu’au ${end}`
      : 'en cours';
  const format = date.slice(0, 4) === live.date.slice(0, 4) ? DAY : DAY_AND_YEAR;

  return (
    // One block in the header: when the line is short, the day and its shift wrap together.
    <div className="shift-picker">
      <div className={`date-nav${away ? ' is-away' : ''}`} role="group" aria-label="Date">
        <button type="button" className="btn ghost icon" onClick={() => onDate(addDaysISO(date, -1))} aria-label="Jour précédent" title="Jour précédent">
          <PrevIcon />
        </button>
        <label className="date-day" title="Choisir une date">
          <span>{format.format(dateFromISO(date))}</span>
          <small>{note}</small>
          <input
            type="date"
            aria-label="Date"
            value={date}
            onClick={(e) => {
              try {
                e.currentTarget.showPicker();
              } catch {
                // No picker to open this way: the field itself takes the tap.
              }
            }}
            // « Effacer » in the native calendar hands back an empty string.
            onChange={(e) => e.target.value && onDate(e.target.value)}
          />
        </label>
        <button type="button" className="btn ghost icon" onClick={() => onDate(addDaysISO(date, 1))} aria-label="Jour suivant" title="Jour suivant">
          <NextIcon />
        </button>
      </div>

      <div className="shift-bar">
        <div className="shift-switch" role="group" aria-label="Poste">
          <button type="button" className="btn ghost icon" onClick={() => onStep(-1)} aria-label="Poste précédent" title="Poste précédent (←)">
            <PrevIcon />
          </button>
          {shifts.map((s) => {
            const isLive = date === live.date && live.shiftKey === s.key;
            return (
              <button
                key={s.key}
                type="button"
                className={`shift-chip ${shiftKey === s.key ? 'active' : ''} ${isLive ? 'is-live' : ''} shift-${s.key}`}
                onClick={() => onShift(s.key)}
                aria-pressed={shiftKey === s.key}
                title={isLive ? `${s.label} · Poste ${s.poste} · en cours` : `${s.label} · Poste ${s.poste}`}
              >
                {isLive && <span className="live-dot" aria-hidden="true" />}
                <span className="shift-name">{s.label}</span>
                <span className="shift-poste">{s.poste}</span>
              </button>
            );
          })}
          <button type="button" className="btn ghost icon" onClick={() => onStep(1)} aria-label="Poste suivant" title="Poste suivant (→)">
            <NextIcon />
          </button>
        </div>
        <button
          type="button"
          className={`live-btn${away ? ' is-away' : ''}`}
          onClick={onLive}
          aria-current={away ? undefined : 'true'}
          title={away ? 'Aller au poste en cours (T)' : 'Poste en cours'}
        >
          <LiveIcon size={14} />
          Live
        </button>
      </div>
    </div>
  );
}
