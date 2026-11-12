import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { MeResponse } from '@jm/shared';
import { api, onAuthError, setCsrf, type ApiError } from './api';

type AuthState =
  | { status: 'loading' }
  | { status: 'anon'; reason?: 'expired' | 'disabled' }
  | { status: 'ok'; me: MeResponse };

interface AuthCtx {
  state: AuthState;
  login: (username: string, password: string, remember?: boolean) => Promise<MeResponse>;
  logout: () => Promise<void>;
  setMe: (me: MeResponse) => void;
}

const Ctx = createContext<AuthCtx | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({ status: 'loading' });
  const qc = useQueryClient();

  const setMe = useCallback((me: MeResponse) => {
    setCsrf(me.csrf);
    setState({ status: 'ok', me });
  }, []);

  useEffect(() => {
    api<MeResponse>('GET', '/auth/me')
      .then(setMe)
      .catch(() => setState({ status: 'anon' }));
  }, [setMe]);

  useEffect(
    () =>
      onAuthError((e: ApiError) => {
        if (e.code === 'AUTH-003') {
          setCsrf('');
          qc.clear();
          setState((s) => (s.status === 'ok' ? { status: 'anon', reason: 'expired' } : s));
        } else if (e.code === 'AUTH-004') {
          setState({ status: 'anon', reason: 'disabled' });
        } else if (e.code === 'AUTH-005') {
          setState((s) =>
            s.status === 'ok'
              ? {
                  status: 'ok',
                  me: { ...s.me, user: { ...s.me.user, must_change_password: true } },
                }
              : s,
          );
        }
      }),
    [qc],
  );

  const login = useCallback(
    async (username: string, password: string, remember = true) => {
      const me = await api<MeResponse>('POST', '/auth/login', { username, password, remember });
      setMe(me);
      return me;
    },
    [setMe],
  );

  const logout = useCallback(async () => {
    try {
      await api('POST', '/auth/logout');
    } catch {
      // already gone
    }
    setCsrf('');
    qc.clear();
    setState({ status: 'anon' });
  }, [qc]);

  return <Ctx.Provider value={{ state, login, logout, setMe }}>{children}</Ctx.Provider>;
}

export function useAuth(): AuthCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error('AuthProvider missing');
  return c;
}

export function useMe(): MeResponse {
  const { state } = useAuth();
  if (state.status !== 'ok') throw new Error('not signed in');
  return state.me;
}
