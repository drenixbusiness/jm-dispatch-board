import { AlertTriangle } from 'lucide-react';
import { getStatus, STATUS_COLORS } from '@jm/shared';
import { useTheme } from '../lib/theme';

/** Always prints the status code. Warning statuses add a triangle; UPCOMING is dashed. */
export function StatusPill({ code, hotkey }: { code: string; hotkey?: boolean }) {
  const { resolved } = useTheme();
  const def = getStatus(code);
  const c = STATUS_COLORS[code]?.[resolved];
  if (!code) return <span className="text-muted">—</span>;
  const upcoming = code === 'UPCOMING';
  return (
    <span
      className="inline-flex items-center gap-1 rounded-full px-2 py-[2px] text-[11px] font-semibold tracking-wide whitespace-nowrap"
      style={{
        background: upcoming ? 'transparent' : c?.bg,
        color: c?.fg,
        border: `1px ${upcoming ? 'dashed' : 'solid'} ${upcoming ? (c?.fg ?? 'currentColor') : (c?.border ?? 'transparent')}`,
      }}
    >
      {def?.warning && <AlertTriangle size={11} aria-label="warning" />}
      {code}
      {hotkey && def && <kbd className="mono ml-1 opacity-60 text-[10px]">{def.hotkey}</kbd>}
    </span>
  );
}
