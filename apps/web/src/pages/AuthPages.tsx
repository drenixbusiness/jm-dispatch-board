import { zodResolver } from '@hookform/resolvers/zod';
import { AlertTriangle, Clock, KeyRound } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { PASSWORD_MIN_LENGTH, type MeResponse } from '@jm/shared';
import { api, errorText } from '../lib/api';
import { useAuth } from '../lib/auth';

/** Login card from the Glass design (JM-Login): glass card over the blurred color fields. */
function AuthCard({
  children,
  subtitle,
  title,
  lead,
}: {
  children: ReactNode;
  subtitle: string;
  title?: string;
  lead?: string;
}) {
  return (
    <div className="relative min-h-full">
      <div className="bg-fields" aria-hidden>
        <i className="f1" />
        <i className="f2" />
        <i className="f3" />
        <i className="f4" />
        <i className="f5" />
      </div>
      <div className="relative z-[1] flex min-h-screen flex-col items-center justify-center gap-[18px] px-5 py-8">
        <div className="auth-card flex w-full max-w-[392px] flex-col gap-[22px] rounded-[26px] px-7 pb-[26px] pt-[30px]">
          <div className="flex items-center gap-2.5">
            <span className="grid h-[26px] place-items-center rounded-[7px] bg-[var(--primary-bg)] px-1.5 text-[12px] font-bold text-[var(--primary-fg)]">
              JM
            </span>
            <div className="flex flex-col leading-[1.2]">
              <span className="text-[14px] font-semibold">JM Board</span>
              <span className="text-[11.5px] text-muted">{subtitle}</span>
            </div>
          </div>
          {title && (
            <div className="flex flex-col gap-1.5">
              <h1 className="m-0 text-[28px] font-semibold leading-[1.1] tracking-[-0.025em]">
                {title}
              </h1>
              {lead && <span className="text-[13px] text-muted">{lead}</span>}
            </div>
          )}
          <div>{children}</div>
        </div>
        <div className="flex w-full max-w-[392px] flex-wrap justify-between gap-3 px-1.5 text-[11.5px] text-text-2">
          <span>Trouble signing in? Ask your admin.</span>
          <span>Times are US Central (CT)</span>
        </div>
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
    <AuthCard
      subtitle="Joshua Meuzelaar LLC"
      title="Sign in"
      lead="Use the username your admin set up for you."
    >
      {notice && (
        <div className="mb-3 rounded-[10px] bg-warn-soft px-3 py-2 text-warn">{notice}</div>
      )}
      <FormError text={error} />
      <form onSubmit={submit} noValidate className="flex flex-col gap-3">
        <label>
          <span className="label">Username</span>
          <input
            className="input auth-input"
            autoComplete="username"
            autoFocus
            {...register('username')}
          />
          {formState.errors.username && (
            <span className="text-[12px] text-danger">{formState.errors.username.message}</span>
          )}
        </label>
        <label>
          <span className="label">Password</span>
          <input
            className="input auth-input"
            type="password"
            autoComplete="current-password"
            {...register('password')}
          />
          {formState.errors.password && (
            <span className="text-[12px] text-danger">{formState.errors.password.message}</span>
          )}
        </label>
        <button className="auth-submit mt-2" disabled={formState.isSubmitting} type="submit">
          {formState.isSubmitting ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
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
