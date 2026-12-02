/**
 * Admin → Metrics: server status, requests, latency, errors, Google Sheets calls and the write
 * budget, sessions, database and the weekly archive. Refreshes every 5 seconds.
 */
import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { BUSINESS_TZ, formatStamp, type MetricsResponse } from '@jm/shared';
import { ErrorState, Loading } from '../components/States';
import { api } from '../lib/api';

function Tile({
  label,
  value,
  sub,
  tone,
}: {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  tone?: 'ok' | 'warn' | 'danger';
}) {
  const color =
    tone === 'danger'
      ? 'text-danger'
      : tone === 'warn'
        ? 'text-warn'
        : tone === 'ok'
          ? 'text-ok'
          : '';
  return (
    <div className="panel p-3" data-metric={label}>
      <div className="text-[11px] uppercase tracking-wider text-muted">{label}</div>
      <div className={`mono mt-1 text-[20px] font-semibold ${color}`}>{value}</div>
      {sub && <div className="mt-0.5 text-[11px] text-muted">{sub}</div>}
    </div>
  );
}

function uptime(s: number): string {
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  return d > 0 ? `${d}d ${h}h` : h > 0 ? `${h}h ${m}m` : `${m}m`;
}

const stamp = (iso: string | null) => (iso ? formatStamp(new Date(iso), BUSINESS_TZ) : '—');

/** Requests per minute as small bars (last 15 minutes). */
function Bars({ data }: { data: MetricsResponse['http']['last_minutes'] }) {
  const max = Math.max(1, ...data.map((d) => d.requests));
  return (
    <div className="flex h-[70px] items-end gap-1" aria-label="Requests per minute">
      {data.map((d) => (
        <div
          key={d.minute}
          className="flex flex-1 flex-col justify-end"
          title={`${stamp(d.minute)}: ${d.requests} requests, ${d.errors} errors, p95 ${d.p95} ms`}
        >
          <div
            className="rounded-t-[3px] bg-accent"
            style={{ height: `${Math.max(2, (d.requests / max) * 64)}px` }}
          />
          {d.errors > 0 && (
            <div
              className="bg-danger"
              style={{ height: `${Math.max(2, (d.errors / max) * 64)}px` }}
            />
          )}
        </div>
      ))}
    </div>
  );
}

export function MetricsTab() {
  const q = useQuery({
    queryKey: ['admin', 'metrics'],
    queryFn: () => api<MetricsResponse>('GET', '/admin/metrics'),
    refetchInterval: 5000,
  });
  if (q.isLoading) return <Loading />;
  if (q.error || !q.data) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  const m = q.data;
  const errRate = m.http.requests > 0 ? (m.http.errors_5xx / m.http.requests) * 100 : 0;
  const budget = m.sheets.budget_used_last_minute / Math.max(1, m.sheets.budget_limit);
  return (
    <div className="flex flex-col gap-3" data-testid="metrics">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-6">
        <Tile
          label="Server"
          value={m.sheets.mode}
          tone={m.sheets.mode === 'NORMAL' ? 'ok' : m.sheets.mode === 'SHEET' ? 'warn' : 'danger'}
          sub={`up ${uptime(m.uptime_s)} · Node ${m.process.node}`}
        />
        <Tile
          label="Sync"
          value={m.sheets.sync}
          tone={m.sheets.sync === 'synced' ? 'ok' : m.sheets.sync === 'offline' ? 'danger' : 'warn'}
          sub={`${m.sheets.outbox_pending} waiting · last write ${stamp(m.sheets.last_write_at)}`}
        />
        <Tile
          label="Memory"
          value={`${m.process.rss_mb} MB`}
          tone={m.process.rss_mb > 380 ? 'danger' : m.process.rss_mb > 300 ? 'warn' : 'ok'}
          sub={`heap ${m.process.heap_used_mb}/${m.process.heap_total_mb} MB · limit 450`}
        />
        <Tile
          label="Requests / min"
          value={m.http.per_minute}
          sub={`${m.http.requests} since ${stamp(m.http.since)}`}
        />
        <Tile
          label="Latency p95"
          value={`${m.http.latency_ms.p95} ms`}
          tone={m.http.latency_ms.p95 > 200 ? 'warn' : 'ok'}
          sub={`p50 ${m.http.latency_ms.p50} · p99 ${m.http.latency_ms.p99} · max ${m.http.latency_ms.max}`}
        />
        <Tile
          label="Errors"
          value={`${m.http.errors_5xx} / ${m.http.errors_4xx}`}
          tone={m.http.errors_5xx > 0 ? 'danger' : 'ok'}
          sub={`server (5xx) / client (4xx) · ${errRate.toFixed(2)}% 5xx`}
        />
        <Tile
          label="Users online"
          value={m.sessions.users_online}
          sub={`${m.sessions.active} sessions · ${m.sse.clients} live streams`}
        />
        <Tile
          label="Sheets calls"
          value={m.sheets.calls}
          tone={m.sheets.failures > 0 ? 'warn' : 'ok'}
          sub={`${m.sheets.failures} failed · p95 ${m.sheets.latency_ms.p95} ms`}
        />
        <Tile
          label="Write budget"
          value={`${m.sheets.budget_used_last_minute}/${m.sheets.budget_limit}`}
          tone={budget > 0.9 ? 'danger' : budget > 0.6 ? 'warn' : 'ok'}
          sub="Google writes in the last minute"
        />
        <Tile
          label="Event loop"
          value={`${m.process.event_loop_lag_ms} ms`}
          tone={m.process.event_loop_lag_ms > 50 ? 'warn' : 'ok'}
          sub="average delay"
        />
        <Tile label="Database" value={`${m.db.size_mb} MB`} sub={`${m.db.gross_rows} gross rows`} />
        <Tile
          label="Gross archive"
          value={m.archive.reading ? `${m.archive.weeks} weeks read` : 'off'}
          tone={m.archive.reading && m.archive.weeks > 0 ? 'ok' : 'warn'}
          sub={
            !m.archive.reading
              ? 'SHEET_GROSS_ARCHIVE_ID not set'
              : `read ${stamp(m.archive.read_at)} · weekly tabs ${
                  m.archive.enabled
                    ? `written, last ${m.archive.last_week ?? 'waiting'}`
                    : 'not written yet'
                }`
          }
        />
      </div>

      <div className="panel p-3">
        <div className="mb-2 text-[12px] font-medium text-text-2">
          Requests per minute, last 15 minutes (red: errors)
        </div>
        <Bars data={m.http.last_minutes} />
      </div>

      <div className="grid gap-3 lg:grid-cols-3">
        <div className="panel table-card overflow-auto lg:col-span-2">
          <table className="data-table">
            <thead>
              <tr>
                <th>Route</th>
                <th className="text-right">Requests</th>
                <th className="text-right">Errors</th>
                <th className="text-right">p50 ms</th>
                <th className="text-right">p95 ms</th>
                <th className="text-right">Max ms</th>
              </tr>
            </thead>
            <tbody>
              {m.http.by_route.slice(0, 30).map((r) => (
                <tr key={r.route}>
                  <td className="mono">{r.route}</td>
                  <td className="mono text-right">{r.count}</td>
                  <td className={`mono text-right ${r.errors > 0 ? 'text-danger' : ''}`}>
                    {r.errors}
                  </td>
                  <td className="mono text-right">{r.p50}</td>
                  <td className="mono text-right">{r.p95}</td>
                  <td className="mono text-right">{r.max}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="panel table-card overflow-auto">
          <table className="data-table">
            <thead>
              <tr>
                <th>Error code</th>
                <th className="text-right">Count</th>
              </tr>
            </thead>
            <tbody>
              {m.http.by_code.length === 0 && (
                <tr>
                  <td colSpan={2} className="text-muted">
                    No errors since the server started.
                  </td>
                </tr>
              )}
              {m.http.by_code.map((c) => (
                <tr key={c.code}>
                  <td className="mono">{c.code}</td>
                  <td className="mono text-right">{c.count}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="p-3 text-[11px] text-muted">
            Counters start at zero when the server restarts. Logs with details: Sync and logs.
          </div>
        </div>
      </div>
    </div>
  );
}
