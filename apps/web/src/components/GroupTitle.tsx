/**
 * A dispatcher group's title as the Board sheet writes it ("Main Disp: MAGNUS  Main Upd:
 * DAVE/Oqiljon  Afterhours: Avazbek/Nodirbek"), centered, and the UPCOMING section's. Used by
 * the board's sheet view, Gross and Drivers, so every grouped list reads like the sheet.
 */
import { useCallback, useRef, type ReactNode } from 'react';
import type { GroupHeader } from '@jm/shared';

/** "DAVE, Oqiljon" -> "DAVE/Oqiljon", as the sheet writes a team. */
export const teamNames = (s: string): string =>
  s
    .split(/\s*[,/]\s*/)
    .filter(Boolean)
    .join('/');

type Names = Pick<GroupHeader, 'main_disp' | 'main_upd' | 'afterhours'>;

export function GroupTitle({
  group,
  label,
  before,
  className = '',
}: {
  /** The group's names; null for the UPCOMING section. */
  group: Names | null;
  /** Shown as Main Disp when the board has no names for the group (an old week, say). */
  label?: string;
  /** Small marker in front (a lock on a group you cannot edit). */
  before?: ReactNode;
  className?: string;
}) {
  const part = (title: string, value: string) => (
    <span className="whitespace-nowrap">
      <span className="font-medium text-muted">{title}</span>{' '}
      <span className="font-semibold text-text">{value || '—'}</span>
    </span>
  );
  return (
    <span
      className={`inline-flex flex-wrap items-center justify-center gap-x-6 gap-y-0.5 text-center text-[12.5px] ${className}`}
    >
      {before}
      {group || label ? (
        <>
          {part('Main Disp:', group?.main_disp ?? label ?? '')}
          {part('Main Upd:', teamNames(group?.main_upd ?? ''))}
          {part('Afterhours:', teamNames(group?.afterhours ?? ''))}
        </>
      ) : (
        <span className="font-semibold tracking-wide text-text">UPCOMING</span>
      )}
    </span>
  );
}

/**
 * A ref for a scrolling grid that keeps `--view-w` on it equal to its visible width, so a title
 * row can stay centered on screen (sticky at the left, that wide) while the grid scrolls sideways.
 * A callback ref: it also works for a grid that appears after a loading state.
 */
export function useViewWidth(): (el: HTMLElement | null) => void {
  const observer = useRef<ResizeObserver | null>(null);
  return useCallback((el: HTMLElement | null) => {
    observer.current?.disconnect();
    observer.current = null;
    if (!el) return;
    const set = () => el.style.setProperty('--view-w', `${el.clientWidth}px`);
    set();
    if (typeof ResizeObserver === 'undefined') return; // old browsers, tests: set once
    observer.current = new ResizeObserver(set);
    observer.current.observe(el);
  }, []);
}
