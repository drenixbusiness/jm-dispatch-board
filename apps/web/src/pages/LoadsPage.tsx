import { useQuery } from '@tanstack/react-query';
import { AlertTriangle } from 'lucide-react';
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { formatDayUS, loadWarningDays, type LoadListRow, type LoadsResponse } from '@jm/shared';
import { DatatruckLink, LoadDateWarning, LoadTrailerId } from '../components/LoadDetails';
import { Select } from '../components/Select';
import { TopBar, titleCase } from '../components/Shell';
import { Empty, ErrorState, Loading } from '../components/States';
import { api } from '../lib/api';

const date = (day?: string | null) => (day ? formatDayUS(day) : '—');
const rowKey = (row: LoadListRow) => `${row.truck_id}:${row.work_day ?? ''}`;

function LoadId({ row }: { row: LoadListRow }) {
  return (
    <div className="flex min-w-0 flex-col items-start gap-1">
      <span className="mono font-semibold [overflow-wrap:anywhere]">{row.load_id}</span>
      <DatatruckLink truckId={row.truck_id} loadId={row.load_id} day={row.work_day} />
    </div>
  );
}

export function LoadsPage() {
  const [params, setParams] = useSearchParams();
  const [search, setSearch] = useState('');
  const source = params.get('source') === 'gross' ? 'gross' : 'board';
  const lateOnly = params.get('late') === '1';
  const query = useQuery({
    queryKey: ['loads', source],
    queryFn: () => api<LoadsResponse>('GET', `/loads?source=${source}`),
  });
  const all = query.data?.items ?? [];
  const late = all.filter((r) => loadWarningDays(r) !== null).length;
  const needle = search.trim().toLowerCase();
  const shown = all.filter(
    (r) =>
      (!lateOnly || loadWarningDays(r) !== null) &&
      [r.load_id, r.driver, r.unit, r.trailer_id, r.dispatcher]
        .join(' ')
        .toLowerCase()
        .includes(needle),
  );
  const setFilter = (key: 'source' | 'late', value: string | null) => {
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        if (value) next.set(key, value);
        else next.delete(key);
        return next;
      },
      { replace: true },
    );
  };
  return (
    <>
      <TopBar title="Loads" />
      <div
        className="min-h-0 flex-1 overflow-y-auto px-3 pb-4 pt-2 sm:px-6 sm:pb-6"
        data-testid="loads"
      >
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <Select
            label="Load source"
            value={source}
            options={[
              { value: 'board', label: 'Current Board' },
              { value: 'gross', label: 'Gross this week' },
            ]}
            onChange={(value) => setFilter('source', value === 'gross' ? 'gross' : null)}
          />
          <input
            className="input w-full max-w-xs flex-1"
            type="search"
            aria-label="Search loads"
            placeholder="Search load, trailer, driver…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          {(late > 0 || lateOnly) && (
            <button
              type="button"
              aria-pressed={lateOnly}
              className="btn bg-danger-soft text-danger"
              onClick={() => setFilter('late', lateOnly ? null : '1')}
            >
              <AlertTriangle size={15} aria-hidden /> {late} {late === 1 ? 'load' : 'loads'} over 7
              days
            </button>
          )}
        </div>
        {query.isLoading ? (
          <Loading />
        ) : query.error ? (
          <ErrorState error={query.error} onRetry={() => void query.refetch()} />
        ) : shown.length === 0 ? (
          <Empty
            title={
              lateOnly ? 'No loads over 7 days' : needle ? 'No matching loads' : 'No saved loads'
            }
          />
        ) : (
          <>
            <div className="panel table-card hidden overflow-x-auto md:block">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Load ID</th>
                    <th>Trailer ID</th>
                    <th>Truck</th>
                    <th>Driver</th>
                    <th>Dispatcher</th>
                    {source === 'gross' && <th>Gross day</th>}
                    <th>LOT PU date</th>
                    <th>LOT Del date</th>
                    <th>Alert</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((r) => (
                    <tr key={rowKey(r)}>
                      <td>
                        <LoadId row={r} />
                      </td>
                      <td className="mono">
                        <LoadTrailerId data={r} />
                      </td>
                      <td className="mono">{r.unit || '—'}</td>
                      <td>{titleCase(r.driver) || '—'}</td>
                      <td>{titleCase(r.dispatcher)}</td>
                      {source === 'gross' && (
                        <td className="mono whitespace-nowrap">{date(r.work_day)}</td>
                      )}
                      <td className="mono whitespace-nowrap">{date(r.pickup_date)}</td>
                      <td className="mono whitespace-nowrap">{date(r.delivery_date)}</td>
                      <td>
                        <LoadDateWarning data={r} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex flex-col gap-2 md:hidden">
              {shown.map((r) => (
                <article key={rowKey(r)} className="panel p-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <LoadId row={r} />
                    <span className="text-[12px] text-muted">{r.unit ? `Unit ${r.unit}` : ''}</span>
                  </div>
                  <div className="mt-1 text-[13px]">
                    {titleCase(r.driver) || '—'} · {titleCase(r.dispatcher)}
                  </div>
                  <dl className="my-2 grid grid-cols-2 gap-x-3 gap-y-1 text-[12px]">
                    <dt className="text-muted">Trailer ID</dt>
                    <dd>
                      <LoadTrailerId data={r} />
                    </dd>
                    <dt className="text-muted">LOT PU date</dt>
                    <dd>{date(r.pickup_date)}</dd>
                    <dt className="text-muted">LOT Del date</dt>
                    <dd>{date(r.delivery_date)}</dd>
                    {r.work_day && (
                      <>
                        <dt className="text-muted">Gross day</dt>
                        <dd>{date(r.work_day)}</dd>
                      </>
                    )}
                  </dl>
                  <LoadDateWarning data={r} />
                </article>
              ))}
            </div>
          </>
        )}
      </div>
    </>
  );
}
