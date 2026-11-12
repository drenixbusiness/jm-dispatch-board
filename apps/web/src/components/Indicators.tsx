import { CloudOff, Loader2, Lock, RefreshCw, WifiOff } from 'lucide-react';
import { formatTimeCT } from '@jm/shared';
import { useLive } from '../lib/live';

/** "Synced 3:45 PM CT", "Syncing (n)", "Delayed", "Sheets offline. Changes are saved and will sync." */
export function SyncIndicator() {
  const { sync, connected, mode } = useLive();
  if (!sync) return null;
  let tone = 'text-ok';
  let icon = <span className="inline-block size-2 rounded-full bg-ok" />;
  let text =
    sync.last_write_at || sync.last_read_at
      ? `Synced ${formatTimeCT((sync.last_write_at ?? sync.last_read_at) as string)}`
      : 'Synced';
  if (sync.state === 'syncing') {
    tone = 'text-accent';
    icon = <Loader2 size={13} className="spin" />;
    text = `Syncing (${sync.pending})`;
  } else if (sync.state === 'delayed') {
    tone = 'text-warn';
    icon = <RefreshCw size={13} />;
    text = `Delayed (${sync.pending})`;
  } else if (sync.state === 'offline' || mode === 'DEGRADED') {
    tone = 'text-danger';
    icon = <CloudOff size={13} />;
    text = 'Sheets offline. Changes are saved and will sync.';
  }
  return (
    <span
      className={`inline-flex items-center gap-1.5 text-[12px] ${tone}`}
      role="status"
      aria-live="polite"
      data-testid="sync-indicator"
    >
      {icon}
      {text}
      {!connected && <span className="text-muted">· reconnecting…</span>}
    </span>
  );
}

export function SheetModeBanner() {
  const { mode } = useLive();
  if (mode !== 'SHEET') return null;
  return (
    <div
      className="flex items-center gap-2 px-4 py-2 bg-warn-soft text-warn border-b border-line font-medium"
      role="alert"
      data-testid="sheet-banner"
    >
      <Lock size={14} />
      Board is read-only: the team is working in the Google Sheet. (MODE-001)
    </div>
  );
}

export function OfflineBar() {
  const { online } = useLive();
  if (online) return null;
  return (
    <div
      className="flex items-center gap-2 px-4 py-2 bg-danger-soft text-danger border-b border-line font-medium"
      role="alert"
    >
      <WifiOff size={14} />
      You're offline. Editing is paused. (WARN-002)
    </div>
  );
}
