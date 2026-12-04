import { AlertOctagon, Inbox, Loader2 } from 'lucide-react';
import type { ReactNode } from 'react';
import { ApiError, errorText } from '../lib/api';
import { useDiagnostics } from '../lib/auth';

/** The same screen index.html shows before the script runs, so starting up does not flash. */
export function Boot() {
  return (
    <div className="boot" role="status" aria-label="Starting">
      <div className="bg-fields" aria-hidden>
        <i className="f1" />
        <i className="f2" />
        <i className="f3" />
        <i className="f4" />
        <i className="f5" />
      </div>
      <img className="boot-mark" src="/jm-mark.png" alt="" width={61} height={26} />
    </div>
  );
}

export function Loading({ label = 'Loading…' }: { label?: string }) {
  return (
    <div className="grid flex-1 place-items-center p-10 text-muted" role="status">
      <span className="inline-flex items-center gap-2">
        <Loader2 size={16} className="spin" /> {label}
      </span>
    </div>
  );
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const e = error instanceof ApiError ? error : null;
  const diagnostics = useDiagnostics();
  if (!diagnostics) {
    const message = !e || e.status >= 500 ? 'This page is temporarily unavailable.' : errorText(e);
    return (
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-3 py-4 text-[13px] text-muted sm:px-6">
        <span role="status">{message}</span>
        {onRetry && (
          <button
            type="button"
            className="focus-ring min-h-8 rounded px-1 text-accent underline underline-offset-2 max-sm:min-h-11"
            onClick={onRetry}
          >
            Try again
          </button>
        )}
      </div>
    );
  }
  return (
    <div className="grid flex-1 place-items-center p-10">
      <div className="panel max-w-md p-6 text-center" role="alert" data-testid="diagnostic-error">
        <AlertOctagon aria-hidden className="mx-auto mb-2 text-danger" />
        <div className="font-medium">{errorText(error, true)}</div>
        {e && e.status > 0 && <div className="mono mt-1 text-muted">HTTP {e.status}</div>}
        {e?.requestId && (
          <div className="mt-1 text-muted">
            Reference <span className="mono select-all">{e.requestId}</span>
          </div>
        )}
        {onRetry && (
          <button className="btn mt-4" onClick={onRetry}>
            Try again
          </button>
        )}
      </div>
    </div>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="grid flex-1 place-items-center p-10">
      <div className="text-center text-muted">
        <Inbox className="mx-auto mb-2" />
        <div className="font-medium text-text-2">{title}</div>
        {children && <div className="mt-1">{children}</div>}
      </div>
    </div>
  );
}
