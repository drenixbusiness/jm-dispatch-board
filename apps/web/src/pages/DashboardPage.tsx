/**
 * CEO dashboard (admin and CEO; the CEO's first page): the fleet right now, gross for the week
 * and the month, how many trucks are below / on / above plan, top and bottom drivers, and gross
 * by dispatcher group. Plan rules are in DECISIONS.md (weekly plan prorated by days).
 */
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, ArrowDownRight, ArrowUpRight, CheckCircle2 } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  formatDayUS,
  formatMoney,
  loadWarningDays,
  type DashboardResponse,
  type DriverGross,
  type PlanSummary,
} from '@jm/shared';
import { titleCase, TopBar } from '../components/Shell';
import { ErrorState, Loading } from '../components/States';
import { api } from '../lib/api';
import { useLive } from '../lib/live';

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
      <span className="truncate text-[12px] font-medium text-muted">{label}</span>
      <span className="truncate text-[26px] font-semibold leading-none tracking-[-0.03em] tabular-nums">
        {value}
      </span>
      {sub && <span className="truncate text-[11.5px] text-muted">{sub}</span>}
    </>
  );
  const cls =
    'flex min-w-0 flex-col gap-2 rounded-[18px] border border-[var(--card-border)] bg-card p-3.5 shadow-[var(--shadow)]';
  return to ? (
    <Link
      to={to}
      className={`${cls} focus-ring transition-transform duration-200 hover:-translate-y-0.5 hover:bg-row-hover`}
      data-tile={label}
    >
      {body}
    </Link>
  ) : (
    <div className={cls} data-tile={label}>
      {body}
    </div>
  );
}

const range = (s: { from: string; to: string }) => `${formatDayUS(s.from)} – ${formatDayUS(s.to)}`;
/** $1,200 instead of $1,200.00 (cents only when there are some). */
const money = (n: number) => formatMoney(n).replace(/\.00$/, '');

/** Below / met / above as one segmented bar, with counts in text (never color alone). */
function PlanBar({ s, title }: { s: PlanSummary; title: string }) {
  const total = s.below + s.met + s.above;
  const seg = (n: number, cls: string, label: string) =>
    n > 0 ? (
      <div
        className={`${cls} h-full`}
        style={{ width: `${(n / Math.max(1, total)) * 100}%` }}
        title={`${label}: ${n} of ${total}`}
      />
    ) : null;
  return (
    <div className="panel flex min-w-0 flex-col gap-2.5 !rounded-[18px] p-4" data-plan={title}>
      <div className="flex flex-col gap-0.5">
        <span className="font-semibold">{title}</span>
        <span className="text-[11.5px] text-muted tabular-nums">{range(s)}</span>
      </div>
      <div className="text-[12px] text-muted">
        Plan per truck <span className="tabular-nums text-text-2">{money(s.plan)}</span> · total
        gross <span className="font-semibold tabular-nums text-text">{money(s.total_amount)}</span>
      </div>
      <div
        className="flex h-2.5 gap-[2px] overflow-hidden rounded-full bg-[var(--seg)]"
        role="img"
        aria-label={`Below plan ${s.below}, met ${s.met}, above ${s.above}`}
      >
        {seg(s.below, 'bg-danger', 'Below plan')}
        {seg(s.met, 'bg-ok', 'Met plan')}
        {seg(s.above, 'bg-accent', 'Above plan')}
      </div>
      <div className="flex flex-wrap justify-between gap-x-2 gap-y-1 text-[12px]">
        <span className="flex items-center gap-1">
          <ArrowDownRight size={13} className="flex-none text-danger" aria-hidden />
          Below <b className="tabular-nums">{s.below}</b>
        </span>
        <span className="flex items-center gap-1">
          <CheckCircle2 size={13} className="flex-none text-ok" aria-hidden />
          Met <b className="tabular-nums">{s.met}</b>
        </span>
        <span className="flex items-center gap-1">
          <ArrowUpRight size={13} className="flex-none text-accent" aria-hidden />
          Above <b className="tabular-nums">{s.above}</b>
        </span>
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
    <div className="panel flex flex-col !rounded-[18px]" data-list={title}>
      <div className="border-b border-line px-4 py-3 font-semibold">{title}</div>
      {rows.length === 0 ? (
        <div className="px-4 py-5 text-[12.5px] text-muted">
          {mode === 'bottom' ? 'Every truck is on plan.' : 'No gross entered yet.'}
        </div>
      ) : (
        <ol className="flex flex-col py-1">
          {rows.map((r, i) => (
            <li
              key={r.truck_id}
              className="grid grid-cols-[22px_minmax(0,1fr)_auto_auto] items-center gap-x-3 border-b border-line px-4 py-2 last:border-b-0"
            >
              <span className="text-[12px] text-faint tabular-nums">{i + 1}</span>
              <span className="flex min-w-0 flex-col">
                <span className="truncate font-medium">{titleCase(r.driver) || r.truck_id}</span>
                <span className="truncate text-[11.5px] text-muted">
                  Unit <span className="mono">{r.unit}</span> · {titleCase(r.dispatcher)}
                </span>
              </span>
              <span className="text-right font-medium tabular-nums">{money(r.amount)}</span>
              <span
                className={`min-w-[72px] text-right text-[12px] tabular-nums ${r.diff < 0 ? 'text-danger' : 'text-ok'}`}
              >
                {r.diff >= 0 ? '+' : ''}
                {money(r.diff)}
              </span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

export function DashboardPage() {
  const live = useLive();
  const [weekMode, setWeekMode] = useState<'week' | 'last_week'>('week');
  const q = useQuery({
    queryKey: ['dashboard'],
    queryFn: () => api<DashboardResponse>('GET', '/dashboard'),
    refetchInterval: 60_000,
  });
  if (q.isLoading) return <Loading label="Loading dashboard…" />;
  if (q.error || !q.data)
    return (
      <>
        <TopBar title="Dashboard" />
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      </>
    );
  const d = q.data;
  const lateLoads =
    live.board?.trucks.filter((row) => row.load && loadWarningDays(row) !== null).length ?? 0;
  // Ranked by gross per active truck, so a group is not ahead only for having more trucks.
  const leaders = d.by_dispatcher
    .filter((r) => r.dispatcher_id && r.week > 0 && r.week_per_active_truck !== null)
    .sort(
      (a, b) =>
        (b.week_per_active_truck ?? 0) - (a.week_per_active_truck ?? 0) ||
        b.week - a.week ||
        a.dispatcher.localeCompare(b.dispatcher),
    )
    .slice(0, 3);
  const f = d.fleet;
  const wk = weekMode === 'week' ? d.week : d.last_week;
  const wkName = weekMode === 'week' ? 'this week' : 'last week';
  const heading = 'mb-[-4px] px-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-faint';

  return (
    <>
      <TopBar title="Dashboard" subtitle={`${formatDayUS(d.day)} · refreshes every minute`} />
      <div
        className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-3 pb-4 pt-2 sm:px-6 sm:pb-6"
        data-testid="dashboard"
      >
        {lateLoads > 0 && (
          <Link
            to="/board"
            className="focus-ring flex items-center gap-2 rounded-[14px] bg-danger-soft px-3 py-2.5 font-medium text-danger"
          >
            <AlertTriangle size={16} aria-hidden /> {lateLoads}{' '}
            {lateLoads === 1 ? 'Board load' : 'Board loads'} over 7 days
          </Link>
        )}
        <h2 className={heading}>Fleet now</h2>
        <section
          aria-label="Fleet now"
          className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 sm:gap-3 md:grid-cols-5 xl:grid-cols-9"
        >
          <Tile label="Trucks" value={f.trucks} sub="on the board" to="/board" />
          <Tile label="Drivers" value={f.drivers} sub="on trucks" to="/fleet" />
          <Tile label="Moving" value={f.moving} sub="ready + rolling" to="/board?f=active" />
          <Tile label="Ready" value={f.ready} sub="waiting" to="/board?f=ready" />
          <Tile label="Shop" value={f.shop} sub="in the shop" to="/board?f=shop" />
          <Tile label="Home" value={f.home} sub="home time" to="/board?f=home" />
          <Tile label="Truck issue" value={f.truck_issue} sub="repair" />
          <Tile label="Rest" value={f.rest} sub="off duty" />
          <Tile label="Upcoming" value={f.upcoming} sub="not started" />
        </section>

        <h2 className={heading}>Gross</h2>
        <section
          aria-label="Gross"
          className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 sm:gap-3 xl:grid-cols-4"
        >
          <Tile
            label="Gross this week"
            value={money(d.week.total_amount)}
            sub={`${range(d.week)} · to date`}
            to="/gross"
          />
          <Tile
            label="Gross last week"
            value={money(d.last_week.total_amount)}
            sub={range(d.last_week)}
          />
          <Tile
            label={`Gross ${d.month.label}`}
            value={money(d.month.total_amount)}
            sub={`${range(d.month)} · to date`}
            to="/gross/history"
          />
          <PlanBar s={d.week} title="Plan this week (to date)" />
        </section>

        <section aria-label="Plan" className="grid grid-cols-1 gap-2.5 sm:gap-3 md:grid-cols-3">
          <PlanBar s={d.last_week} title="Plan last week" />
          <PlanBar s={d.month} title={`Plan ${d.month.label} (to date)`} />

          <section
            className="panel min-w-0 !rounded-[18px] p-4"
            aria-labelledby="dispatcher-leaders"
          >
            <h2 id="dispatcher-leaders" className="font-semibold">
              Top 3 dispatchers
            </h2>
            <p className="mt-0.5 text-[12px] text-muted">Gross per active truck this week</p>
            {leaders.length > 0 ? (
              <ol className="mt-2 grid gap-1" data-testid="dispatcher-leaders">
                {leaders.map((r, rank) => (
                  <li
                    key={r.dispatcher_id}
                    className="flex min-w-0 items-center gap-2 rounded-[10px] bg-[var(--chip)] px-2.5 py-1 text-[13px]"
                  >
                    <span className="mono text-[12px] text-muted">{rank + 1}</span>
                    <span className="flex min-w-0 flex-1 flex-col leading-tight">
                      <span className="flex min-w-0 items-baseline gap-2">
                        <span
                          className="min-w-0 flex-1 truncate font-medium"
                          title={titleCase(r.dispatcher)}
                        >
                          {titleCase(r.dispatcher)}
                        </span>
                        <span className="mono whitespace-nowrap" data-value="per-active-truck">
                          {money(r.week_per_active_truck ?? 0)}
                        </span>
                      </span>
                      <span
                        className="truncate text-[11px] text-muted"
                        title="This week's gross · trucks running on an average day"
                      >
                        {money(r.week)} · {r.week_active_trucks} active trucks
                      </span>
                    </span>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="mt-2 text-[13px] text-muted">No Gross entered this week.</p>
            )}
          </section>
        </section>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className={`${heading} !mb-0`}>Drivers</h2>
          <div role="tablist" aria-label="Week for the weekly lists" className="seg">
            {(
              [
                ['week', 'This week'],
                ['last_week', 'Last week'],
              ] as const
            ).map(([k, l]) => (
              <button
                key={k}
                role="tab"
                aria-selected={weekMode === k}
                onClick={() => setWeekMode(k)}
              >
                {l}
              </button>
            ))}
          </div>
        </div>
        <section aria-label="Drivers" className="grid grid-cols-1 gap-2.5 sm:gap-3 lg:grid-cols-2">
          <DriverList title={`Top 5 gross, ${wkName}`} rows={wk.top} mode="top" />
          <DriverList title={`Top 5 gross, ${d.month.label}`} rows={d.month.top} mode="top" />
          <DriverList title={`Below plan, ${wkName}`} rows={wk.bottom} mode="bottom" />
          <DriverList title={`Below plan, ${d.month.label}`} rows={d.month.bottom} mode="bottom" />
        </section>

        <section aria-label="By dispatcher" className="panel overflow-hidden !rounded-[18px]">
          <div className="border-b border-line px-4 py-3 font-semibold">Gross by dispatcher</div>
          <div className="overflow-x-auto">
            <table className="data-table">
              <thead>
                <tr>
                  <th className="!pl-4">Dispatcher</th>
                  <th className="text-right">This week</th>
                  <th className="!pr-4 text-right">{d.month.label}</th>
                </tr>
              </thead>
              <tbody>
                {d.by_dispatcher.map((r) => (
                  <tr key={r.dispatcher_id ?? 'none'}>
                    <td className="!pl-4 font-medium">{titleCase(r.dispatcher)}</td>
                    <td className="text-right tabular-nums">{money(r.week)}</td>
                    <td className="!pr-4 text-right tabular-nums">{money(r.month)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
        <p className="px-1 text-[11.5px] leading-[1.5] text-muted">
          Plan: {money(d.plan_reach)} per truck per week, prorated by days for the week and month so
          far. Met = up to 10% over the plan; above = more than that. Trucks with no gross count as
          below plan.
        </p>
      </div>
    </>
  );
}
