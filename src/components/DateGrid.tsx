// The shift menu's calendar (ShiftPicker.tsx): months one under the other,
// opened on the selected day's. The browser's own picker could be neither
// dressed like the app nor kept in French.

import { useLayoutEffect, useRef } from 'react';
import { calendarMonths, formatDay } from '../lib/shiftMenu';

interface DateGridProps {
  /** The running shift's day: nothing after it can be picked. */
  last: string;
  selected: string;
  onPick: (day: string) => void;
}

const WEEKDAYS = ['L', 'M', 'M', 'J', 'V', 'S', 'D'];

export default function DateGrid({ last, selected, onPick }: DateGridProps) {
  const scroll = useRef<HTMLDivElement>(null);

  // The running month sits at the bottom; an earlier one is brought to the top.
  useLayoutEffect(() => {
    const box = scroll.current;
    if (!box) return;
    const month = selected.slice(0, 7);
    const block = month === last.slice(0, 7) ? null : box.querySelector<HTMLElement>(`[data-month="${month}"]`);
    box.scrollTop = block ? block.offsetTop : box.scrollHeight;
  }, []);

  return (
    <>
      <div className="sp-weekdays" aria-hidden="true">
        {WEEKDAYS.map((d, i) => (
          <span key={i}>{d}</span>
        ))}
      </div>
      <div className="sp-months" ref={scroll}>
        {/* Back to January of the year before. */}
        {calendarMonths(`${Number(last.slice(0, 4)) - 1}-01`, last).map(({ month, lead, days }) => (
          <section key={month} data-month={month}>
            <div className="sp-day">{formatDay(`${month}-01`, { month: 'long', year: 'numeric' })}</div>
            <div className="sp-dates">
              {days.map((day, i) => (
                <button
                  key={day}
                  type="button"
                  className={`sp-cell${day === last ? ' is-running' : ''}`}
                  style={i === 0 ? { gridColumnStart: lead + 1 } : undefined}
                  data-date={day}
                  disabled={day > last}
                  aria-current={day === selected ? 'date' : undefined}
                  onClick={() => onPick(day)}
                >
                  <span>{Number(day.slice(8))}</span>
                </button>
              ))}
            </div>
          </section>
        ))}
      </div>
    </>
  );
}
