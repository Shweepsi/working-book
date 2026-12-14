// The header's shift picker: the date (‹ › by day), the
// shift (‹ › shift by shift, across midnight) and the live button back to now.

import { addDaysISO } from '../lib/shiftCalendar';
import type { Poste, ShiftKey } from '../types';
import { LiveIcon, NextIcon, PrevIcon } from './icons';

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
  const away = date !== live.date || shiftKey !== live.shiftKey;

  return (
    // One block in the header: when the line is short, the day and its shift wrap together.
    <div className="shift-picker">
      <div className="date-nav" role="group" aria-label="Date">
        <button type="button" className="btn ghost icon" onClick={() => onDate(addDaysISO(date, -1))} aria-label="Jour précédent" title="Jour précédent">
          <PrevIcon />
        </button>
        <input
          type="date"
          className="date-input"
          aria-label="Date"
          value={date}
          // « Effacer » in the native calendar hands back an empty string.
          onChange={(e) => e.target.value && onDate(e.target.value)}
        />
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
          aria-label={away ? 'Aller au poste en cours' : 'Poste en cours'}
          title={away ? 'Aller au poste en cours (T)' : 'Poste en cours'}
        >
          <LiveIcon />
        </button>
      </div>
    </div>
  );
}
