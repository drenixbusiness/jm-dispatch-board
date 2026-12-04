import { AlertTriangle } from 'lucide-react';
import { lazy, Suspense, type ComponentProps } from 'react';
import { formatDayUS, loadSpanDays, MAX_LOAD_DAYS, type LoadDetails } from '@jm/shared';

export type LoadData = Partial<LoadDetails> & { load?: string; miles?: number | null };

export function LoadDateWarning({
  data,
  brief = false,
}: {
  data: Pick<LoadData, 'pickup_date' | 'delivery_date'>;
  brief?: boolean;
}) {
  const days = loadSpanDays(data);
  if (days === null || days <= MAX_LOAD_DAYS) return null;
  const message = `${days} days from pickup to delivery (over ${MAX_LOAD_DAYS} days).`;
  return (
    <span title={message} className="inline-flex items-center gap-1 font-medium text-danger">
      <AlertTriangle size={13} className="shrink-0" aria-hidden />
      <span className={brief ? 'sr-only' : undefined}>{message}</span>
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
    data.pickup_date ? `Pickup ${formatDayUS(data.pickup_date)}` : '',
    data.delivery_date ? `Delivery ${formatDayUS(data.delivery_date)}` : '',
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
        {trailer && ` · ${trailer}`}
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
