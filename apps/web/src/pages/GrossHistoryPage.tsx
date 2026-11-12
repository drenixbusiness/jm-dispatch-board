/**
 * Gross history (admin and CEO): every day of Gross the board has, filtered by dates, dispatcher,
 * truck and text (driver, unit, load), summarized by day / week / month / truck / dispatcher.
 * Dispatcher and driver are the ones of the time the entry was made. CSV export of the rows.
 */
import { useQuery } from '@tanstack/react-query';
import { Download } from 'lucide-react';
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
import { TopBar } from '../components/Shell';
import { ErrorState, Loading } from '../components/States';
import { api } from '../lib/api';
import { useLive } from '../lib/live';
import { useDispatchers } from './AdminUsers';

type GroupBy = GrossHistoryResponse['group_by'];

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
  const from = params.get('from') ?? `${today.slice(0, 7)}-01`;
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
      ['Date', 'Driver', 'Unit', 'Dispatcher', 'Amount', 'Miles', 'Day status', 'Load'],
      ...q.data.entries.map((e) => [
        e.work_day,
        e.driver,
        e.unit,
        e.dispatcher,
        e.amount,
        e.miles,
        e.day_status,
        e.load_ref,
      ]),
    ];
    const url = URL.createObjectURL(new Blob([csv(rows)], { type: 'text/csv' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `gross_${from}_${to}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <>
      <TopBar title="Gross history">
        <span className="text-muted">
          {formatDayUS(from)} – {formatDayUS(to)}
        </span>
      </TopBar>
      <div className="mx-3 mt-3 flex flex-wrap items-end gap-2" role="search" aria-label="Filters">
        <label>
          <span className="label">From</span>
          <input
            type="date"
            className="input input-sm"
            value={from}
            max={to}
            onChange={(e) => set({ from: e.target.value })}
          />
        </label>
        <label>
          <span className="label">To</span>
          <input
            type="date"
            className="input input-sm"
            value={to}
            min={from}
            onChange={(e) => set({ to: e.target.value })}
          />
        </label>
        <div className="flex flex-wrap gap-1">
          {PRESETS.map((p) => {
            const [a, b] = p.range(today);
            return (
              <button
                key={p.label}
                className="btn btn-sm"
                data-active={a === from && b === to}
                onClick={() => set({ from: a, to: b })}
              >
                {p.label}
              </button>
            );
          })}
        </div>
        <label>
          <span className="label">Dispatcher</span>
          <select
            className="input input-sm"
            value={dispatcher}
            onChange={(e) => set({ dispatcher: e.target.value })}
          >
            <option value="">All</option>
            {disp.data?.items.map((d) => (
              <option key={d.dispatcher_id} value={d.dispatcher_id}>
                {d.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span className="label">Driver / truck</span>
          <select
            className="input input-sm max-w-[200px]"
            value={truck}
            onChange={(e) => set({ truck: e.target.value })}
          >
            <option value="">All</option>
            {trucks.map((t) => (
              <option key={t.truck_id} value={t.truck_id}>
                {t.driver || t.truck_id} (#{t.unit})
              </option>
            ))}
          </select>
        </label>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            set({ q: text.trim() });
          }}
        >
          <label>
            <span className="label">Search name, unit, load</span>
            <input
              className="input input-sm w-[170px]"
              value={text}
              onChange={(e) => setText(e.target.value)}
              onBlur={() => set({ q: text.trim() })}
            />
          </label>
        </form>
        <label>
          <span className="label">Summarize by</span>
          <select
            className="input input-sm"
            value={groupBy}
            onChange={(e) => set({ by: e.target.value })}
          >
            <option value="day">Day</option>
            <option value="week">Week</option>
            <option value="month">Month</option>
            <option value="truck">Driver</option>
            <option value="dispatcher">Dispatcher</option>
          </select>
        </label>
        <button className="btn btn-sm ml-auto" onClick={download} disabled={!q.data}>
          <Download size={13} /> CSV
        </button>
      </div>

      {q.isLoading ? (
        <Loading />
      ) : q.error || !q.data ? (
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      ) : (
        <div className="m-3 flex min-h-0 flex-1 flex-col gap-3 overflow-auto" data-testid="history">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            {(
              [
                ['Gross', formatMoney(q.data.totals.amount)],
                ['Miles', q.data.totals.miles.toLocaleString('en-US')],
                ['RPM', q.data.totals.rpm === null ? '—' : `$${q.data.totals.rpm.toFixed(2)}`],
                ['Trucks', q.data.totals.trucks],
              ] as const
            ).map(([l, v]) => (
              <div key={l} className="panel p-3">
                <div className="text-[11px] uppercase tracking-wider text-muted">{l}</div>
                <div className="mono mt-1 text-[22px] font-semibold">{v}</div>
              </div>
            ))}
          </div>
          <div className="grid min-h-0 gap-3 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
            <div className="panel overflow-auto">
              <table className="data-table" data-testid="history-groups">
                <thead>
                  <tr>
                    <th>
                      {groupBy === 'truck'
                        ? 'Driver'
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
                      <td>
                        {groupBy === 'day'
                          ? formatDayUS(g.from)
                          : groupBy === 'week'
                            ? `${formatDayUS(g.from)} – ${formatDayUS(g.to)}`
                            : g.label}
                      </td>
                      <td className="mono text-right">{formatMoney(g.amount)}</td>
                      <td className="mono text-right">{g.miles.toLocaleString('en-US')}</td>
                      <td className="mono text-right">{g.trucks}</td>
                    </tr>
                  ))}
                  {q.data.groups.length === 0 && (
                    <tr>
                      <td colSpan={4} className="text-muted">
                        No gross in this range.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            <div className="panel overflow-auto">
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
                    <tr key={`${e.work_day}|${e.truck_id}`}>
                      <td className="mono whitespace-nowrap">{formatDayUS(e.work_day)}</td>
                      <td className="whitespace-nowrap">{e.driver}</td>
                      <td className="mono">{e.unit}</td>
                      <td>{e.dispatcher}</td>
                      <td className="mono text-right">
                        {e.amount === null ? '' : formatMoney(e.amount)}
                      </td>
                      <td className="mono text-right">{e.miles ?? ''}</td>
                      <td className="text-[11px]">{e.day_status ?? ''}</td>
                      <td className="mono">{e.load_ref}</td>
                    </tr>
                  ))}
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
          <p className="text-[11px] text-muted">
            History holds every week entered on the board. Weeks from before the board are in the
            history spreadsheet.
          </p>
        </div>
      )}
    </>
  );
}
