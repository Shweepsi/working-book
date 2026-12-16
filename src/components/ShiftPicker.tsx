// The header's shift picker: one capsule (team, day, shift) with the live button
// inside it. The capsule opens the last shifts, day by day, over a button to the
// calendar; swiping or scrolling over it steps shift by shift.

import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import { addDaysISO, POSTES, shiftFor } from '../lib/shiftCalendar';
import { formatDay, menuDays, wheelGate, type DayShiftKey } from '../lib/shiftMenu';
import DateGrid from './DateGrid';
import { CalendarIcon, LiveIcon } from './icons';
import RowCount from './RowCount';

interface ShiftPickerProps {
  date: string;
  shiftKey: DayShiftKey;
  live: { date: string; shiftKey: DayShiftKey };
  shifts: readonly { key: DayShiftKey; label: string }[];
  onSelect: (date: string, key: DayShiftKey) => void;
  /** The previous or next shift in time. */
  onStep: (delta: 1 | -1) => void;
  onLive: () => void;
  /** Each shift of the menu shows how many rows it has left to check. */
  counts?: boolean;
}

const teamOn = (date: string, key: DayShiftKey) => POSTES.find((p) => shiftFor(p, date).key === key) ?? null;

export default function ShiftPicker({ date, shiftKey, live, shifts, onSelect, onStep, onLive, counts }: ShiftPickerProps) {
  const [open, setOpen] = useState(false);
  const [ping, setPing] = useState(0);
  // A day chosen in the calendar: the list scrolls to it.
  const [shown, setShown] = useState<string | null>(null);
  const [calendar, setCalendar] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const main = useRef<HTMLButtonElement>(null);
  const face = useRef<HTMLSpanElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const dragFrom = useRef<number | null>(null);
  const swiped = useRef(false);
  const step = useRef(onStep);
  step.current = onStep;

  const away = date !== live.date || shiftKey !== live.shiftKey;
  const team = teamOn(date, shiftKey);
  const label = (key: DayShiftKey) => shifts.find((s) => s.key === key)?.label;
  const otherYear = date.slice(0, 4) !== live.date.slice(0, 4);
  // The list runs from today down to the day looked for; a very old one is
  // listed from just above itself.
  const target = shown ?? date;
  const age = Math.round((Date.parse(live.date) - Date.parse(target)) / 86_400_000);
  const from = age > 400 ? addDaysISO(target, 5) : live.date;
  const count = age > 400 ? 30 : Math.max(30, age + 10);

  // Back on the running shift: the waves ripple once.
  const wasAway = useRef(away);
  useEffect(() => {
    if (wasAway.current && !away) setPing((n) => n + 1);
    wasAway.current = away;
  }, [away]);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (wrap.current && !wrap.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      main.current?.focus();
    };
    // A tap in the Suivi frame never reaches this document: the window only
    // loses focus to it.
    const onBlur = () =>
      setTimeout(() => {
        if (document.activeElement instanceof HTMLIFrameElement) setOpen(false);
      });
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('blur', onBlur);
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  // Each time the list appears: the selected day is in view, or it scrolls to
  // the one just chosen in the calendar.
  useLayoutEffect(() => {
    const box = list.current;
    if (!open || calendar || !box) return;
    if (!shown) {
      const day = box.querySelector<HTMLElement>('.sp-row.active')?.closest('section');
      if (day) box.scrollTop = day.offsetTop;
      return;
    }
    const day = box.querySelector<HTMLElement>(`[data-day="${shown}"]`);
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (day) box.scrollTo({ top: day.offsetTop, behavior: still ? 'auto' : 'smooth' });
  }, [open, calendar, shown]);

  // A closed menu forgets the day looked for, and reopens on the list.
  useEffect(() => {
    if (open) return;
    setShown(null);
    setCalendar(false);
  }, [open]);

  // Native listener: React's wheel events can't stop the page from scrolling.
  useEffect(() => {
    const el = main.current;
    if (!el) return;
    const gate = wheelGate();
    const onWheel = (e: WheelEvent) => {
      // Ctrl + wheel and pinches zoom the page.
      if (e.ctrlKey || e.metaKey) return;
      e.preventDefault();
      const sideways = Math.abs(e.deltaX) > Math.abs(e.deltaY);
      const delta = sideways ? e.deltaX : e.deltaY;
      if (!gate(e.timeStamp, delta)) return;
      // Wheel up goes forward in time; a sideways flick follows the swipe.
      step.current(delta > 0 === sideways ? 1 : -1);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  function release() {
    dragFrom.current = null;
    main.current?.classList.remove('is-dragging');
    if (face.current) face.current.style.transform = '';
  }
  function onPointerDown(e: PointerEvent) {
    dragFrom.current = e.clientX;
    swiped.current = false;
  }
  function onPointerMove(e: PointerEvent) {
    if (dragFrom.current === null || !face.current) return;
    // Released outside before the drag had caught the pointer.
    if (!(e.buttons & 1)) return release();
    const dx = e.clientX - dragFrom.current;
    if (Math.abs(dx) < 8) return;
    main.current?.setPointerCapture(e.pointerId);
    main.current?.classList.add('is-dragging');
    // Towards a later shift there is nothing on the running one: it barely gives.
    const travel = !away && dx < 0 ? 3 : 14;
    face.current.style.transform = `translateX(${Math.max(-travel, Math.min(travel, dx * 0.4))}px)`;
  }
  function onPointerUp(e: PointerEvent) {
    if (dragFrom.current === null) return;
    const dx = e.clientX - dragFrom.current;
    release();
    if (Math.abs(dx) <= 40) return;
    swiped.current = true;
    onStep(dx < 0 ? 1 : -1);
  }

  const pick = (day: string, key: DayShiftKey) => {
    onSelect(day, key);
    setOpen(false);
  };

  return (
    <div className="sp" ref={wrap}>
      <div className="sp-bar">
        <button
          type="button"
          ref={main}
          className="sp-main"
          onClick={(e) => {
            // The click that ends a swipe is not a tap; a key press (detail 0) is.
            const endsSwipe = swiped.current && e.detail > 0;
            swiped.current = false;
            if (!endsSwipe) setOpen((o) => !o);
          }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={release}
          aria-haspopup="dialog"
          aria-expanded={open}
          title="Choisir un poste (← → : poste voisin)"
        >
          <span ref={face} className="sp-face">
            <span className={`sp-team team-${team}`}>{team}</span>
            <span className="sp-when">
              <span className="sp-date">{formatDay(date, otherYear ? { day: 'numeric', month: 'short', year: 'numeric' } : { weekday: 'short', day: 'numeric', month: 'short' })}</span>
              <span className="sp-shift">{label(shiftKey)}</span>
            </span>
          </span>
        </button>
        <span className="sp-sep" aria-hidden="true" />
        <button
          type="button"
          className={`sp-live${away ? ' is-away' : ''}`}
          onClick={() => {
            if (!away) setPing((n) => n + 1);
            onLive();
          }}
          aria-current={away ? undefined : 'true'}
          aria-label={away ? 'Aller au poste en cours' : 'Poste en cours'}
          title={away ? 'Aller au poste en cours (T)' : 'Poste en cours'}
        >
          <span key={ping} className={ping ? 'sp-ping' : undefined}>
            <LiveIcon />
          </span>
        </button>
      </div>

      {open && (
        <div className="popover sp-menu" role="dialog" aria-label="Choisir un poste">
          {calendar ? (
            <DateGrid
              last={live.date}
              selected={target}
              onPick={(day) => {
                setShown(day);
                setCalendar(false);
              }}
            />
          ) : (
            <div className="sp-list" ref={list}>
              {menuDays(from, live, count).map((day) => (
                <section key={day.date} data-day={day.date}>
                  <div className="sp-day">
                    {formatDay(day.date, { weekday: 'long', day: 'numeric', month: 'long', year: day.date.slice(0, 4) === live.date.slice(0, 4) ? undefined : 'numeric' })}
                  </div>
                  {day.keys.map((key) => {
                    const poste = teamOn(day.date, key);
                    const selected = day.date === date && key === shiftKey;
                    return (
                      <button
                        key={key}
                        type="button"
                        className={`sp-row${selected ? ' active' : ''}`}
                        data-date={day.date}
                        data-poste={poste ?? undefined}
                        aria-current={selected ? 'true' : undefined}
                        onClick={() => pick(day.date, key)}
                      >
                        <span className="sp-row-name">{label(key)}</span>
                        {day.date === live.date && key === live.shiftKey && (
                          <span className="sp-tag">
                            <LiveIcon size={14} />
                            en cours
                          </span>
                        )}
                        {counts && poste && <RowCount date={day.date} poste={poste} />}
                        <span className={`sp-team team-${poste}`}>{poste}</span>
                      </button>
                    );
                  })}
                </section>
              ))}
            </div>
          )}
          <button type="button" className="sp-pick" onClick={() => setCalendar((c) => !c)}>
            {calendar ? (
              'Retour à la liste'
            ) : (
              <>
                <CalendarIcon />
                Choisir une date
              </>
            )}
          </button>
        </div>
      )}
    </div>
  );
}
