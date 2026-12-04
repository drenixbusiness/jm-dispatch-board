import { CloudOff, Lock, RefreshCw, WifiOff } from 'lucide-react';
import type { ReactNode } from 'react';
import { useDiagnostics } from '../lib/auth';
import { useLive } from '../lib/live';

function Bar({
  tone,
  icon,
  children,
  testId,
}: {
  tone: 'warn' | 'danger';
  icon: ReactNode;
  children: ReactNode;
  testId?: string;
}) {
  return (
    <div
      className={`flex flex-none items-center gap-2 border-b border-line px-4 py-2 text-[12.5px] font-medium sm:px-6 ${
        tone === 'warn' ? 'bg-warn-soft text-warn' : 'bg-danger-soft text-danger'
      }`}
      role="alert"
      data-testid={testId}
    >
      <span className="flex-none">{icon}</span>
      <span className="min-w-0">{children}</span>
    </div>
  );
}

/**
 * Show Admin any delay or outage. Changes are kept and sync on their own.
 */
export function SyncBanner() {
  const { sync, mode } = useLive();
  if (mode === 'SHEET') return null; // the SHEET mode bar says enough
  if (sync?.state === 'offline' || mode === 'DEGRADED')
    return (
      <Bar tone="danger" icon={<CloudOff size={14} />} testId="sync-banner">
        Google Sheets is not answering. Your changes are saved and will sync when it is back.
      </Bar>
    );
  if (sync?.state === 'delayed')
    return (
      <Bar tone="warn" icon={<RefreshCw size={14} />} testId="sync-banner">
        Sync with Google Sheets is slow: {sync.pending}{' '}
        {sync.pending === 1 ? 'change is' : 'changes are'} waiting. Nothing is lost.
      </Bar>
    );
  return null;
}

export function SheetModeBanner() {
  const diagnostics = useDiagnostics();
  const { mode } = useLive();
  if (mode !== 'SHEET') return null;
  return (
    <Bar tone="warn" icon={<Lock size={14} />} testId="sheet-banner">
      Board is read-only: the team is working in the Google Sheet.
      {diagnostics && ' (MODE-001)'}
    </Bar>
  );
}

export function OfflineBar() {
  const diagnostics = useDiagnostics();
  const { online } = useLive();
  if (online) return null;
  return (
    <Bar tone="danger" icon={<WifiOff size={14} />}>
      You're offline. Editing is paused.
      {diagnostics && ' (WARN-002)'}
    </Bar>
  );
}
