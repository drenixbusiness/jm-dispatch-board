import { zodResolver } from '@hookform/resolvers/zod';
import { AlertTriangle, Clock, KeyRound } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { PASSWORD_MIN_LENGTH, type MeResponse } from '@jm/shared';
import { api, errorText } from '../lib/api';
import { useAuth } from '../lib/auth';

function AuthCard({ children, subtitle }: { children: ReactNode; subtitle: string }) {
  return (
    <div className="grid min-h-full place-items-center p-6">
      <div className="glass w-full max-w-[380px] rounded-[22px] p-7">
        <div className="mb-6 flex items-center gap-3">
          <div className="grid size-10 place-items-center rounded-[11px] bg-accent font-serif text-[16px] font-bold text-white">
            JM
          </div>
          <div>
            <div className="font-serif text-[22px] leading-tight">JM Board</div>
            <div className="text-[12px] text-muted">{subtitle}</div>
          </div>
        </div>
        {children}
      </div>
    </div>
  );
}

function FormError({ text }: { text: string | null }) {
  if (!text) return null;
  return (
    <div
      role="alert"
      className="mb-3 flex items-start gap-2 rounded-[10px] bg-danger-soft px-3 py-2 text-danger"
    >
      <AlertTriangle size={15} className="mt-[1px] shrink-0" />
      <span>{text}</span>
    </div>
  );
}

const loginForm = z.object({
  username: z.string().trim().min(1, 'Enter your username.'),
  password: z.string().min(1, 'Enter your password.'),
});

export function LoginPage({ notice }: { notice?: string }) {
  const { login } = useAuth();
  const [error, setError] = useState<string | null>(null);
  const { register, handleSubmit, formState } = useForm<z.infer<typeof loginForm>>({
    resolver: zodResolver(loginForm),
  });
  const submit = handleSubmit(async (v) => {
    setError(null);
    try {
      await login(v.username, v.password);
    } catch (e) {
      setError(errorText(e));
    }
  });
  return (
    <AuthCard subtitle="Dispatch board · Joshua Meuzelaar LLC">
      {notice && (
        <div className="mb-3 rounded-[10px] bg-warn-soft px-3 py-2 text-warn">{notice}</div>
      )}
      <FormError text={error} />
      <form onSubmit={submit} noValidate className="flex flex-col gap-3">
        <label>
          <span className="label">Username</span>
          <input className="input" autoComplete="username" autoFocus {...register('username')} />
          {formState.errors.username && (
            <span className="text-[12px] text-danger">{formState.errors.username.message}</span>
          )}
        </label>
        <label>
          <span className="label">Password</span>
          <input
            className="input"
            type="password"
            autoComplete="current-password"
            {...register('password')}
          />
          {formState.errors.password && (
            <span className="text-[12px] text-danger">{formState.errors.password.message}</span>
          )}
        </label>
        <button
          className="btn btn-primary mt-2 h-9 justify-center"
          disabled={formState.isSubmitting}
          type="submit"
        >
          {formState.isSubmitting ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
      <p className="mt-5 text-center text-[11px] text-muted">
        Times are US Central (CT). Need access? Ask your admin.
      </p>
    </AuthCard>
  );
}

const changeForm = z
  .object({
    current_password: z.string().min(1, 'Enter your current password.'),
    new_password: z
      .string()
      .min(PASSWORD_MIN_LENGTH, `At least ${PASSWORD_MIN_LENGTH} characters.`),
    repeat: z.string(),
  })
  .refine((v) => v.new_password === v.repeat, {
    message: 'Passwords do not match.',
    path: ['repeat'],
  })
  .refine((v) => v.new_password !== v.current_password, {
    message: 'Choose a different password.',
    path: ['new_password'],
  });

export function ChangePasswordPage() {
  const { setMe, logout } = useAuth();
  const [error, setError] = useState<string | null>(null);
  const { register, handleSubmit, formState } = useForm<z.infer<typeof changeForm>>({
    resolver: zodResolver(changeForm),
  });
  const submit = handleSubmit(async (v) => {
    setError(null);
    try {
      const me = await api<MeResponse>('POST', '/auth/change-password', {
        current_password: v.current_password,
        new_password: v.new_password,
      });
      setMe(me);
    } catch (e) {
      setError(errorText(e));
    }
  });
  const err = (k: keyof z.infer<typeof changeForm>) =>
    formState.errors[k] && (
      <span className="text-[12px] text-danger">{formState.errors[k]?.message}</span>
    );
  return (
    <AuthCard subtitle="Set a new password">
      <div className="mb-4 flex items-start gap-2 rounded-[10px] bg-accent-soft px-3 py-2 text-text-2">
        <KeyRound size={15} className="mt-[1px] shrink-0 text-accent" />
        <span>Please set a new password before you continue. (AUTH-005)</span>
      </div>
      <FormError text={error} />
      <form onSubmit={submit} noValidate className="flex flex-col gap-3">
        <label>
          <span className="label">Current (temporary) password</span>
          <input
            className="input"
            type="password"
            autoComplete="current-password"
            autoFocus
            {...register('current_password')}
          />
          {err('current_password')}
        </label>
        <label>
          <span className="label">New password</span>
          <input
            className="input"
            type="password"
            autoComplete="new-password"
            {...register('new_password')}
          />
          {err('new_password')}
        </label>
        <label>
          <span className="label">Repeat new password</span>
          <input
            className="input"
            type="password"
            autoComplete="new-password"
            {...register('repeat')}
          />
          {err('repeat')}
        </label>
        <button
          className="btn btn-primary mt-2 h-9 justify-center"
          disabled={formState.isSubmitting}
          type="submit"
        >
          Save password
        </button>
        <button type="button" className="btn h-9 justify-center" onClick={() => void logout()}>
          Sign out
        </button>
      </form>
    </AuthCard>
  );
}

export function SessionExpiredPage({
  onContinue,
  disabled,
}: {
  onContinue: () => void;
  disabled?: boolean;
}) {
  return (
    <AuthCard subtitle={disabled ? 'Account disabled' : 'Session expired'}>
      <div className="mb-5 flex items-start gap-3 text-text-2">
        <Clock size={18} className="mt-[2px] shrink-0 text-warn" />
        <div>
          {disabled ? (
            <>
              This account is disabled. Ask your admin. <span className="mono">(AUTH-004)</span>
            </>
          ) : (
            <>
              Your session has expired. Please sign in again.{' '}
              <span className="mono">(AUTH-003)</span>
              <div className="mt-1 text-muted">Changes you saved are safe.</div>
            </>
          )}
        </div>
      </div>
      <button className="btn btn-primary h-9 w-full justify-center" onClick={onContinue} autoFocus>
        Sign in again
      </button>
    </AuthCard>
  );
}
