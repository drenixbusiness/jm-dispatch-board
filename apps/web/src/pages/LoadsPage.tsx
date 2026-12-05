import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ArrowUpRight } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
  formatDayUS,
  formatMoney,
  loadNumbers,
  type LoadListRow,
  type LoadsResponse,
} from '@jm/shared';
import { DateField } from '../components/DateField';
import { LoadTrailerId } from '../components/LoadDetails';
import { Select } from '../components/Select';
import { TopBar, titleCase } from '../components/Shell';
import { Empty, ErrorState, Loading } from '../components/States';
import { api } from '../lib/api';

const date = (day?: string | null) => (day ? formatDayUS(day) : '—');
const rowKey = (row: LoadListRow) => JSON.stringify([row.work_day, row.truck_id, row.load_id]);
const HEADINGS = [
  'Load ID',
  'Driver name',
  'Dispatcher name',
  'LOT PU date',
  'LOT Del date',
  'Trailer ID',
  'Deadhead miles',
  'Loaded miles',
  'Price',
];
const NO_FILTERS = { dispatcher: '', from: '', to: '' };

const LINK =
  'focus-ring mono flex min-h-11 min-w-0 items-center gap-1 rounded font-semibold text-accent underline underline-offset-2 [overflow-wrap:anywhere] hover:decoration-2 md:min-h-9 md:py-2';

function LoadId({ id }: { id: string }) {
  // The team types several loads in one cell ("5150661 / 5170818"): each opens on its own.
  const numbers = loadNumbers(id);
  if (numbers.length < 2)
    return (
      <a
        href={`/api/loads/datatruck?${new URLSearchParams({ loadId: id })}`}
        target="_blank"
        rel="noopener noreferrer"
        className={`${LINK} md:px-3`}
        aria-label={`Open load ${id} in Datatruck (new tab)`}
      >
        <span>{id}</span>
        <ArrowUpRight size={13} aria-hidden className="shrink-0" />
      </a>
    );
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 md:px-3">
      {numbers.map((n, i) => (
        <span key={n} className="flex items-center gap-x-1.5">
          {i > 0 && (
            <span aria-hidden className="text-muted">
              /
            </span>
          )}
          <a
            href={`/api/loads/datatruck?${new URLSearchParams({ loadId: id, part: n })}`}
            target="_blank"
            rel="noopener noreferrer"
            className={LINK}
            aria-label={`Open load ${n} in Datatruck (new tab)`}
          >
            <span>{n}</span>
            <ArrowUpRight size={13} aria-hidden className="shrink-0" />
          </a>
        </span>
      ))}
    </span>
  );
}

export function LoadsPage() {
  const [filters, setFilters] = useState(NO_FILTERS);
  const [search, setSearch] = useState('');
  const [term, setTerm] = useState('');
  const [page, setPage] = useState(1);
  const scroll = useRef<HTMLDivElement>(null);
  const goToPage = (n: number) => {
    setPage(n);
    if (scroll.current) scroll.current.scrollTop = 0;
  };
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setTerm(search.trim());
      setPage(1);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [search]);
  const setFilter = (key: keyof typeof filters, value: string) => {
    setFilters((current) => ({ ...current, [key]: value }));
    setPage(1);
  };
  const params = new URLSearchParams({ page: String(page) });
  for (const [key, value] of Object.entries({ ...filters, q: term })) {
    if (value) params.set(key, value);
  }
  const query = useQuery({
    queryKey: ['loads', params.toString()],
    queryFn: () => api<LoadsResponse>('GET', `/loads?${params}`),
    placeholderData: keepPreviousData,
    refetchInterval: 60_000,
  });
  const data = query.data;
  const filtered = search.trim() || Object.values(filters).some(Boolean);
  const pages = data ? Math.ceil(data.total / data.page_size) : 0;
  return (
    <>
      <TopBar title="Loads" />
      <div
        ref={scroll}
        className="min-h-0 flex-1 overflow-y-auto px-3 pb-4 pt-2 sm:px-6 sm:pb-6"
        data-testid="loads"
      >
        <section
          className="panel mb-3 flex flex-wrap items-end gap-x-3 gap-y-2 p-3"
          role="search"
          aria-label="Load filters"
        >
          <div className="grid w-full grid-cols-2 gap-3 sm:w-auto sm:grid-cols-[9rem_9rem]">
            <div className="flex min-w-0 flex-col gap-1">
              <span className="label !mb-0" aria-hidden>
                Gross date from
              </span>
              <DateField
                label="Gross date from"
                placeholder="Any date"
                value={filters.from}
                max={filters.to || undefined}
                onChange={(value) => setFilter('from', value)}
              />
            </div>
            <div className="flex min-w-0 flex-col gap-1">
              <span className="label !mb-0" aria-hidden>
                Gross date to
              </span>
              <DateField
                label="Gross date to"
                placeholder="Any date"
                value={filters.to}
                min={filters.from || undefined}
                onChange={(value) => setFilter('to', value)}
              />
            </div>
          </div>
          <div className="flex w-full min-w-0 flex-col gap-1 sm:w-44">
            <span className="label !mb-0" aria-hidden>
              Dispatcher
            </span>
            <Select
              label="Dispatcher"
              value={filters.dispatcher}
              options={[
                { value: '', label: 'All dispatchers' },
                ...(data?.dispatchers ?? []).map((name) => ({
                  value: name,
                  label: titleCase(name),
                })),
              ]}
              onChange={(value) => setFilter('dispatcher', value)}
            />
          </div>
          <label className="flex w-full min-w-0 flex-col gap-1 sm:w-64">
            <span className="label !mb-0">Search loads</span>
            <input
              className="input h-9 w-full min-w-0 max-sm:h-11"
              type="search"
              placeholder="Load ID, driver, trailer…"
              maxLength={200}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </label>
          {filtered && (
            <button
              type="button"
              className="btn h-9 max-sm:h-11"
              onClick={() => {
                setFilters(NO_FILTERS);
                setSearch('');
                setTerm('');
                setPage(1);
              }}
            >
              Clear filters
            </button>
          )}
        </section>
        {query.error ? (
          <ErrorState error={query.error} onRetry={() => void query.refetch()} />
        ) : !data ? (
          <Loading />
        ) : data.items.length === 0 ? (
          <Empty title={filtered ? 'No matching loads' : 'No saved loads'} />
        ) : (
          <>
            <div className="panel table-card hidden overflow-x-auto md:block">
              <table className="data-table" aria-label="Loads">
                <thead>
                  <tr>
                    {HEADINGS.map((heading) => (
                      <th key={heading} scope="col">
                        {heading}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((r) => (
                    <tr key={rowKey(r)}>
                      <td className="!p-0">
                        <LoadId id={r.load_id} />
                      </td>
                      <td>{titleCase(r.driver) || '—'}</td>
                      <td>{titleCase(r.dispatcher) || '—'}</td>
                      <td className="mono whitespace-nowrap">{date(r.pickup_date)}</td>
                      <td className="mono whitespace-nowrap">{date(r.delivery_date)}</td>
                      <td className="mono">
                        <LoadTrailerId data={r} />
                      </td>
                      <td className="mono">{r.deadhead_miles ?? '—'}</td>
                      <td className="mono">{r.loaded_miles ?? '—'}</td>
                      <td className="mono whitespace-nowrap">{formatMoney(r.price) || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex flex-col gap-2 md:hidden">
              {data.items.map((r) => (
                <article key={rowKey(r)} className="panel p-3">
                  <div className="flex items-center justify-between gap-2">
                    <LoadId id={r.load_id} />
                    <span className="mono whitespace-nowrap font-semibold">
                      <span className="sr-only">Price </span>
                      {formatMoney(r.price) || '—'}
                    </span>
                  </div>
                  <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-[13px]">
                    <dt className="text-muted">Driver name</dt>
                    <dd>{titleCase(r.driver) || '—'}</dd>
                    <dt className="text-muted">Dispatcher name</dt>
                    <dd>{titleCase(r.dispatcher) || '—'}</dd>
                    <dt className="text-muted">LOT PU date</dt>
                    <dd>{date(r.pickup_date)}</dd>
                    <dt className="text-muted">LOT Del date</dt>
                    <dd>{date(r.delivery_date)}</dd>
                    <dt className="text-muted">Trailer ID</dt>
                    <dd>
                      <LoadTrailerId data={r} />
                    </dd>
                    <dt className="text-muted">Deadhead miles</dt>
                    <dd>{r.deadhead_miles ?? '—'}</dd>
                    <dt className="text-muted">Loaded miles</dt>
                    <dd>{r.loaded_miles ?? '—'}</dd>
                  </dl>
                </article>
              ))}
            </div>
            {pages > 1 && (
              <nav
                aria-label="Load pages"
                className="mt-3 flex flex-wrap items-center justify-end gap-2"
              >
                <button
                  type="button"
                  className="btn btn-sm max-sm:h-11"
                  disabled={query.isPlaceholderData || data.page <= 1}
                  onClick={() => goToPage(data.page - 1)}
                >
                  Previous
                </button>
                <span className="text-[12px] text-muted" aria-live="polite">
                  Page {data.page} of {pages}
                </span>
                <button
                  type="button"
                  className="btn btn-sm max-sm:h-11"
                  disabled={query.isPlaceholderData || data.page >= pages}
                  onClick={() => goToPage(data.page + 1)}
                >
                  Next
                </button>
              </nav>
            )}
          </>
        )}
      </div>
    </>
  );
}
