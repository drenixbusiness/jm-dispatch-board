import { AlertTriangle } from 'lucide-react';
import { getStatus, STATUS_COLORS } from '@jm/shared';
import { useTheme } from '../lib/theme';

/**
 * Status pill from the Glass design: tinted pill with a colored dot, a triangle for warning
 * statuses, solid for STOP and READY, outline for HOLD FOR LOAD, dashed for UPCOMING.
 * `label` prints the design's short label ("Re-update"); otherwise the code is printed.
 * `wide` is the fixed 136 px pill of the truck list.
 */
export function StatusPill({
  code,
  hotkey,
  label,
  wide,
}: {
  code: string;
  hotkey?: boolean;
  label?: boolean;
  wide?: boolean;
}) {
  const { resolved } = useTheme();
  if (!code) return <span className="text-muted">—</span>;
  const def = getStatus(code);
  const sc = STATUS_COLORS[code];
  const c = sc?.[resolved];
  return (
    <span
      className={`inline-flex min-w-0 items-center overflow-hidden whitespace-nowrap font-medium leading-none ${
        wide
          ? 'h-7 w-[136px] flex-none gap-[7px] pl-[11px] pr-3 text-[12.5px]'
          : 'h-6 gap-1.5 pl-2 pr-2.5 text-[11.5px]'
      } rounded-[14px]`}
      style={{
        background: c?.bg,
        color: c?.fg,
        border: `1px ${c?.dashed ? 'dashed' : 'solid'} ${c?.border ?? 'transparent'}`,
      }}
      data-status={code}
    >
      {def?.warning ? (
        <AlertTriangle size={13} strokeWidth={2.4} className="flex-none" aria-label="warning" />
      ) : (
        <span className="size-[7px] flex-none rounded-full" style={{ background: c?.dot }} />
      )}
      <span className="truncate">{label ? (sc?.label ?? code) : code}</span>
      {hotkey && def && <kbd className="mono ml-1 text-[10px] opacity-60">{def.hotkey}</kbd>}
    </span>
  );
}
