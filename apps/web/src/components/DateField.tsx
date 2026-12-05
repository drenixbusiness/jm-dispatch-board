/**
 * Date field in the Glass style (instead of the browser's calendar). Weeks start on Monday like
 * the business week. Keyboard: arrows move a day / a week, Page Up/Down a month, Home/End the
 * start/end of the week, Enter picks, Esc closes. Days outside min..max cannot be picked.
 * Values are YYYY-MM-DD.
 */
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { addDays, businessDay, formatDayUS, mondayOf, parseDay } from '@jm/shared';
import { Floating } from './Floating';

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
const WEEK = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
const pad = (n: number) => String(n).padStart(2, '0');
const firstOf = (day: string) => `${day.slice(0, 7)}-01`;
const shiftMonth = (day: string, n: number) => {
  const { year, month, day: d } = parseDay(day);
  const t = new Date(Date.UTC(year, month - 1 + n, 1));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(Math.min(d, last))}`;
};

export function DateField({
  value,
  onChange,
  label,
  placeholder = label,
  min,
  max,
  className = '',
}: {
  value: string;
  onChange: (day: string) => void;
  label: string;
  placeholder?: string;
  min?: string;
  max?: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const today = businessDay();
  const selected = value || today;
  const [focus, setFocus] = useState(selected);
  const btn = useRef<HTMLButtonElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const id = useId();
  const allowed = (d: string) => (!min || d >= min) && (!max || d <= max);
  const clamp = (d: string) => (min && d < min ? min : max && d > max ? max : d);

  const openAt = (d: string) => {
    setFocus(clamp(d));
    setOpen(true);
  };
  const pick = (d: string) => {
    if (!allowed(d)) return;
    setOpen(false);
    btn.current?.focus();
    if (d !== value) onChange(d);
  };
  // Focus follows the highlighted day while the calendar is open. One tick later: the panel is
  // hidden on its first frame while it measures where it fits.
  useEffect(() => {
    if (!open) return;
    const t = setTimeout(
      () => grid.current?.querySelector<HTMLButtonElement>(`[data-day="${focus}"]`)?.focus(),
      0,
    );
    return () => clearTimeout(t);
  }, [open, focus]);

  const onKey = (e: React.KeyboardEvent) => {
    const move = (d: string) => {
      e.preventDefault();
      setFocus(clamp(d));
    };
    const wd = (new Date(`${focus}T00:00:00Z`).getUTCDay() + 6) % 7; // Monday = 0
    switch (e.key) {
      case 'ArrowLeft':
        return move(addDays(focus, -1));
      case 'ArrowRight':
        return move(addDays(focus, 1));
      case 'ArrowUp':
        return move(addDays(focus, -7));
      case 'ArrowDown':
        return move(addDays(focus, 7));
      case 'PageUp':
        return move(shiftMonth(focus, -1));
      case 'PageDown':
        return move(shiftMonth(focus, 1));
      case 'Home':
        return move(addDays(focus, -wd));
      case 'End':
        return move(addDays(focus, 6 - wd));
      case 'Enter':
      case ' ':
        e.preventDefault();
        return pick(focus);
      case 'Escape':
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
        btn.current?.focus();
    }
  };

  // Six weeks from the Monday on or before the 1st of the shown month.
  const month = firstOf(focus);
  const start = mondayOf(month);
  const days = Array.from({ length: 42 }, (_, i) => addDays(start, i));
  const { year, month: m } = parseDay(month);
  const prevOk = !min || addDays(month, -1) >= min; // last day of the month before
  const nextOk = !max || shiftMonth(month, 1) <= max;

  return (
    <>
      <button
        ref={btn}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={value ? `${label}: ${formatDayUS(value)}` : label}
        onClick={() => (open ? setOpen(false) : openAt(selected))}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            openAt(selected);
          }
        }}
        className={`field-trigger focus-ring inline-flex h-9 min-w-0 items-center justify-between gap-2 rounded-[12px] pl-3 pr-2.5 text-[13px] tabular-nums max-sm:h-11 ${className}`}
      >
        <span className="truncate">{value ? formatDayUS(value) : placeholder}</span>
        <CalendarDays size={15} aria-hidden className="flex-none text-muted" />
      </button>
      <Floating
        open={open}
        anchor={btn}
        onClose={() => setOpen(false)}
        label={label}
        minWidth={280}
        maxHeight={400}
        role="dialog"
      >
        <div className="flex flex-col gap-2 p-2" onKeyDown={onKey}>
          <div className="flex items-center gap-1">
            <button
              type="button"
              className="focus-ring grid size-8 place-items-center rounded-full hover:bg-row-hover disabled:opacity-40 max-sm:size-11"
              aria-label="Previous month"
              disabled={!prevOk}
              onClick={() => setFocus(clamp(shiftMonth(focus, -1)))}
            >
              <ChevronLeft size={16} />
            </button>
            <span className="flex-1 text-center text-[13.5px] font-semibold" aria-live="polite">
              {MONTHS[m - 1]} {year}
            </span>
            <button
              type="button"
              className="focus-ring grid size-8 place-items-center rounded-full hover:bg-row-hover disabled:opacity-40 max-sm:size-11"
              aria-label="Next month"
              disabled={!nextOk}
              onClick={() => setFocus(clamp(shiftMonth(focus, 1)))}
            >
              <ChevronRight size={16} />
            </button>
          </div>
          <div ref={grid} role="grid" aria-label={`${MONTHS[m - 1]} ${year}`} id={`${id}-grid`}>
            <div role="row" className="grid grid-cols-7">
              {WEEK.map((w) => (
                <span
                  key={w}
                  role="columnheader"
                  className="pb-1 text-center text-[11px] font-medium text-faint"
                >
                  {w}
                </span>
              ))}
            </div>
            {[0, 1, 2, 3, 4, 5].map((w) => (
              <div key={w} role="row" className="grid grid-cols-7 gap-0.5">
                {days.slice(w * 7, w * 7 + 7).map((d) => {
                  const inMonth = d.slice(0, 7) === month.slice(0, 7);
                  const sel = d === value;
                  const ok = allowed(d);
                  return (
                    <button
                      key={d}
                      type="button"
                      role="gridcell"
                      data-day={d}
                      tabIndex={d === focus ? 0 : -1}
                      aria-selected={sel}
                      aria-label={formatDayUS(d)}
                      aria-current={d === today ? 'date' : undefined}
                      disabled={!ok}
                      onClick={() => pick(d)}
                      className={`focus-ring grid h-9 place-items-center rounded-[10px] text-[12.5px] tabular-nums max-sm:h-11 max-sm:text-[14px] ${
                        sel
                          ? 'bg-[var(--primary-bg)] font-semibold text-[var(--primary-fg)]'
                          : d === today
                            ? 'font-semibold text-accent ring-1 ring-inset ring-[var(--accent)] hover:bg-row-hover'
                            : inMonth
                              ? 'text-text hover:bg-row-hover'
                              : 'text-faint hover:bg-row-hover'
                      } disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:bg-transparent`}
                    >
                      {Number(d.slice(8))}
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
          <div className="flex justify-between gap-2 border-t border-line pt-2">
            <button
              type="button"
              className="btn btn-sm"
              disabled={!allowed(today)}
              onClick={() => pick(today)}
            >
              Today
            </button>
            <button type="button" className="btn btn-sm" onClick={() => setOpen(false)}>
              Close
            </button>
          </div>
        </div>
      </Floating>
    </>
  );
}
