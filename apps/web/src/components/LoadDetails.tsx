import { AlertTriangle, ArrowUpRight } from 'lucide-react';
import { lazy, Suspense, type ComponentProps } from 'react';
import {
  formatDayUS,
  loadNumbers,
  loadWarningDays,
  MAX_LOAD_DAYS,
  type LoadDetails,
} from '@jm/shared';
import { useMe } from '../lib/auth';

export type LoadData = Partial<LoadDetails> & { load?: string; miles?: number | null };

export function LoadDateWarning({
  data,
  brief = false,
}: {
  data: Pick<LoadData, 'pickup_date' | 'delivery_date'>;
  brief?: boolean;
}) {
  const days = loadWarningDays(data);
  if (days === null) return null;
  const message = `${days} days from pickup to delivery (over ${MAX_LOAD_DAYS} days).`;
  return (
    <span title={message} className="inline-flex items-center gap-1 font-medium text-danger">
      <AlertTriangle size={13} className="shrink-0" aria-hidden />
      <span className={brief ? 'sr-only' : undefined}>{message}</span>
    </span>
  );
}

export function LoadTrailerId({ data }: { data: Partial<LoadDetails> }) {
  const days = loadWarningDays(data);
  return (
    <span
      className={days !== null ? 'font-semibold text-danger' : undefined}
      title={days !== null ? `${days} days from pickup to delivery` : undefined}
    >
      {data.trailer_id || '—'}
    </span>
  );
}

export function DatatruckLink({
  truckId,
  loadId,
  day,
  compact = false,
}: {
  truckId: string;
  loadId: string;
  day?: string;
  compact?: boolean;
}) {
  const { datatruck_links } = useMe();
  if (!datatruck_links || !loadId) return null;
  // Several loads typed in one cell ("5179830 // 5179834"): one link per load.
  const numbers = loadNumbers(loadId);
  const parts: (string | undefined)[] = numbers.length > 1 ? numbers : [undefined];
  return (
    <span className="inline-flex max-w-full flex-wrap items-center gap-x-1">
      {parts.map((part) => {
        const query = new URLSearchParams({ loadId });
        if (day) query.set('day', day);
        if (part) query.set('part', part);
        const name = part ?? loadId;
        return (
          <a
            key={name}
            href={`/api/datatruck/open/${encodeURIComponent(truckId)}?${query}`}
            target="_blank"
            rel="noopener noreferrer"
            className="focus-ring inline-flex w-fit max-w-full items-center gap-1 rounded px-1 py-0.5 text-[12px] font-medium text-accent underline-offset-2 hover:underline max-sm:min-h-10"
            aria-label={`Open load ${name} in Datatruck (new tab)`}
            title={compact ? `Open ${part ? `load ${part}` : 'in'} Datatruck` : undefined}
          >
            {!compact && <span>{part ? `Open ${part}` : 'Open in Datatruck'}</span>}
            {compact && part && <span className="mono text-[10px]">{part.slice(-3)}</span>}
            <ArrowUpRight size={compact ? 16 : 13} aria-hidden className="shrink-0" />
          </a>
        );
      })}
    </span>
  );
}

export function LoadSummary({
  data,
  compact = false,
  empty = '',
}: {
  data: LoadData;
  compact?: boolean;
  empty?: string;
}) {
  const miles = [
    typeof data.deadhead_miles === 'number' ? `${data.deadhead_miles} mi deadhead` : '',
    typeof data.loaded_miles === 'number' ? `${data.loaded_miles} mi loaded` : '',
  ].filter(Boolean);
  const mileage =
    miles.join(' · ') || (typeof data.miles === 'number' ? `${data.miles} mi total` : '');
  const dates = [
    data.pickup_date ? `LOT PU date ${formatDayUS(data.pickup_date)}` : '',
    data.delivery_date ? `LOT Del date ${formatDayUS(data.delivery_date)}` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  const trailer = data.trailer_id ? `Trailer ${data.trailer_id}` : '';
  if (compact) {
    return (
      <span
        className="inline-flex min-w-0 items-center gap-1.5"
        title={[data.load, trailer, mileage, dates].filter(Boolean).join('\n')}
      >
        <span className="truncate">
          {data.load || (mileage && !miles.length ? mileage : empty)}
        </span>
        <LoadDateWarning data={data} brief />
      </span>
    );
  }
  return (
    <span className="flex min-w-0 flex-col gap-0.5 text-[12px] text-muted [overflow-wrap:anywhere]">
      <span>
        {data.load || 'No load'}
        {trailer && (
          <>
            {' '}
            · Trailer <LoadTrailerId data={data} />
          </>
        )}
      </span>
      {mileage && <span>{mileage}</span>}
      {dates && <span>{dates}</span>}
      <LoadDateWarning data={data} />
    </span>
  );
}

const BoardEditor = lazy(() =>
  import('./LoadDetailsDialog').then((m) => ({ default: m.BoardLoadDialog })),
);

export function BoardLoadDialog(props: ComponentProps<typeof BoardEditor>) {
  return (
    <Suspense fallback={null}>
      <BoardEditor {...props} />
    </Suspense>
  );
}
