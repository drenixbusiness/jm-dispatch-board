import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { can, type MeResponse } from '@jm/shared';
import { api, errorText, onAuthError, setCsrf, type ApiError } from './api';
import { takeEarlyMe } from './boot';

type AuthState =
  | { status: 'loading' }
  | { status: 'anon'; reason?: 'expired' | 'disabled'; diagnostics?: boolean }
  | { status: 'ok'; me: MeResponse };

interface AuthCtx {
  state: AuthState;
  login: (username: string, password: string, remember?: boolean) => Promise<MeResponse>;
  logout: () => Promise<void>;
  dismissSessionNotice: () => void;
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
    const viaApi = () =>
      api<MeResponse>('GET', '/auth/me')
        .then(setMe)
        .catch(() => setState({ status: 'anon' }));
    // The check started at boot (in parallel with the board); the normal path if it did not run.
    const early = takeEarlyMe();
    if (!early) {
      void viaApi();
      return;
    }
    void early.then((r) => {
      if (r?.body) setMe(r.body);
      else if (r && r.status >= 400 && r.status < 500) setState({ status: 'anon' });
      else void viaApi();
    });
  }, [setMe]);

  useEffect(
    () =>
      onAuthError((e: ApiError) => {
        if (e.code === 'AUTH-003' || e.code === 'AUTH-004') {
          setCsrf('');
          qc.clear();
          const disabled = e.code === 'AUTH-004';
          setState((s) => {
            if (s.status !== 'ok') return s;
            return {
              status: 'anon',
              reason: disabled ? 'disabled' : 'expired',
              diagnostics: can(s.me.user.role, 'admin.details'),
            };
          });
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

  const dismissSessionNotice = () =>
    setState((s) => (s.status === 'anon' ? { status: 'anon' } : s));

  return (
    <Ctx.Provider value={{ state, login, logout, dismissSessionNotice, setMe }}>
      {children}
    </Ctx.Provider>
  );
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

export function useDiagnostics(): boolean {
  const { state } = useAuth();
  return state.status === 'ok' && can(state.me.user.role, 'admin.details');
}

export function useErrorText() {
  const diagnostics = useDiagnostics();
  return useCallback((error: unknown) => errorText(error, diagnostics), [diagnostics]);
}
