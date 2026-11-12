import { useEffect, useRef, useState } from 'react';
import { STATUSES, statusByHotkey } from '@jm/shared';
import { StatusPill } from './StatusPill';

/**
 * The status list (all 17, with hotkeys). Keyboard: hotkey letter picks and saves,
 * arrows move, Enter picks, Esc closes.
 */
export function StatusMenu({
  current,
  allowUpcoming,
  onPick,
  onClose,
}: {
  current: string;
  allowUpcoming: boolean;
  onPick: (code: string) => void;
  onClose: () => void;
}) {
  const list = STATUSES.filter((s) => allowUpcoming || s.code !== 'UPCOMING');
  const [idx, setIdx] = useState(
    Math.max(
      0,
      list.findIndex((s) => s.code === current),
    ),
  );
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return (
    <div
      ref={ref}
      tabIndex={-1}
      role="listbox"
      aria-label="Status"
      aria-activedescendant={`status-opt-${idx}`}
      className="panel z-50 w-[220px] p-1 outline-none"
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape') {
          e.preventDefault();
          onClose();
        } else if (e.key === 'ArrowDown') {
          e.preventDefault();
          setIdx((i) => Math.min(list.length - 1, i + 1));
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          setIdx((i) => Math.max(0, i - 1));
        } else if (e.key === 'Enter') {
          e.preventDefault();
          const s = list[idx];
          if (s) onPick(s.code);
        } else if (e.key === 'Tab') {
          e.preventDefault();
          onClose();
        } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
          const s = statusByHotkey(e.key);
          if (s && (allowUpcoming || s.code !== 'UPCOMING')) {
            e.preventDefault();
            onPick(s.code);
          }
        }
      }}
    >
      {list.map((s, i) => (
        <div
          key={s.code}
          id={`status-opt-${i}`}
          role="option"
          aria-selected={s.code === current}
          onMouseEnter={() => setIdx(i)}
          onMouseDown={(e) => {
            e.preventDefault();
            onPick(s.code);
          }}
          className={`flex cursor-pointer items-center justify-between rounded-md px-2 py-1 ${i === idx ? 'bg-accent-soft' : ''}`}
        >
          <StatusPill code={s.code} />
          <kbd className="mono rounded border border-line px-1 text-[10px] text-muted">
            {s.hotkey}
          </kbd>
        </div>
      ))}
    </div>
  );
}
