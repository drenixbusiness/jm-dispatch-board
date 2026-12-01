/**
 * Light/dark theme. Light by default (the owner's Glass design is light first); dark and
 * "follow the system" are chosen in the user menu.
 * The preference (not data, not a token) is kept in localStorage.
 */
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

export type ThemePref = 'system' | 'light' | 'dark';
export type Resolved = 'light' | 'dark';

const KEY = 'jm-theme';

const Ctx = createContext<{ pref: ThemePref; resolved: Resolved; setPref: (p: ThemePref) => void }>(
  {
    pref: 'light',
    resolved: 'light',
    setPref: () => undefined,
  },
);

function systemTheme(): Resolved {
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [pref, setPrefState] = useState<ThemePref>(() => {
    const v = typeof localStorage !== 'undefined' ? localStorage.getItem(KEY) : null;
    return v === 'dark' || v === 'system' ? v : 'light';
  });
  const [sys, setSys] = useState<Resolved>(() =>
    typeof window !== 'undefined' ? systemTheme() : 'light',
  );
  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
    if (!mq) return;
    const on = () => setSys(mq.matches ? 'dark' : 'light');
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  const resolved: Resolved = pref === 'system' ? sys : pref;
  useEffect(() => {
    document.documentElement.dataset.theme = resolved;
    // Phone browser bar in the page's background color.
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute('content', resolved === 'dark' ? '#0a110f' : '#cfe2dc');
  }, [resolved]);
  const value = useMemo(
    () => ({
      pref,
      resolved,
      setPref: (p: ThemePref) => {
        setPrefState(p);
        localStorage.setItem(KEY, p);
      },
    }),
    [pref, resolved],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export const useTheme = () => useContext(Ctx);
