// The header's shift picker: one capsule (team, day, shift) with the live button
// inside it. The capsule opens the last shifts, day by day, over a date button;
// swiping or scrolling over it steps shift by shift.

import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import { addDaysISO, POSTES, shiftFor } from '../lib/shiftCalendar';
import { menuDays, type DayShiftKey } from '../lib/shiftMenu';
import { CalendarIcon, LiveIcon } from './icons';

interface ShiftPickerProps {
  date: string;
  shiftKey: DayShiftKey;
  live: { date: string; shiftKey: DayShiftKey };
  shifts: readonly { key: DayShiftKey; label: string }[];
  onSelect: (date: string, key: DayShiftKey) => void;
  /** The previous or next shift in time. */
  onStep: (delta: 1 | -1) => void;
  onLive: () => void;
}

const teamOn = (date: string, key: DayShiftKey) => POSTES.find((p) => shiftFor(p, date).key === key) ?? null;

const format = (iso: string, options: Intl.DateTimeFormatOptions) => {
  const text = new Date(`${iso}T00:00:00Z`).toLocaleDateString('fr-FR', { ...options, timeZone: 'UTC' });
  return text.charAt(0).toUpperCase() + text.slice(1);
};

export default function ShiftPicker({ date, shiftKey, live, shifts, onSelect, onStep, onLive }: ShiftPickerProps) {
  const [open, setOpen] = useState(false);
  const [ping, setPing] = useState(0);
  // A day chosen in the calendar: the list scrolls to it.
  const [shown, setShown] = useState<{ day: string } | null>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const main = useRef<HTMLButtonElement>(null);
  const face = useRef<HTMLSpanElement>(null);
  const menu = useRef<HTMLDivElement>(null);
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
  const target = shown?.day ?? date;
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
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  // On opening: keep the menu inside the screen and bring the selected day into view.
  useLayoutEffect(() => {
    if (!open || !wrap.current || !menu.current || !list.current) return;
    const left = wrap.current.getBoundingClientRect().left;
    const over = left + menu.current.offsetWidth - (document.documentElement.clientWidth - 8);
    menu.current.style.left = over > 0 ? `${-Math.min(over, left - 8)}px` : '0px';
    const day = list.current.querySelector<HTMLElement>('.sp-row.active')?.closest('section');
    if (day) list.current.scrollTop = day.offsetTop;
  }, [open]);

  useLayoutEffect(() => {
    const day = shown && list.current?.querySelector<HTMLElement>(`[data-day="${shown.day}"]`);
    if (!day) return;
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    list.current?.scrollTo({ top: day.offsetTop, behavior: still ? 'auto' : 'smooth' });
  }, [shown]);

  // A closed menu forgets the day looked for.
  useEffect(() => {
    if (!open) setShown(null);
  }, [open]);

  // Native listener: React's wheel events can't stop the page from scrolling.
  useEffect(() => {
    const el = main.current;
    if (!el) return;
    let last = 0;
    const onWheel = (e: WheelEvent) => {
      const sideways = Math.abs(e.deltaX) > Math.abs(e.deltaY);
      const delta = sideways ? e.deltaX : e.deltaY;
      if (Math.abs(delta) < 4) return;
      e.preventDefault();
      // One notch or one flick is one shift.
      if (e.timeStamp - last < 400) return;
      last = e.timeStamp;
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
    face.current.style.transform = `translateX(${Math.max(-28, Math.min(28, dx * 0.4))}px)`;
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
          onClick={() => {
            // The click that ends a swipe is not a tap.
            if (swiped.current) swiped.current = false;
            else setOpen((o) => !o);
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
              <span className="sp-date">{format(date, otherYear ? { day: 'numeric', month: 'short', year: 'numeric' } : { weekday: 'short', day: 'numeric', month: 'short' })}</span>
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
        <div className="popover sp-menu" ref={menu} role="dialog" aria-label="Choisir un poste">
          <div className="sp-list" ref={list}>
            {menuDays(from, live, count).map((day) => (
              <section key={day.date} data-day={day.date}>
                <div className="sp-day">
                  {format(day.date, { weekday: 'long', day: 'numeric', month: 'long', year: day.date.slice(0, 4) === live.date.slice(0, 4) ? undefined : 'numeric' })}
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
                      <span className={`sp-team team-${poste}`}>{poste}</span>
                    </button>
                  );
                })}
              </section>
            ))}
          </div>
          {/* The device's own calendar, opened from anywhere on the row. */}
          <label className="sp-pick">
            <CalendarIcon />
            Choisir une date
            <input
              type="date"
              // Left empty, so that choosing the same day again still counts.
              value=""
              max={live.date}
              onClick={(e) => {
                try {
                  e.currentTarget.showPicker();
                } catch {
                  // Older browsers open it on their own.
                }
              }}
              // A year being typed passes through 0002; « Effacer » hands back ''.
              onChange={(e) => {
                const day = e.target.value;
                if (day >= '2020' && day <= live.date) setShown({ day });
              }}
            />
          </label>
        </div>
      )}
    </div>
  );
}
