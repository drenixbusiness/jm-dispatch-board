import { AlertOctagon, Inbox, Loader2 } from 'lucide-react';
import type { ReactNode } from 'react';
import { ApiError } from '../lib/api';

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
      <img className="boot-mark" src="/jm-mark.png" alt="" width={63} height={26} />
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
  return (
    <div className="grid flex-1 place-items-center p-10">
      <div className="panel max-w-md p-6 text-center" role="alert">
        <AlertOctagon className="mx-auto mb-2 text-danger" />
        <div className="font-medium">{e?.message ?? 'Something went wrong.'}</div>
        <div className="mt-1 text-muted">
          {e?.code && <span className="mono">{e.code}</span>}
          {e?.requestId && (
            <>
              {' '}
              · Reference <span className="mono select-all">{e.requestId}</span>
            </>
          )}
        </div>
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
