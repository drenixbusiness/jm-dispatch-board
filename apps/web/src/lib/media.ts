/** Screen-size helpers: a media query hook and a width hook for one element. */
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';

/** True while the media query matches (re-renders when it changes). */
export function useMedia(query: string): boolean {
  const [on, setOn] = useState(() =>
    typeof window === 'undefined' || !window.matchMedia ? false : window.matchMedia(query).matches,
  );
  useEffect(() => {
    if (!window.matchMedia) return;
    const mq = window.matchMedia(query);
    const update = () => setOn(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, [query]);
  return on;
}

/** The sidebar is shown from 1024 px; below that it opens as a drawer. */
export const DESKTOP = '(min-width: 1024px)';
/** Phones: one-column layouts. */
export const PHONE = '(max-width: 767px)';

/**
 * A size class of an element (e.g. 'compact' | 'grid' | 'wide') that follows its width. Starts
 * from a guess, and re-renders only when the class really changes (not on every pixel).
 */
export function useSizeClass<T extends string>(
  ref: RefObject<HTMLElement | null>,
  classify: (width: number) => T,
  guess: () => T,
): T {
  const [v, setV] = useState<T>(guess);
  const fn = useRef(classify);
  fn.current = classify;
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const apply = (w: number) => setV((cur) => (fn.current(w) === cur ? cur : fn.current(w)));
    apply(el.clientWidth);
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      const e = entries[0];
      if (e) apply(e.contentRect.width);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return v;
}

/** Current content width of an element (0 until it is measured). */
export function useWidth(ref: RefObject<HTMLElement | null>): number {
  const [w, setW] = useState(0);
  // Layout effect: the first paint already uses the measured width (no column flicker).
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setW(el.clientWidth);
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      const e = entries[0];
      if (e) setW(Math.round(e.contentRect.width));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return w;
}
