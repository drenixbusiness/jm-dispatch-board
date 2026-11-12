/**
 * Sign-in screens, as JM-Login.dc.html in the owner's design: always the light Glass look (the
 * design has no dark login), blurred color fields, a 392 px glass card, 42 px fields, show/hide
 * password, "Keep me signed in", "Forgot password?", a 44 px accent button and the footer line.
 * Styles: `.login-*` in styles.css (fixed light values, not theme tokens).
 */
import { zodResolver } from '@hookform/resolvers/zod';
import { AlertCircle, Clock, Eye, EyeOff, KeyRound } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useForm, type UseFormRegisterReturn } from 'react-hook-form';
import { z } from 'zod';
import { PASSWORD_MIN_LENGTH, type MeResponse } from '@jm/shared';
import { JmMark } from '../components/JmMark';
import { api, errorText } from '../lib/api';
import { useAuth } from '../lib/auth';

const APP_VERSION = import.meta.env.VITE_APP_VERSION ?? '0.1.0';

function AuthCard({
  children,
  title,
  lead,
}: {
  children: ReactNode;
  title: string;
  lead?: ReactNode;
}) {
  return (
    <div className="login-page">
      <div className="login-fields" aria-hidden>
        <i className="f1" />
        <i className="f2" />
        <i className="f3" />
        <i className="f4" />
        <i className="f5" />
      </div>
      <div className="login-wrap">
        <div className="login-card">
          <div className="login-brand">
            <JmMark height={26} />
            <div className="login-brand-text">
              <span className="login-brand-name">JM Board</span>
              <span className="login-brand-sub">Express Trucking</span>
            </div>
          </div>
          <div className="login-head">
            <h1>{title}</h1>
            {lead && <span>{lead}</span>}
          </div>
          {children}
        </div>
        <div className="login-foot">
          <span>Trouble signing in? Ask your team lead.</span>
          <span className="login-version">v{APP_VERSION}</span>
        </div>
      </div>
    </div>
  );
}

function FormError({ text }: { text: string | null }) {
  if (!text) return null;
  return (
    <div role="alert" className="login-error">
      <AlertCircle size={15} strokeWidth={2} className="login-error-icon" />
      <span>{text}</span>
    </div>
  );
}

function Field({
  id,
  label,
  extra,
  error,
  children,
}: {
  id: string;
  label: string;
  extra?: ReactNode;
  error?: string;
  children: ReactNode;
}) {
  return (
    <div className="login-field">
      <span className="login-label-row">
        <label htmlFor={id} className="login-label">
          {label}
        </label>
        {extra}
      </span>
      {children}
      {error && <span className="login-field-error">{error}</span>}
    </div>
  );
}

function PasswordInput({
  id,
  reg,
  autoComplete,
  placeholder = 'Password',
  autoFocus,
}: {
  id: string;
  reg: UseFormRegisterReturn;
  autoComplete: string;
  placeholder?: string;
  autoFocus?: boolean;
}) {
  const [show, setShow] = useState(false);
  return (
    <span className="login-pw">
      <input
        id={id}
        className="login-input login-input-pw"
        type={show ? 'text' : 'password'}
        autoComplete={autoComplete}
        placeholder={placeholder}
        autoFocus={autoFocus}
        {...reg}
      />
      <button
        type="button"
        className="login-eye"
        onClick={() => setShow((s) => !s)}
        aria-label={show ? 'Hide password' : 'Show password'}
        title={show ? 'Hide password' : 'Show password'}
      >
        {show ? <EyeOff size={16} strokeWidth={1.8} /> : <Eye size={16} strokeWidth={1.8} />}
      </button>
    </span>
  );
}

const loginForm = z.object({
  username: z.string().trim().min(1, 'Enter your username and password.'),
  password: z.string().min(1, 'Enter your username and password.'),
  remember: z.boolean(),
});

export function LoginPage({ notice }: { notice?: string }) {
  const { login } = useAuth();
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(notice ?? null);
  const { register, handleSubmit, formState } = useForm<z.infer<typeof loginForm>>({
    resolver: zodResolver(loginForm),
    defaultValues: { remember: true },
  });
  const submit = handleSubmit(
    async (v) => {
      setError(null);
      setInfo(null);
      try {
        await login(v.username, v.password, v.remember);
      } catch (e) {
        setError(errorText(e));
      }
    },
    (errs) => setError(errs.username?.message ?? errs.password?.message ?? null),
  );
  return (
    <AuthCard title="Sign in" lead="Use the username your team lead set up for you.">
      <form onSubmit={submit} noValidate className="login-form">
        <div className="login-fields-col">
          <Field id="login-username" label="Username">
            <input
              id="login-username"
              className="login-input"
              autoComplete="username"
              placeholder="your.username"
              autoFocus
              {...register('username')}
            />
          </Field>
          <Field
            id="login-password"
            label="Password"
            extra={
              <a
                href="#forgot"
                className="login-link"
                onClick={(e) => {
                  e.preventDefault();
                  setError(null);
                  setInfo(
                    'Ask your team lead or admin to reset it. You will get a temporary password and set a new one at sign-in.',
                  );
                }}
              >
                Forgot password?
              </a>
            }
          >
            <PasswordInput
              id="login-password"
              reg={register('password')}
              autoComplete="current-password"
            />
          </Field>
          <label className="login-check">
            <input type="checkbox" {...register('remember')} />
            <span>Keep me signed in on this computer</span>
          </label>
        </div>
        <FormError text={error} />
        {info && (
          <div role="status" className="login-info">
            {info}
          </div>
        )}
        <button className="login-submit" disabled={formState.isSubmitting} type="submit">
          {formState.isSubmitting && <span className="login-spinner" aria-hidden />}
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
  return (
    <AuthCard
      title="New password"
      lead={
        <span className="login-lead-icon">
          <KeyRound size={14} /> Please set a new password before you continue.
        </span>
      }
    >
      <form onSubmit={submit} noValidate className="login-form">
        <div className="login-fields-col">
          <Field
            id="cp-current"
            label="Current (temporary) password"
            error={formState.errors.current_password?.message}
          >
            <PasswordInput
              id="cp-current"
              reg={register('current_password')}
              autoComplete="current-password"
              placeholder="Temporary password"
              autoFocus
            />
          </Field>
          <Field id="cp-new" label="New password" error={formState.errors.new_password?.message}>
            <PasswordInput
              id="cp-new"
              reg={register('new_password')}
              autoComplete="new-password"
              placeholder={`At least ${PASSWORD_MIN_LENGTH} characters`}
            />
          </Field>
          <Field
            id="cp-repeat"
            label="Repeat new password"
            error={formState.errors.repeat?.message}
          >
            <PasswordInput
              id="cp-repeat"
              reg={register('repeat')}
              autoComplete="new-password"
              placeholder="Repeat"
            />
          </Field>
        </div>
        <FormError text={error} />
        <button className="login-submit" disabled={formState.isSubmitting} type="submit">
          Save password
        </button>
        <button type="button" className="login-secondary" onClick={() => void logout()}>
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
    <AuthCard title={disabled ? 'Account disabled' : 'Session expired'}>
      <div className="login-info login-info-row">
        <Clock size={16} className="flex-none" />
        <span>
          {disabled ? (
            <>
              This account is disabled. Ask your team lead.{' '}
              <span className="login-version">(AUTH-004)</span>
            </>
          ) : (
            <>
              Your session has expired. Please sign in again.{' '}
              <span className="login-version">(AUTH-003)</span>
              <br />
              Changes you saved are safe.
            </>
          )}
        </span>
      </div>
      <button className="login-submit" onClick={onContinue} autoFocus>
        Sign in again
      </button>
    </AuthCard>
  );
}
