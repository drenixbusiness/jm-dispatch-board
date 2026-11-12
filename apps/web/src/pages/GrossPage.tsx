/**
 * Weekly Gross (Mon-Sun, Central). Per truck 3 rows: amount, miles or day status, load ref.
 * Everyone sees every group. A dispatcher changes only the drivers of their own group, and only
 * in the current week (past weeks are closed and archived). Admin and CEO change any week.
 * Update and afterhours only look. Last write wins; every change is an Events row.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Lock } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  addDays,
  businessDay,
  checkGrossEdit,
  DAY_STATUSES,
  formatDayUS,
  formatMoney,
  isAdmin,
  mondayOf,
  type GrossDaily,
  type GrossWeekResponse,
} from '@jm/shared';
import { TopBar } from '../components/Shell';
import { ErrorState, Loading } from '../components/States';
import { api, errorText } from '../lib/api';
import { useMe } from '../lib/auth';
import { useLive } from '../lib/live';
import { useToast } from '../lib/toast';

const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function GrossInput({
  value,
  mono,
  placeholder,
  onCommit,
  label,
}: {
  value: string;
  mono?: boolean;
  placeholder?: string;
  label: string;
  onCommit: (v: string) => void;
}) {
  const [v, setV] = useState<string | null>(null);
  const shown = v ?? value;
  return (
    <input
      aria-label={label}
      className={`input input-sm ${mono ? 'mono text-right' : ''}`}
      value={shown}
      placeholder={placeholder}
      onChange={(e) => setV(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        if (e.key === 'Escape') {
          setV(null);
          (e.target as HTMLInputElement).blur();
        }
      }}
      onBlur={() => {
        if (v !== null && v !== value) onCommit(v);
        setV(null);
      }}
    />
  );
}

/** Read-only view of one day (amount, miles/status, load). */
function DayView({ e }: { e: GrossDaily | undefined }) {
  if (!e) return <span className="text-muted">·</span>;
  return (
    <div className="flex flex-col gap-0.5 text-[12px]">
      <span className="mono text-right">{e.amount === null ? '' : formatMoney(e.amount)}</span>
      <span className="mono text-right text-text-2">
        {e.miles !== null ? `${e.miles} mi` : ''}
        {e.day_status ? ` ${e.day_status}` : ''}
      </span>
      {e.load_ref && <span className="mono truncate text-muted">{e.load_ref}</span>}
    </div>
  );
}

export function GrossPage() {
  const me = useMe();
  const user = me.user;
  const [params, setParams] = useSearchParams();
  const today = businessDay();
  const thisMonday = mondayOf(today);
  const week = mondayOf(params.get('week') ?? today);
  const scope = params.get('scope') ?? (user.role === 'dispatch' ? 'mine' : 'all');
  const qc = useQueryClient();
  const toast = useToast();
  const live = useLive();
  const q = useQuery({
    queryKey: ['gross', week],
    queryFn: () => api<GrossWeekResponse>('GET', `/gross?week=${week}`),
  });
  const setParam = (k: string, v: string | null) => {
    const p = new URLSearchParams(params);
    if (v === null) p.delete(k);
    else p.set(k, v);
    setParams(p, { replace: true });
  };
  const offline = live.mode === 'SHEET' || !live.online;
  const closed = week < thisMonday;

  const save = async (day: string, truck: string, body: Record<string, unknown>) => {
    try {
      const row = await api<GrossDaily>('PUT', `/gross/${day}/${truck}`, {
        request_id: crypto.randomUUID(),
        ...body,
      });
      qc.setQueryData<GrossWeekResponse>(['gross', week], (w) =>
        w
          ? {
              ...w,
              entries: [
                ...w.entries.filter((e) => !(e.work_day === day && e.truck_id === truck)),
                row,
              ],
            }
          : w,
      );
      void qc.invalidateQueries({ queryKey: ['gross', week] });
    } catch (e) {
      toast({ title: 'Not saved', description: errorText(e), tone: 'error' });
    }
  };

  const groups = useMemo(() => {
    const w = q.data;
    if (!w) return [];
    return w.groups.filter((g) => {
      if (scope === 'all') return true;
      if (scope === 'mine') return g.dispatcher_id === user.dispatcher_id;
      return g.dispatcher_id === scope;
    });
  }, [q.data, scope, user.dispatcher_id]);

  if (q.isLoading) return <Loading />;
  if (q.error || !q.data) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  const w = q.data;
  const entry = (d: string, t: string) =>
    w.entries.find((e) => e.work_day === d && e.truck_id === t);
  const canEdit = (dispatcherId: string | null) =>
    !offline && checkGrossEdit(user, dispatcherId, week, thisMonday) === null;
  const s = w.stats;
  const stat = (label: string, v: string | number | null) => (
    <div className="flex justify-between gap-3 border-b border-line py-1.5">
      <span className="text-muted">{label}</span>
      <span className="mono">{v === null || v === '' ? '' : v}</span>
    </div>
  );
  const note = user.read_only
    ? 'Your account is view-only.'
    : user.role === 'update' || user.role === 'afterhours'
      ? 'View only. Dispatchers enter Gross for their own drivers.'
      : closed && !isAdmin(user.role)
        ? 'This week is closed and saved to the archive. Ask an admin to change it.'
        : closed
          ? 'Past week: changes are written to its archive tab too.'
          : user.role === 'dispatch'
            ? 'You can change the drivers of your own group. Other groups are view only.'
            : null;

  return (
    <>
      <TopBar title="Gross">
        <button
          className="btn btn-sm"
          onClick={() => setParam('week', addDays(week, -7))}
          aria-label="Previous week"
        >
          <ChevronLeft size={14} />
        </button>
        <span className="mono">
          {formatDayUS(w.days[0] as string)} – {formatDayUS(w.days[6] as string)}
        </span>
        <button
          className="btn btn-sm"
          onClick={() => setParam('week', addDays(week, 7))}
          aria-label="Next week"
        >
          <ChevronRight size={14} />
        </button>
        <button className="btn btn-sm" onClick={() => setParam('week', null)}>
          This week
        </button>
        {closed && (
          <span className="inline-flex items-center gap-1 rounded-md bg-surface-2 px-2 py-0.5 text-[11px] text-text-2">
            <Lock size={11} /> Closed
          </span>
        )}
        <select
          aria-label="Show group"
          className="input input-sm ml-2 w-auto"
          value={scope}
          onChange={(e) => setParam('scope', e.target.value)}
        >
          {user.role === 'dispatch' && <option value="mine">My drivers</option>}
          <option value="all">All groups</option>
          {w.groups
            .filter((g) => g.dispatcher_id)
            .map((g) => (
              <option key={g.dispatcher_id} value={g.dispatcher_id as string}>
                {g.label}
              </option>
            ))}
        </select>
      </TopBar>
      {note && (
        <div className="mx-3 mt-3 text-[12px] text-text-2" role="note">
          {note}
        </div>
      )}
      <div className="m-3 flex min-h-0 flex-1 gap-3">
        <div className="panel min-h-0 flex-1 overflow-auto">
          <table className="data-table" data-testid="gross-table">
            <thead>
              <tr>
                <th className="w-[170px]">Driver Name</th>
                <th className="w-[60px]">Truck #</th>
                {w.days.map((d, i) => (
                  <th key={d} className="min-w-[110px]">
                    {DAY_NAMES[i]} {d.slice(5).replace('-', '/')}
                  </th>
                ))}
                <th className="text-right">Total</th>
                <th className="text-right">Plan Reach</th>
              </tr>
            </thead>
            <tbody>
              {groups.map((g) => {
                const trucks = w.trucks.filter((t) => t.dispatcher_id === g.dispatcher_id);
                if (trucks.length === 0) return null;
                const editable = canEdit(g.dispatcher_id);
                return [
                  <tr key={`g-${g.label}`}>
                    <td colSpan={11} className="bg-surface-2 font-medium text-text-2">
                      <span className="inline-flex items-center gap-1.5">
                        {!editable && <Lock size={11} aria-label="read-only" />}
                        {g.label}
                      </span>
                    </td>
                  </tr>,
                  ...trucks.map((t) => (
                    <tr
                      key={t.truck_id}
                      data-truck={t.truck_id}
                      aria-readonly={!editable || undefined}
                    >
                      <td className="align-top whitespace-nowrap">{t.driver}</td>
                      <td className="mono align-top">{t.unit}</td>
                      {w.days.map((d) => {
                        const e = entry(d, t.truck_id);
                        if (!editable)
                          return (
                            <td key={d} className="align-top">
                              <DayView e={e} />
                            </td>
                          );
                        return (
                          <td key={d} className="align-top">
                            <div className="flex flex-col gap-1">
                              <GrossInput
                                label={`Amount ${t.truck_id} ${d}`}
                                mono
                                placeholder="$"
                                value={
                                  e?.amount === null || e?.amount === undefined
                                    ? ''
                                    : String(e.amount)
                                }
                                onCommit={(v) => void save(d, t.truck_id, { amount: v })}
                              />
                              <div className="flex gap-1">
                                <GrossInput
                                  label={`Miles ${t.truck_id} ${d}`}
                                  mono
                                  placeholder="mi"
                                  value={
                                    e?.miles === null || e?.miles === undefined
                                      ? ''
                                      : String(e.miles)
                                  }
                                  onCommit={(v) => void save(d, t.truck_id, { miles: v })}
                                />
                                <select
                                  aria-label={`Day status ${t.truck_id} ${d}`}
                                  className="input input-sm w-[34px] px-0"
                                  value={e?.day_status ?? ''}
                                  title={e?.day_status ?? 'Day status'}
                                  onChange={(ev) =>
                                    void save(d, t.truck_id, {
                                      day_status: ev.target.value || null,
                                    })
                                  }
                                >
                                  <option value="">—</option>
                                  {DAY_STATUSES.map((x) => (
                                    <option key={x} value={x}>
                                      {x}
                                    </option>
                                  ))}
                                </select>
                              </div>
                              {e?.day_status && (
                                <span className="text-[10px] text-muted">{e.day_status}</span>
                              )}
                              <GrossInput
                                label={`Load ${t.truck_id} ${d}`}
                                placeholder="load #"
                                value={e?.load_ref ?? ''}
                                onCommit={(v) => void save(d, t.truck_id, { load_ref: v })}
                              />
                            </div>
                          </td>
                        );
                      })}
                      <td className="mono text-right align-top">
                        {t.total ? formatMoney(t.total) : ''}
                      </td>
                      <td
                        className={`mono text-right align-top ${t.plan_reach !== null && t.plan_reach < 0 ? 'text-danger' : 'text-ok'}`}
                      >
                        {t.plan_reach === null ? '' : formatMoney(t.plan_reach)}
                      </td>
                    </tr>
                  )),
                ];
              })}
            </tbody>
          </table>
        </div>
        <aside className="panel h-fit w-[250px] shrink-0 p-4" aria-label="Week statistics">
          <div className="mb-2 font-serif text-[16px]">Whole fleet, this week</div>
          {stat('Avg active trks', s.avg_active)}
          {stat('Total miles', s.total_miles || null)}
          {stat(
            'Gross per active trks',
            s.gross_per_active === null ? null : formatMoney(s.gross_per_active),
          )}
          {stat('RPM', s.rpm === null ? null : `$${s.rpm.toFixed(2)}`)}
          {stat('No loads', s.no_load)}
          {stat('Home', s.home)}
          {stat('Shop', s.shop)}
          {stat('Stuck', s.stuck)}
          {stat('Load issue', s.load_issue)}
          {stat('Enroute', s.enroute)}
          {stat('Vacation', s.vacation)}
          {stat('Rest', s.rest)}
          <div className="mt-3 text-[11px] text-muted">
            Plan reach = week total − {formatMoney(w.plan_reach)}. A new week starts every Monday
            00:00 Central; the finished week is saved to the archive.
          </div>
        </aside>
      </div>
    </>
  );
}
