/**
 * Weekly Gross (Mon-Sun, Central). Per truck 3 rows: amount, miles or day status, load ref.
 * Every role can edit. Last write wins; every change is recorded in Events by the server.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  addDays,
  businessDay,
  DAY_STATUSES,
  formatDayUS,
  formatMoney,
  mondayOf,
  type GrossDaily,
  type GrossWeekResponse,
} from '@jm/shared';
import { TopBar } from '../components/Shell';
import { ErrorState, Loading } from '../components/States';
import { api, errorText } from '../lib/api';
import { useLive } from '../lib/live';
import { useToast } from '../lib/toast';

const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function GrossInput({
  value,
  disabled,
  mono,
  placeholder,
  onCommit,
  label,
}: {
  value: string;
  disabled: boolean;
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
      disabled={disabled}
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

export function GrossPage() {
  const [params, setParams] = useSearchParams();
  const week = mondayOf(params.get('week') ?? businessDay());
  const qc = useQueryClient();
  const toast = useToast();
  const live = useLive();
  const q = useQuery({
    queryKey: ['gross', week],
    queryFn: () => api<GrossWeekResponse>('GET', `/gross?week=${week}`),
  });
  const go = (d: string) => setParams({ week: d }, { replace: true });
  const disabled = live.mode === 'SHEET' || !live.online;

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

  if (q.isLoading) return <Loading />;
  if (q.error || !q.data) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  const w = q.data;
  const entry = (d: string, t: string) =>
    w.entries.find((e) => e.work_day === d && e.truck_id === t);
  const s = w.stats;
  const stat = (label: string, v: string | number | null) => (
    <div className="flex justify-between gap-3 border-b border-line py-1.5">
      <span className="text-muted">{label}</span>
      <span className="mono">{v === null || v === '' ? '' : v}</span>
    </div>
  );

  return (
    <>
      <TopBar title="Gross">
        <button
          className="btn btn-sm"
          onClick={() => go(addDays(week, -7))}
          aria-label="Previous week"
        >
          <ChevronLeft size={14} />
        </button>
        <span className="mono">
          {formatDayUS(w.days[0] as string)} – {formatDayUS(w.days[6] as string)}
        </span>
        <button className="btn btn-sm" onClick={() => go(addDays(week, 7))} aria-label="Next week">
          <ChevronRight size={14} />
        </button>
        <button className="btn btn-sm" onClick={() => go(mondayOf(businessDay()))}>
          This week
        </button>
      </TopBar>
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
              {w.groups.map((g) => {
                const trucks = w.trucks.filter((t) => t.dispatcher_id === g.dispatcher_id);
                if (trucks.length === 0) return null;
                return [
                  <tr key={`g-${g.label}`}>
                    <td colSpan={11} className="bg-surface-2 font-medium text-text-2">
                      {g.label}
                    </td>
                  </tr>,
                  ...trucks.map((t) => (
                    <tr key={t.truck_id} data-truck={t.truck_id}>
                      <td className="align-top whitespace-nowrap">{t.driver}</td>
                      <td className="mono align-top">{t.unit}</td>
                      {w.days.map((d) => {
                        const e = entry(d, t.truck_id);
                        return (
                          <td key={d} className="align-top">
                            <div className="flex flex-col gap-1">
                              <GrossInput
                                label={`Amount ${t.truck_id} ${d}`}
                                mono
                                placeholder="$"
                                disabled={disabled}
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
                                  disabled={disabled}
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
                                  disabled={disabled}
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
                                disabled={disabled}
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
          <div className="mb-2 font-serif text-[16px]">This week</div>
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
            Plan reach = week total − {formatMoney(w.plan_reach)}
          </div>
        </aside>
      </div>
    </>
  );
}
