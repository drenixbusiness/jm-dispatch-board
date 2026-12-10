/**
 * A Glass panel that opens from a control (dropdown list, calendar). On a desktop it sits under
 * the control (above it when there is no room) and follows it while the page scrolls; on a phone
 * it is a bottom sheet over a scrim. Rendered at the document root so no card or table clips it.
 * Clicks outside close it; the owner handles keys (focus may stay on the control).
 */
import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { useMedia } from '../lib/media';

/** Phones use a bottom sheet (touch screen and narrow). */
export const SHEET = '(pointer: coarse) and (max-width: 639px)';

export function Floating({
  open,
  anchor,
  onClose,
  children,
  label,
  minWidth = 180,
  maxHeight = 320,
  role,
  id,
  className = '',
}: {
  open: boolean;
  anchor: RefObject<HTMLElement | null>;
  onClose: () => void;
  children: ReactNode;
  /** Title of the phone sheet and accessible name of the panel. */
  label: string;
  minWidth?: number;
  maxHeight?: number;
  role?: string;
  id?: string;
  className?: string;
}) {
  const sheet = useMedia(SHEET);
  const panel = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number; width: number; up: boolean } | null>(
    null,
  );
  const close = useRef(onClose);
  close.current = onClose;
  const touchY = useRef(0);

  // Desktop position: under the control, or above it when the space below is too small.
  useLayoutEffect(() => {
    if (!open || sheet) return;
    let frame = 0;
    const place = () => {
      const a = anchor.current;
      const p = panel.current;
      if (!a) return;
      const r = a.getBoundingClientRect();
      // The control scrolled out of sight: close instead of floating over something else.
      if (r.bottom < 0 || r.top > window.innerHeight) return close.current();
      const width = Math.max(r.width, minWidth);
      const h = Math.min(p?.offsetHeight ?? maxHeight, maxHeight);
      const below = window.innerHeight - r.bottom - 8;
      const up = below < h && r.top - 8 > below;
      const left = Math.min(Math.max(8, r.left), window.innerWidth - width - 8);
      setPos({ top: up ? Math.max(8, r.top - 6 - h) : r.bottom + 6, left, width, up });
    };
    place();
    const onMove = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(place);
    };
    window.addEventListener('scroll', onMove, true);
    window.addEventListener('resize', onMove);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', onMove, true);
      window.removeEventListener('resize', onMove);
    };
  }, [open, sheet, anchor, minWidth, maxHeight]);

  // A click outside the panel and the control closes it.
  useLayoutEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      const t = e.target as Node;
      if (panel.current?.contains(t) || anchor.current?.contains(t)) return;
      close.current();
    };
    document.addEventListener('pointerdown', away, true);
    return () => document.removeEventListener('pointerdown', away, true);
  }, [open, anchor]);

  if (!open) return null;
  // Inside a dialog the page's scroll is locked (the lock also stops wheel and touch scrolling
  // here, outside the dialog element): scroll the list by hand then.
  const inDialog = !!anchor.current?.closest('[role="dialog"]');
  const scrollByHand = inDialog
    ? {
        onWheel: (e: React.WheelEvent<HTMLElement>) => {
          e.currentTarget.scrollTop += e.deltaY;
        },
        onTouchStart: (e: React.TouchEvent<HTMLElement>) => {
          touchY.current = e.touches[0]?.clientY ?? 0;
        },
        onTouchMove: (e: React.TouchEvent<HTMLElement>) => {
          const y = e.touches[0]?.clientY ?? 0;
          e.currentTarget.scrollTop += touchY.current - y;
          touchY.current = y;
        },
      }
    : {};
  if (sheet)
    return createPortal(
      <div data-floating="" className="fixed inset-0 z-[70]" style={{ pointerEvents: 'auto' }}>
        <div className="scrim scrim-in absolute inset-0" aria-hidden />
        <div
          ref={panel}
          id={id}
          role={role}
          aria-label={label}
          className={`glass-float solid sheet-in absolute inset-x-0 bottom-0 flex max-h-[75dvh] flex-col !rounded-b-none !bg-[var(--sticky-solid)] px-2 pb-[max(12px,env(safe-area-inset-bottom))] pt-2 ${className}`}
        >
          <span className="mx-auto mb-1 h-1 w-10 flex-none rounded-full bg-[var(--line-strong)]" />
          <div className="flex-none px-3 pb-2 pt-1 text-[13px] font-semibold text-text-2">
            {label}
          </div>
          <div className="min-h-0 overflow-y-auto overscroll-contain" {...scrollByHand}>
            {children}
          </div>
        </div>
      </div>,
      document.body,
    );
  return createPortal(
    <div
      ref={panel}
      id={id}
      role={role}
      aria-label={label}
      data-floating=""
      {...scrollByHand}
      className={`glass-float solid pop-in fixed z-[70] overflow-y-auto overscroll-contain !rounded-[14px] !bg-[var(--sticky-solid)] p-1 ${className}`}
      style={{
        pointerEvents: 'auto',
        visibility: pos ? 'visible' : 'hidden',
        top: pos?.top ?? 0,
        left: pos?.left ?? 0,
        width: pos?.width,
        maxHeight,
        transformOrigin: pos?.up ? 'bottom' : 'top',
      }}
    >
      {children}
    </div>,
    document.body,
  );
}
