/**
 * Gross history (admin and CEO): every day of Gross the board has, filtered by dates, dispatcher,
 * truck and text (driver, unit, load), summarized by day / week / month / truck / dispatcher.
 * Dispatcher and driver are the ones of the time the entry was made. CSV export of the rows.
 */
import { useQuery } from '@tanstack/react-query';
import { Download, Search } from 'lucide-react';
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  addDays,
  businessDay,
  formatDayUS,
  formatMoney,
  mondayOf,
  type GrossHistoryResponse,
  type TruckRow,
} from '@jm/shared';
import { DateField } from '../components/DateField';
import { Select } from '../components/Select';
import { titleCase, TopBar } from '../components/Shell';
import { ErrorState, Loading } from '../components/States';
import { api } from '../lib/api';
import { useLive } from '../lib/live';
import { useDispatchers } from './AdminUsers';

type GroupBy = GrossHistoryResponse['group_by'];

const money = (n: number) => formatMoney(n).replace(/\.00$/, '');

const PRESETS: { label: string; range: (today: string) => [string, string] }[] = [
  { label: 'This week', range: (t) => [mondayOf(t), t] },
  { label: 'Last week', range: (t) => [addDays(mondayOf(t), -7), addDays(mondayOf(t), -1)] },
  { label: 'This month', range: (t) => [`${t.slice(0, 7)}-01`, t] },
  {
    label: 'Last month',
    range: (t) => {
      const first = `${t.slice(0, 7)}-01`;
      const end = addDays(first, -1);
      return [`${end.slice(0, 7)}-01`, end];
    },
  },
  { label: 'Last 90 days', range: (t) => [addDays(t, -89), t] },
  { label: 'This year', range: (t) => [`${t.slice(0, 4)}-01-01`, t] },
];

function csv(rows: (string | number | null)[][]): string {
  return rows
    .map((r) =>
      r
        .map((v) => {
          const s = v === null ? '' : String(v);
          // Never let a spreadsheet run a cell as a formula.
          const safe = /^[=+\-@]/.test(s) ? `'${s}` : s;
          return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
        })
        .join(','),
    )
    .join('\n');
}

export function GrossHistoryPage() {
  const today = businessDay();
  const [params, setParams] = useSearchParams();
  // The last 90 days by default: a new month's first days would show nothing.
  const from = params.get('from') ?? addDays(today, -89);
  const to = params.get('to') ?? today;
  const dispatcher = params.get('dispatcher') ?? '';
  const truck = params.get('truck') ?? '';
  const groupBy = (params.get('by') as GroupBy | null) ?? 'week';
  const [text, setText] = useState(params.get('q') ?? '');
  const live = useLive();
  const disp = useDispatchers();
  const set = (patch: Record<string, string>) => {
    const p = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) {
      if (v) p.set(k, v);
      else p.delete(k);
    }
    setParams(p, { replace: true });
  };
  const qs = new URLSearchParams({ from, to, group_by: groupBy });
  if (dispatcher) qs.set('dispatcher_id', dispatcher);
  if (truck) qs.set('truck_id', truck);
  if (params.get('q')) qs.set('q', params.get('q') as string);
  const q = useQuery({
    queryKey: ['gross-history', qs.toString()],
    queryFn: () => api<GrossHistoryResponse>('GET', `/gross/history?${qs.toString()}`),
  });
  const trucks: TruckRow[] = [...(live.board?.trucks ?? [])].sort((a, b) =>
    a.driver.localeCompare(b.driver),
  );

  const download = () => {
    if (!q.data) return;
    const rows: (string | number | null)[][] = [
      [
        'Date',
        'Driver',
        'Unit',
        'Dispatcher',
        'Amount',
        'Miles',
        'Day status',
        'Load',
        'Note',
        'Source',
      ],
      ...q.data.entries.map((e) => [
        e.work_day,
        e.driver,
        e.unit,
        e.dispatcher,
        e.amount,
        e.miles,
        e.day_status,
        e.load_ref,
        e.note ?? '',
        e.source === 'archive' ? 'Gross archive' : 'Board',
      ]),
    ];
    const url = URL.createObjectURL(new Blob([csv(rows)], { type: 'text/csv' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `gross_${from}_${to}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const field = 'flex min-w-0 flex-col gap-1';
  const control = 'input input-sm h-9 rounded-[12px] max-sm:h-11';

  return (
    <>
      <TopBar
        title="Gross history"
        subtitle={`${formatDayUS(from)} – ${formatDayUS(to)} · Gross entered on the board and the weeks of the Gross archive`}
      >
        <button className="btn btn-sm" onClick={download} disabled={!q.data}>
          <Download size={13} /> Download CSV
        </button>
      </TopBar>
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3 pb-4 pt-2 sm:px-6 sm:pb-6">
        <section
          className="panel flex flex-none flex-col gap-3 !rounded-[18px] p-3.5"
          role="search"
          aria-label="Filters"
        >
          <div className="flex flex-wrap items-end gap-x-3 gap-y-2">
            <div className={`${field} w-[150px] max-sm:flex-1`}>
              <span className="label !mb-0" aria-hidden>
                From
              </span>
              <DateField label="From" value={from} max={to} onChange={(d) => set({ from: d })} />
            </div>
            <div className={`${field} w-[150px] max-sm:flex-1`}>
              <span className="label !mb-0" aria-hidden>
                To
              </span>
              <DateField label="To" value={to} min={from} onChange={(d) => set({ to: d })} />
            </div>
            <div className="seg no-scrollbar max-w-full overflow-x-auto" aria-label="Quick ranges">
              {PRESETS.map((p) => {
                const [a, b] = p.range(today);
                return (
                  <button
                    key={p.label}
                    aria-pressed={a === from && b === to}
                    onClick={() => set({ from: a, to: b })}
                    className="max-sm:!h-9"
                  >
                    {p.label}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="grid grid-cols-1 gap-x-3 gap-y-2 sm:grid-cols-2 lg:grid-cols-4">
            <div className={field}>
              <span className="label !mb-0" aria-hidden>
                Dispatcher
              </span>
              <Select
                label="Dispatcher"
                value={dispatcher}
                onChange={(v) => set({ dispatcher: v })}
                options={[
                  { value: '', label: 'All dispatchers' },
                  ...(disp.data?.items ?? []).map((d) => ({
                    value: d.dispatcher_id,
                    label: titleCase(d.label),
                  })),
                ]}
              />
            </div>
            <div className={field}>
              <span className="label !mb-0" aria-hidden>
                Driver / truck
              </span>
              <Select
                label="Driver / truck"
                value={truck}
                onChange={(v) => set({ truck: v })}
                listMinWidth={240}
                options={[
                  { value: '', label: 'All drivers' },
                  ...trucks.map((t) => ({
                    value: t.truck_id,
                    label: titleCase(t.driver) || t.truck_id,
                    hint: `Unit ${t.unit}`,
                  })),
                ]}
              />
            </div>
            <form
              className={field}
              onSubmit={(e) => {
                e.preventDefault();
                set({ q: text.trim() });
              }}
            >
              <label className={field}>
                <span className="label !mb-0">Search name, unit, load</span>
                <span className="relative block">
                  <Search
                    size={14}
                    className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted"
                  />
                  <input
                    type="search"
                    enterKeyHint="search"
                    className={`${control} !pl-8`}
                    value={text}
                    placeholder="Press Enter to search"
                    onChange={(e) => setText(e.target.value)}
                    onBlur={() => set({ q: text.trim() })}
                  />
                </span>
              </label>
            </form>
            <div className={field}>
              <span className="label !mb-0" aria-hidden>
                Summarize by
              </span>
              <Select
                label="Summarize by"
                value={groupBy}
                onChange={(v) => set({ by: v })}
                options={[
                  { value: 'day', label: 'Day' },
                  { value: 'week', label: 'Week' },
                  { value: 'month', label: 'Month' },
                  { value: 'driver', label: 'Driver' },
                  { value: 'truck', label: 'Truck' },
                  { value: 'dispatcher', label: 'Dispatcher' },
                ]}
              />
            </div>
          </div>
        </section>

        {q.isLoading ? (
          <Loading />
        ) : q.error || !q.data ? (
          <ErrorState error={q.error} onRetry={() => void q.refetch()} />
        ) : (
          <div className="flex flex-col gap-3" data-testid="history">
            <div className="grid grid-cols-2 gap-2.5 sm:gap-3 md:grid-cols-4">
              {(
                [
                  ['Gross', money(q.data.totals.amount)],
                  ['Miles', q.data.totals.miles.toLocaleString('en-US')],
                  ['RPM', q.data.totals.rpm === null ? '—' : `$${q.data.totals.rpm.toFixed(2)}`],
                  ['Trucks', q.data.totals.trucks],
                ] as const
              ).map(([l, v]) => (
                <div
                  key={l}
                  className="flex min-w-0 flex-col gap-2 rounded-[18px] border border-[var(--card-border)] bg-card p-3.5 shadow-[var(--shadow)]"
                >
                  <span className="text-[12px] font-medium text-muted">{l}</span>
                  <span className="truncate text-[24px] font-semibold leading-none tracking-[-0.03em] tabular-nums">
                    {v}
                  </span>
                </div>
              ))}
            </div>
            <div className="grid gap-3 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
              <div className="panel table-card max-h-[70vh] overflow-auto !rounded-[18px]">
                <table className="data-table" data-testid="history-groups">
                  <thead>
                    <tr>
                      <th>
                        {groupBy === 'driver'
                          ? 'Driver'
                          : groupBy === 'truck'
                            ? 'Truck'
                            : groupBy === 'dispatcher'
                              ? 'Dispatcher'
                              : 'Period'}
                      </th>
                      <th className="text-right">Gross</th>
                      <th className="text-right">Miles</th>
                      <th className="text-right">Trucks</th>
                    </tr>
                  </thead>
                  <tbody>
                    {q.data.groups.map((g) => (
                      <tr key={g.key}>
                        <td className="whitespace-nowrap">
                          {groupBy === 'day'
                            ? formatDayUS(g.from)
                            : groupBy === 'week'
                              ? `${formatDayUS(g.from)} – ${formatDayUS(g.to)}`
                              : titleCase(g.label)}
                        </td>
                        <td className="text-right font-medium tabular-nums">{money(g.amount)}</td>
                        <td className="text-right tabular-nums">
                          {g.miles.toLocaleString('en-US')}
                        </td>
                        <td className="text-right tabular-nums">{g.trucks}</td>
                      </tr>
                    ))}
                    {q.data.groups.length === 0 && (
                      <tr>
                        <td colSpan={4} className="py-6 text-center text-muted">
                          No gross in this range.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
              <div className="panel table-card max-h-[70vh] overflow-auto !rounded-[18px]">
                <table className="data-table" data-testid="history-rows">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Driver</th>
                      <th>Unit</th>
                      <th>Dispatcher</th>
                      <th className="text-right">Amount</th>
                      <th className="text-right">Miles</th>
                      <th>Status</th>
                      <th>Load</th>
                    </tr>
                  </thead>
                  <tbody>
                    {q.data.entries.map((e) => (
                      <tr key={`${e.work_day}|${e.truck_id}|${e.driver}`}>
                        <td className="whitespace-nowrap tabular-nums">
                          {formatDayUS(e.work_day)}
                          {e.source === 'archive' && (
                            <span
                              className="ml-1.5 rounded-full border border-line px-1.5 py-[1px] text-[10px] text-muted"
                              title="From the Gross archive spreadsheet"
                            >
                              Archive
                            </span>
                          )}
                        </td>
                        <td className="whitespace-nowrap">{titleCase(e.driver)}</td>
                        <td className="mono">{e.unit}</td>
                        <td className="whitespace-nowrap">{titleCase(e.dispatcher)}</td>
                        <td className="text-right tabular-nums">
                          {e.amount === null ? '' : money(e.amount)}
                        </td>
                        <td className="text-right tabular-nums">{e.miles ?? ''}</td>
                        <td className="whitespace-nowrap text-[11.5px] text-text-2">
                          {e.day_status ? titleCase(e.day_status.replace('_', ' ')) : ''}
                          {e.note && (
                            <span className="text-muted">
                              {e.day_status ? ' · ' : ''}
                              {e.note}
                            </span>
                          )}
                        </td>
                        <td className="mono">{e.load_ref}</td>
                      </tr>
                    ))}
                    {q.data.entries.length === 0 && (
                      <tr>
                        <td colSpan={8} className="py-6 text-center text-muted">
                          No entries in this range.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
                {q.data.truncated && (
                  <div className="p-3 text-[11px] text-muted">
                    Showing the newest {q.data.entries.length} rows; totals include all. Narrow the
                    filters to see the rest.
                  </div>
                )}
              </div>
            </div>
            {q.data.archive ? (
              <p className="flex flex-wrap items-center gap-x-2 gap-y-1 px-1 text-[11.5px] text-muted">
                <span>
                  {q.data.archive.weeks} weeks ({formatDayUS(q.data.archive.first ?? from)} –{' '}
                  {formatDayUS(addDays(q.data.archive.last ?? to, 6))}) come from the Gross archive
                  spreadsheet, read again every 15 minutes; for those weeks the archive is the
                  record. Later weeks are the board's.
                </span>
                <button
                  className="btn btn-sm"
                  onClick={() => set({ from: q.data?.archive?.first ?? from, to: today })}
                >
                  Whole archive
                </button>
              </p>
            ) : (
              <p className="px-1 text-[11.5px] text-muted">
                History holds every week entered on the board.
              </p>
            )}
          </div>
        )}
      </div>
    </>
  );
}
