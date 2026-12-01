/**
 * Sign-in screens, as JM-Login.dc.html in the owner's design: always the light Glass look (the
 * design has no dark login), blurred color fields, a 392 px glass card, 42 px fields, show/hide
 * password, "Keep me signed in", "Forgot password?", a 44 px accent button and the footer line.
 * Styles: `.login-*` in styles.css (fixed light values, not theme tokens).
 */
import { AlertCircle, Clock, Eye, EyeOff, KeyRound } from 'lucide-react';
import { useState, type FormEvent, type ReactNode } from 'react';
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
      {error && (
        <span id={`${id}-error`} className="login-field-error">
          {error}
        </span>
      )}
    </div>
  );
}

function PasswordInput({
  id,
  value,
  onChange,
  autoComplete,
  placeholder = 'Password',
  autoFocus,
  invalid,
}: {
  id: string;
  value: string;
  onChange: (v: string) => void;
  autoComplete: string;
  placeholder?: string;
  autoFocus?: boolean;
  invalid?: boolean;
}) {
  const [show, setShow] = useState(false);
  return (
    <span className="login-pw">
      <input
        id={id}
        name={id}
        className="login-input login-input-pw"
        type={show ? 'text' : 'password'}
        autoComplete={autoComplete}
        placeholder={placeholder}
        autoFocus={autoFocus}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={invalid || undefined}
        aria-describedby={invalid ? `${id}-error` : undefined}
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

export function LoginPage({ notice }: { notice?: string }) {
  const { login } = useAuth();
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(notice ?? null);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(true);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (!username.trim() || !password) {
      setError('Enter your username and password.');
      return;
    }
    setError(null);
    setInfo(null);
    setBusy(true);
    try {
      await login(username.trim(), password, remember);
    } catch (x) {
      setError(errorText(x));
      setBusy(false);
    }
  };
  return (
    <AuthCard title="Sign in" lead="Use the username your team lead set up for you.">
      <form onSubmit={(e) => void submit(e)} noValidate className="login-form">
        <div className="login-fields-col">
          <Field id="login-username" label="Username">
            <input
              id="login-username"
              name="username"
              className="login-input"
              autoComplete="username"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              placeholder="your.username"
              autoFocus
              value={username}
              onChange={(e) => setUsername(e.target.value)}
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
              value={password}
              onChange={setPassword}
              autoComplete="current-password"
            />
          </Field>
          <label className="login-check">
            <input
              type="checkbox"
              checked={remember}
              onChange={(e) => setRemember(e.target.checked)}
            />
            <span>Keep me signed in on this computer</span>
          </label>
        </div>
        <FormError text={error} />
        {info && (
          <div role="status" className="login-info">
            {info}
          </div>
        )}
        <button className="login-submit" disabled={busy} type="submit">
          {busy && <span className="login-spinner" aria-hidden />}
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
    </AuthCard>
  );
}

type ChangeErrors = Partial<Record<'current' | 'next' | 'repeat', string>>;

/** Same rules as before: current given, new at least N characters and different, repeat equal. */
function checkChange(current: string, next: string, repeat: string): ChangeErrors {
  const e: ChangeErrors = {};
  if (!current) e.current = 'Enter your current password.';
  if (next.length < PASSWORD_MIN_LENGTH) e.next = `At least ${PASSWORD_MIN_LENGTH} characters.`;
  else if (next === current) e.next = 'Choose a different password.';
  if (next !== repeat) e.repeat = 'Passwords do not match.';
  return e;
}

export function ChangePasswordPage() {
  const { setMe, logout } = useAuth();
  const [error, setError] = useState<string | null>(null);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [repeat, setRepeat] = useState('');
  const [errors, setErrors] = useState<ChangeErrors>({});
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  // After the first try, the field messages follow what is typed.
  const update = (fn: (v: string) => void) => (v: string) => {
    fn(v);
    if (tried)
      setErrors(
        checkChange(
          fn === setCurrent ? v : current,
          fn === setNext ? v : next,
          fn === setRepeat ? v : repeat,
        ),
      );
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setTried(true);
    const errs = checkChange(current, next, repeat);
    setErrors(errs);
    if (Object.keys(errs).length > 0) return;
    setError(null);
    setBusy(true);
    try {
      const me = await api<MeResponse>('POST', '/auth/change-password', {
        current_password: current,
        new_password: next,
      });
      setMe(me);
    } catch (x) {
      setError(errorText(x));
      setBusy(false);
    }
  };
  return (
    <AuthCard
      title="New password"
      lead={
        <span className="login-lead-icon">
          <KeyRound size={14} /> Please set a new password before you continue.
        </span>
      }
    >
      <form onSubmit={(e) => void submit(e)} noValidate className="login-form">
        <div className="login-fields-col">
          <Field id="cp-current" label="Current (temporary) password" error={errors.current}>
            <PasswordInput
              id="cp-current"
              value={current}
              onChange={update(setCurrent)}
              invalid={!!errors.current}
              autoComplete="current-password"
              placeholder="Temporary password"
              autoFocus
            />
          </Field>
          <Field id="cp-new" label="New password" error={errors.next}>
            <PasswordInput
              id="cp-new"
              value={next}
              onChange={update(setNext)}
              invalid={!!errors.next}
              autoComplete="new-password"
              placeholder={`At least ${PASSWORD_MIN_LENGTH} characters`}
            />
          </Field>
          <Field id="cp-repeat" label="Repeat new password" error={errors.repeat}>
            <PasswordInput
              id="cp-repeat"
              value={repeat}
              onChange={update(setRepeat)}
              invalid={!!errors.repeat}
              autoComplete="new-password"
              placeholder="Repeat"
            />
          </Field>
        </div>
        <FormError text={error} />
        <button className="login-submit" disabled={busy} type="submit">
          {busy && <span className="login-spinner" aria-hidden />}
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
