/**
 * CEO dashboard (admin and CEO; the CEO's first page): the fleet right now, gross for the week
 * and the month, how many trucks are below / on / above plan, top and bottom drivers, and gross
 * by dispatcher group. Plan rules are in DECISIONS.md (weekly plan prorated by days).
 */
import { useQuery } from '@tanstack/react-query';
import { ArrowDownRight, ArrowUpRight, CheckCircle2 } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  formatDayUS,
  formatMoney,
  type DashboardResponse,
  type DriverGross,
  type PlanSummary,
} from '@jm/shared';
import { TopBar } from '../components/Shell';
import { ErrorState, Loading } from '../components/States';
import { api } from '../lib/api';

function Tile({
  label,
  value,
  sub,
  to,
}: {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  to?: string;
}) {
  const body = (
    <>
      <div className="text-[11px] uppercase tracking-wider text-muted">{label}</div>
      <div className="mono mt-1 text-[24px] font-semibold leading-tight">{value}</div>
      {sub && <div className="mt-0.5 text-[11px] text-muted">{sub}</div>}
    </>
  );
  return to ? (
    <Link to={to} className="panel focus-ring block p-3 hover:bg-surface-2" data-tile={label}>
      {body}
    </Link>
  ) : (
    <div className="panel p-3" data-tile={label}>
      {body}
    </div>
  );
}

const range = (s: { from: string; to: string }) => `${formatDayUS(s.from)} – ${formatDayUS(s.to)}`;

/** Below / met / above as one segmented bar, with counts in text (never color alone). */
function PlanBar({ s, title }: { s: PlanSummary; title: string }) {
  const total = s.below + s.met + s.above;
  const seg = (n: number, cls: string, label: string) =>
    n > 0 ? (
      <div
        className={`${cls} h-full first:rounded-l-[4px] last:rounded-r-[4px]`}
        style={{ width: `${(n / Math.max(1, total)) * 100}%` }}
        title={`${label}: ${n} of ${total}`}
      />
    ) : null;
  return (
    <div className="panel p-3" data-plan={title}>
      <div className="flex items-baseline justify-between">
        <div className="font-medium">{title}</div>
        <div className="text-[11px] text-muted">{range(s)}</div>
      </div>
      <div className="mt-1 text-[11px] text-muted">
        Plan per truck {formatMoney(s.plan)} · total gross{' '}
        <span className="mono text-text">{formatMoney(s.total_amount)}</span>
      </div>
      <div className="mt-3 flex h-[10px] gap-[2px]" aria-hidden>
        {seg(s.below, 'bg-danger', 'Below plan')}
        {seg(s.met, 'bg-ok', 'Met plan')}
        {seg(s.above, 'bg-accent', 'Above plan')}
      </div>
      <div className="mt-2 grid grid-cols-3 gap-2 text-[12px]">
        <div>
          <ArrowDownRight size={12} className="mr-1 inline text-danger" />
          Below <b className="mono">{s.below}</b>
        </div>
        <div>
          <CheckCircle2 size={12} className="mr-1 inline text-ok" />
          Met <b className="mono">{s.met}</b>
        </div>
        <div>
          <ArrowUpRight size={12} className="mr-1 inline text-accent" />
          Above <b className="mono">{s.above}</b>
        </div>
      </div>
    </div>
  );
}

function DriverList({
  title,
  rows,
  mode,
}: {
  title: string;
  rows: DriverGross[];
  mode: 'top' | 'bottom';
}) {
  return (
    <div className="panel" data-list={title}>
      <div className="border-b border-line px-3 py-2 font-medium">{title}</div>
      {rows.length === 0 ? (
        <div className="p-3 text-[12px] text-muted">
          {mode === 'bottom' ? 'Every truck is on plan.' : 'No gross entered yet.'}
        </div>
      ) : (
        <table className="data-table">
          <tbody>
            {rows.map((r, i) => (
              <tr key={r.truck_id}>
                <td className="mono w-[24px] text-muted">{i + 1}</td>
                <td>
                  <div className="truncate">{r.driver || r.truck_id}</div>
                  <div className="text-[11px] text-muted">
                    #{r.unit} · {r.dispatcher}
                  </div>
                </td>
                <td className="mono text-right">{formatMoney(r.amount)}</td>
                <td className={`mono text-right ${r.diff < 0 ? 'text-danger' : 'text-ok'}`}>
                  {r.diff >= 0 ? '+' : ''}
                  {formatMoney(r.diff)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

export function DashboardPage() {
  const [weekMode, setWeekMode] = useState<'week' | 'last_week'>('week');
  const q = useQuery({
    queryKey: ['dashboard'],
    queryFn: () => api<DashboardResponse>('GET', '/dashboard'),
    refetchInterval: 60_000,
  });
  if (q.isLoading) return <Loading label="Loading dashboard…" />;
  if (q.error || !q.data) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  const d = q.data;
  const f = d.fleet;
  const wk = weekMode === 'week' ? d.week : d.last_week;
  const wkName = weekMode === 'week' ? 'this week' : 'last week';

  return (
    <>
      <TopBar title="Dashboard">
        <span className="text-muted">{formatDayUS(d.day)}</span>
      </TopBar>
      <div className="m-3 flex min-h-0 flex-1 flex-col gap-3 overflow-auto" data-testid="dashboard">
        <section
          aria-label="Fleet now"
          className="grid grid-cols-3 gap-3 md:grid-cols-5 xl:grid-cols-9"
        >
          <Tile label="Trucks" value={f.trucks} sub="on the board" to="/board" />
          <Tile label="Drivers" value={f.drivers} sub="assigned to trucks" to="/fleet" />
          <Tile label="Moving" value={f.moving} sub="ready + rolling" to="/board?f=active" />
          <Tile label="Ready" value={f.ready} to="/board?f=ready" />
          <Tile label="Shop" value={f.shop} to="/board?f=shop" />
          <Tile label="Home" value={f.home} to="/board?f=home" />
          <Tile label="Truck issue" value={f.truck_issue} sub="repair" />
          <Tile label="Rest" value={f.rest} />
          <Tile label="Upcoming" value={f.upcoming} sub="not started" />
        </section>

        <section aria-label="Gross" className="grid grid-cols-1 gap-3 md:grid-cols-3">
          <Tile
            label="Gross this week"
            value={formatMoney(d.week.total_amount)}
            sub={`${range(d.week)} · to date`}
            to="/gross"
          />
          <Tile
            label="Gross last week"
            value={formatMoney(d.last_week.total_amount)}
            sub={range(d.last_week)}
          />
          <Tile
            label={`Gross ${d.month.label}`}
            value={formatMoney(d.month.total_amount)}
            sub={`${range(d.month)} · to date`}
            to="/gross/history"
          />
        </section>

        <section aria-label="Plan" className="grid grid-cols-1 gap-3 md:grid-cols-3">
          <PlanBar s={d.week} title="Plan this week (to date)" />
          <PlanBar s={d.last_week} title="Plan last week" />
          <PlanBar s={d.month} title={`Plan ${d.month.label} (to date)`} />
        </section>

        <div className="flex items-center gap-2">
          <div role="tablist" className="flex gap-1">
            {(
              [
                ['week', 'This week'],
                ['last_week', 'Last week'],
              ] as const
            ).map(([k, l]) => (
              <button
                key={k}
                role="tab"
                className="tab"
                aria-selected={weekMode === k}
                data-active={weekMode === k}
                onClick={() => setWeekMode(k)}
              >
                {l}
              </button>
            ))}
          </div>
          <span className="text-[11px] text-muted">for the weekly lists</span>
        </div>
        <section aria-label="Drivers" className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          <DriverList title={`Top 5 gross, ${wkName}`} rows={wk.top} mode="top" />
          <DriverList title={`Top 5 gross, ${d.month.label}`} rows={d.month.top} mode="top" />
          <DriverList title={`Below plan, ${wkName}`} rows={wk.bottom} mode="bottom" />
          <DriverList title={`Below plan, ${d.month.label}`} rows={d.month.bottom} mode="bottom" />
        </section>

        <section aria-label="By dispatcher" className="panel">
          <div className="border-b border-line px-3 py-2 font-medium">Gross by dispatcher</div>
          <table className="data-table">
            <thead>
              <tr>
                <th>Dispatcher</th>
                <th className="text-right">This week</th>
                <th className="text-right">{d.month.label}</th>
              </tr>
            </thead>
            <tbody>
              {d.by_dispatcher.map((r) => (
                <tr key={r.dispatcher_id ?? 'none'}>
                  <td>{r.dispatcher}</td>
                  <td className="mono text-right">{formatMoney(r.week)}</td>
                  <td className="mono text-right">{formatMoney(r.month)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
        <p className="text-[11px] text-muted">
          Plan: {formatMoney(d.plan_reach)} per truck per week, prorated by days for the week and
          month so far. Met = up to 10% over the plan; above = more than that. Trucks with no gross
          count as below plan.
        </p>
      </div>
    </>
  );
}
