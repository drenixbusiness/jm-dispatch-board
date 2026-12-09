/**
 * Weekly Gross (Mon-Sun, Central). Per truck and day: amount, day status, and load details.
 * A dispatcher sees and changes only the drivers of their own group, and edits only
 * in the current week (past weeks are closed and archived). Admin and CEO change any week.
 * Last write wins; every change is an Events row.
 *
 * Desktop: one grid for the week (sticky header row and driver column). Phones: one day at a
 * time, a card per truck with large fields.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, ChevronLeft, ChevronRight, Lock } from 'lucide-react';
import { useMemo, useState, type CSSProperties } from 'react';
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
  planReach,
  type GrossDaily,
  type GrossStats,
  type GrossWeekResponse,
} from '@jm/shared';
import { GroupTitle, useViewWidth } from '../components/GroupTitle';
import { DatatruckLink, LoadSummary } from '../components/LoadDetails';
import { LoadDetailsDialog } from '../components/LoadDetailsDialog';
import { Select, type SelectOption } from '../components/Select';
import { titleCase, TopBar } from '../components/Shell';
import { ErrorState, Loading } from '../components/States';
import { api } from '../lib/api';
import { useErrorText, useMe } from '../lib/auth';
import { useLive } from '../lib/live';
import { PHONE, useMedia } from '../lib/media';
import { useToast } from '../lib/toast';

const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const DAY_LABEL: Record<string, string> = {
  ENROUTE: 'Enroute',
  HOME: 'Home',
  SHOP: 'Shop',
  REST: 'Rest',
  VACATION: 'Vacation',
  STUCK: 'Stuck',
  NO_LOAD: 'No load',
  LOAD_ISSUE: 'Load issue',
};
/** Short labels that fit the 46 px day status control. */
const DAY_SHORT: Record<string, string> = {
  ENROUTE: 'ENR',
  HOME: 'HOME',
  SHOP: 'SHOP',
  REST: 'REST',
  VACATION: 'VAC',
  STUCK: 'STUCK',
  NO_LOAD: 'NO LD',
  LOAD_ISSUE: 'ISSUE',
};
/** Driver column width; the sticky truck column starts right after it. */
const DRIVER_W = 156;

const money = (n: number | null | undefined) =>
  n === null || n === undefined ? '' : formatMoney(n).replace(/\.00$/, '');

function GrossInput({
  value,
  num,
  placeholder,
  onCommit,
  label,
  inputMode,
  big,
}: {
  value: string;
  num?: boolean;
  placeholder?: string;
  label: string;
  inputMode?: 'decimal' | 'numeric' | 'text';
  big?: boolean;
  onCommit: (v: string) => void;
}) {
  const [v, setV] = useState<string | null>(null);
  const shown = v ?? value;
  return (
    <input
      aria-label={label}
      className={`gross-input ${num ? 'num' : ''} ${big ? '!h-11 !rounded-[12px] !px-3' : ''}`}
      value={shown}
      placeholder={placeholder}
      inputMode={inputMode}
      enterKeyHint="done"
      autoComplete="off"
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

const DAY_OPTIONS: SelectOption[] = [
  { value: '', label: 'No day status' },
  ...DAY_STATUSES.map((x) => ({ value: x, label: DAY_LABEL[x] ?? x })),
];

/** Day status: a full-width Glass button that opens the Glass list. */
function DayStatusSelect({
  value,
  label,
  big,
  onChange,
}: {
  value: string | null;
  label: string;
  big?: boolean;
  onChange: (v: string | null) => void;
}) {
  return (
    <Select
      label={label}
      value={value ?? ''}
      options={DAY_OPTIONS}
      onChange={(v) => onChange(v || null)}
      listMinWidth={170}
      triggerClassName={`day-status focus-ring ${value ? 'is-set' : ''} ${big ? '!h-11 !rounded-[12px] !px-3 !text-[12px]' : ''}`}
      renderValue={() => (
        <span className="flex w-full min-w-0 items-center justify-between gap-1">
          <span className="truncate" title={value ? DAY_LABEL[value] : 'Day status'}>
            {value ? (big ? DAY_LABEL[value] : DAY_SHORT[value]) : big ? 'Day status' : '—'}
          </span>
          <ChevronDown size={big ? 14 : 10} aria-hidden className="flex-none opacity-60" />
        </span>
      )}
    />
  );
}

/** Read-only view of one day (amount, miles and status, load). */
function DayView({ e }: { e: GrossDaily | undefined }) {
  if (!e)
    return (
      <span className="block pt-1 text-center text-faint" aria-label="No entry">
        ·
      </span>
    );
  return (
    <div className="flex flex-col gap-0.5 px-1 pt-1 text-[12px]">
      <span className="mono text-right font-medium">{money(e.amount)}</span>
      <span className="flex items-center justify-end gap-1 text-[11px] text-text-2">
        {e.miles !== null && <span className="mono">{e.miles} mi</span>}
        {e.day_status && (
          <span
            className="rounded-[5px] bg-accent-soft px-1 py-px text-[9.5px] font-semibold text-accent"
            title={DAY_LABEL[e.day_status]}
          >
            {DAY_SHORT[e.day_status]}
          </span>
        )}
      </span>
      {(e.load_ref || e.trailer_id || e.pickup_date || e.delivery_date) && (
        <span className="mono flex justify-end text-[11px] text-muted">
          <LoadSummary data={{ ...e, load: e.load_ref }} compact />
        </span>
      )}
    </div>
  );
}

/**
 * A day of a truck moved in the middle of the week that belongs to the other group: after the
 * move "moved to X" (not available here), before it "counted under X". The amount is shown only
 * to those who may see that group's Gross (the entry is not sent to others).
 */
function OtherGroupDay({
  label,
  after,
  e,
  big,
}: {
  label: string;
  after: boolean;
  e: GrossDaily | undefined;
  big?: boolean;
}) {
  return (
    <div
      className={`flex flex-col gap-0.5 rounded-[8px] bg-[var(--seg)] px-1.5 py-1 text-[11px] leading-tight text-muted ${big ? 'col-span-2 text-[12.5px]' : ''}`}
      data-other-group={label}
      title={
        after
          ? `The truck moved to ${label} this week. ${label} enters this day.`
          : `This day was with ${label} before the truck moved. ${label} entered it.`
      }
    >
      <span className="font-medium">{after ? 'N/A' : 'Counted'}</span>
      <span className="truncate">
        {after ? 'moved to ' : 'under '}
        {label}
      </span>
      {typeof e?.amount === 'number' && <span className="mono">{money(e.amount)}</span>}
    </div>
  );
}

function WeekStats({ s, plan, folded }: { s: GrossStats; plan: number; folded?: boolean }) {
  const big: [string, string | null][] = [
    ['Gross', s.total_gross ? money(s.total_gross) : null],
    ['Avg active trucks', s.avg_active === null ? null : String(s.avg_active)],
    ['Total miles', s.total_miles ? s.total_miles.toLocaleString('en-US') : null],
    ['Gross per active truck', s.gross_per_active === null ? null : money(s.gross_per_active)],
    ['RPM', s.rpm === null ? null : `$${s.rpm.toFixed(2)}`],
  ];
  const days: [string, number][] = [
    ['Enroute', s.enroute],
    ['No loads', s.no_load],
    ['Load issue', s.load_issue],
    ['Stuck', s.stuck],
    ['Home', s.home],
    ['Shop', s.shop],
    ['Rest', s.rest],
    ['Vacation', s.vacation],
  ];
  const body = (
    <>
      <div className="grid min-w-0 flex-[3_1_560px] grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-5">
        {big.map(([l, v]) => (
          <div key={l} className="flex min-w-0 flex-col gap-1">
            <span className="truncate text-[11.5px] text-muted">{l}</span>
            <span className="text-[18px] font-semibold leading-none tracking-[-0.02em] tabular-nums">
              {v ?? <span className="text-faint">—</span>}
            </span>
          </div>
        ))}
      </div>
      <div
        className="flex min-w-0 flex-[2_1_340px] flex-wrap items-center gap-1.5"
        aria-label="Truck-days by day status"
      >
        {days.map(([l, n]) => (
          <span
            key={l}
            className={`inline-flex h-6 items-center gap-1.5 rounded-[12px] px-2.5 text-[11.5px] ${
              n ? 'bg-accent-soft text-text' : 'bg-[var(--seg)] text-muted'
            }`}
          >
            {l} <b className="font-semibold tabular-nums">{n}</b>
          </span>
        ))}
        <span className="basis-full text-[11px] text-muted">
          Plan reach = week total − {money(plan)}.
        </span>
      </div>
    </>
  );
  // Phones: folded, with the week's gross on the summary line.
  if (folded)
    return (
      <details className="panel group flex-none !rounded-[18px]" aria-label="Week statistics">
        <summary className="flex h-12 cursor-pointer list-none items-center gap-2 px-4 [&::-webkit-details-marker]:hidden">
          <span className="font-semibold">Week stats</span>
          <span className="text-[12.5px] text-muted">
            Gross{' '}
            <b className="font-semibold text-text tabular-nums">
              {s.total_gross ? money(s.total_gross) : '—'}
            </b>
          </span>
          <ChevronDown
            size={16}
            className="ml-auto text-muted transition-transform group-open:rotate-180"
            aria-hidden
          />
        </summary>
        <div className="flex flex-wrap gap-x-6 gap-y-3 border-t border-line px-4 py-3">{body}</div>
      </details>
    );
  return (
    <section
      aria-label="Week statistics"
      className="panel flex flex-none flex-wrap items-center gap-x-6 gap-y-3 px-4 py-3"
    >
      {body}
    </section>
  );
}

export function GrossPage() {
  const formatError = useErrorText();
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
  const phone = useMedia(PHONE);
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
  // Phones show one day: today in the current week, Monday otherwise.
  const [pickedDay, setPickedDay] = useState<string | null>(null);
  const [editingLoad, setEditingLoad] = useState<{
    day: string;
    truck: string;
    unit: string;
  } | null>(null);
  // Driver and truck columns turn frosted only while the grid is scrolled sideways.
  const [scrolledX, setScrolledX] = useState(false);
  const viewRef = useViewWidth();
  const day =
    pickedDay && pickedDay >= week && pickedDay <= addDays(week, 6)
      ? pickedDay
      : week === thisMonday
        ? today
        : week;

  const save = async (d: string, truck: string, body: Record<string, unknown>) => {
    const row = await api<GrossDaily>('PUT', `/gross/${d}/${truck}`, {
      request_id: crypto.randomUUID(),
      ...body,
    });
    qc.setQueryData<GrossWeekResponse>(['gross', week], (w) =>
      w
        ? {
            ...w,
            entries: [...w.entries.filter((e) => !(e.work_day === d && e.truck_id === truck)), row],
          }
        : w,
    );
    void qc.invalidateQueries({ queryKey: ['gross', week] });
  };
  const saveCell = (d: string, truck: string, body: Record<string, unknown>) => {
    void save(d, truck, body).catch((e) =>
      toast({ title: 'Not saved', description: formatError(e), tone: 'error' }),
    );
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
  const byKey = useMemo(() => {
    const m = new Map<string, GrossDaily>();
    for (const e of q.data?.entries ?? []) m.set(`${e.work_day}|${e.truck_id}`, e);
    return m;
  }, [q.data]);

  if (q.isLoading) return <Loading />;
  if (q.error || !q.data) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  const w = q.data;
  const entry = (d: string, t: string) => byKey.get(`${d}|${t}`);
  const selectedEntry = editingLoad ? entry(editingLoad.day, editingLoad.truck) : undefined;
  const loadButton = (
    d: string,
    t: { truck_id: string; unit: string },
    e: GrossDaily | undefined,
    big = false,
  ) => (
    <div className={`min-w-0 ${big ? 'col-span-2' : ''}`}>
      <button
        type="button"
        aria-label={`Load details ${t.truck_id} ${d}`}
        className={`btn btn-sm w-full min-w-0 justify-start text-left ${big ? 'min-h-11' : ''}`}
        onClick={() => setEditingLoad({ day: d, truck: t.truck_id, unit: t.unit })}
      >
        <LoadSummary data={{ ...e, load: e?.load_ref }} compact={!big} empty="Load details" />
      </button>
      {e?.load_ref && <DatatruckLink truckId={t.truck_id} loadId={e.load_ref} day={d} />}
    </div>
  );
  const loadDialog = editingLoad && (
    <LoadDetailsDialog
      title={`Load details · Unit ${editingLoad.unit} · ${formatDayUS(editingLoad.day)}`}
      data={{ ...selectedEntry, load: selectedEntry?.load_ref }}
      onSave={async ({ load, ...details }) =>
        save(editingLoad.day, editingLoad.truck, { ...details, load_ref: load })
      }
      onClose={() => setEditingLoad(null)}
    />
  );
  const canEdit = (dispatcherId: string | null) =>
    !offline && checkGrossEdit(user, dispatcherId, week, thisMonday) === null;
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
  const planCls = (n: number | null) => (n === null ? '' : n < 0 ? 'text-danger' : 'text-ok');
  type Row = GrossWeekResponse['trucks'][number];
  // A truck moved to another group this week has a row in each group; a day is entered in the
  // row of the group it belongs to (days_owner).
  const ownerAt = (t: Row, i: number) => t.days_owner?.[i] ?? t.dispatcher_id;
  const isOwn = (t: Row, i: number) => ownerAt(t, i) === t.dispatcher_id;
  const split = (t: Row) => w.days.some((_, i) => !isOwn(t, i));
  const groupName = (id: string | null) =>
    titleCase(
      (id && (w.group_names?.[id] ?? w.groups.find((g) => g.dispatcher_id === id)?.label)) ||
        (id ? 'another group' : 'Upcoming'),
    );
  /** The other group of this day, and whether the day is after this row's own days. */
  const other = (t: Row, i: number) => ({
    label: groupName(ownerAt(t, i)),
    after: w.days.slice(0, i).some((_, j) => isOwn(t, j)),
  });
  // Week total and Plan reach from the entries on screen, so they move as soon as an amount is
  // saved: Plan reach starts at minus the weekly plan (-$8,000) and rises with every amount.
  // Total: this row's own days; Plan reach: the truck's whole week (both groups).
  const totalOf = (t: Row) =>
    Math.round(
      w.days.reduce((s, d, i) => s + (isOwn(t, i) ? (entry(d, t.truck_id)?.amount ?? 0) : 0), 0) *
        100,
    ) / 100;
  const reachOf = (t: Row) =>
    planReach(totalOf(t) + (t.others_total ?? 0), w.plan_reach) ?? -w.plan_reach;
  /** Under the driver of a split row: where the truck went or came from. */
  const moveNote = (t: Row) => {
    if (!split(t)) return null;
    const firstOther = w.days.findIndex((_, i) => !isOwn(t, i));
    const firstOwn = w.days.findIndex((_, i) => isOwn(t, i));
    return firstOwn < firstOther
      ? `Moved to ${groupName(ownerAt(t, firstOther))} from ${DAY_NAMES[firstOther]}`
      : `From ${groupName(ownerAt(t, firstOther))} since ${DAY_NAMES[firstOwn]}`;
  };
  const reachText = (n: number) => `${n > 0 ? '+' : ''}${money(n)}`;
  // Group titles as the Board sheet writes them (Main Disp, Main Upd, Afterhours).
  const headerOf = (id: string | null) =>
    id ? (live.board?.groups.find((x) => x.dispatcher_id === id) ?? null) : null;
  const title = (g: { dispatcher_id: string | null; label: string }, editable: boolean) => (
    <GroupTitle
      group={headerOf(g.dispatcher_id)}
      label={g.dispatcher_id ? g.label : undefined}
      before={editable ? undefined : <Lock size={11} aria-label="read-only" />}
    />
  );

  const header = (
    <TopBar
      title="Gross"
      subtitle={`${formatDayUS(w.days[0] as string)} – ${formatDayUS(w.days[6] as string)} · new week every Monday 00:00 CT`}
    >
      <div className="flex items-center gap-1">
        <button
          className="btn btn-sm !w-8 !justify-center !px-0 max-sm:!size-10"
          onClick={() => setParam('week', addDays(week, -7))}
          aria-label="Previous week"
          title="Previous week"
        >
          <ChevronLeft size={15} />
        </button>
        <button
          className="btn btn-sm !w-8 !justify-center !px-0 max-sm:!size-10"
          onClick={() => setParam('week', addDays(week, 7))}
          aria-label="Next week"
          title="Next week"
        >
          <ChevronRight size={15} />
        </button>
      </div>
      <button
        className="btn btn-sm max-sm:!h-10"
        onClick={() => setParam('week', null)}
        disabled={week === thisMonday}
      >
        This week
      </button>
      {closed && (
        <span className="inline-flex h-7 items-center gap-1 rounded-[14px] bg-[var(--seg)] px-2.5 text-[11.5px] font-medium text-text-2">
          <Lock size={11} /> Closed
        </span>
      )}
      <Select
        label="Show group"
        size="pill"
        value={scope}
        onChange={(v) => setParam('scope', v)}
        className="min-w-[140px]"
        options={[
          ...(user.role === 'dispatch' ? [{ value: 'mine', label: 'My drivers' }] : []),
          { value: 'all', label: 'All groups' },
          ...w.groups
            .filter((g) => g.dispatcher_id)
            .map((g) => ({ value: g.dispatcher_id as string, label: titleCase(g.label) })),
        ]}
      />
    </TopBar>
  );

  const noteBar = note && (
    <div className="mx-3 mt-1 flex items-center gap-2 text-[12px] text-text-2 sm:mx-6" role="note">
      <Lock size={12} className="flex-none text-muted" />
      {note}
    </div>
  );

  if (phone)
    return (
      <>
        {header}
        {loadDialog}
        {noteBar}
        <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-4 pt-3" data-testid="gross-days">
          <div className="flex flex-col gap-3">
            <div
              className="seg no-scrollbar overflow-x-auto"
              role="tablist"
              aria-label="Day of the week"
            >
              {w.days.map((d, i) => (
                <button
                  key={d}
                  role="tab"
                  aria-selected={d === day}
                  onClick={() => setPickedDay(d)}
                  className="!h-12 min-w-[44px] flex-1 !px-1"
                >
                  <span className="flex flex-col items-center leading-[1.15]">
                    <span className="text-[11px]">{DAY_NAMES[i]}</span>
                    <span className="text-[14px] font-semibold tabular-nums">
                      {Number(d.slice(8))}
                    </span>
                  </span>
                </button>
              ))}
            </div>
            <WeekStats s={w.stats} plan={w.plan_reach} folded />
            {groups.map((g) => {
              const trucks = w.trucks.filter((t) => t.dispatcher_id === g.dispatcher_id);
              if (trucks.length === 0) return null;
              const editable = canEdit(g.dispatcher_id);
              return (
                <section key={`g-${g.label}`} className="flex flex-col gap-2" aria-label={g.label}>
                  <div className="flex justify-center px-1 pt-1">{title(g, editable)}</div>
                  {trucks.map((t) => {
                    const e = entry(day, t.truck_id);
                    const di = w.days.indexOf(day);
                    const own = isOwn(t, di);
                    return (
                      <div
                        key={t.truck_id}
                        data-truck={t.truck_id}
                        aria-readonly={!editable || !own || undefined}
                        className="panel flex flex-col gap-2.5 !rounded-[18px] p-3"
                      >
                        <div className="flex items-start gap-2">
                          <span className="flex min-w-0 flex-1 flex-col">
                            <span className="truncate font-semibold">{titleCase(t.driver)}</span>
                            <span className="text-[12px] text-muted">
                              Unit <span className="mono text-text">{t.unit}</span>
                            </span>
                            {moveNote(t) && (
                              <span className="text-[11px] text-warn">{moveNote(t)}</span>
                            )}
                          </span>
                          <span className="flex flex-col items-end text-[12px]">
                            <span className="text-muted">
                              Week{' '}
                              <b className="mono font-semibold text-text">
                                {totalOf(t) ? money(totalOf(t)) : '—'}
                              </b>
                            </span>
                            <span className={`mono ${planCls(reachOf(t))}`}>
                              {reachText(reachOf(t))}
                            </span>
                          </span>
                        </div>
                        {!own ? (
                          <div className="grid grid-cols-2">
                            <OtherGroupDay big {...other(t, di)} e={e} />
                          </div>
                        ) : editable ? (
                          <div className="grid grid-cols-2 gap-2">
                            <GrossInput
                              big
                              num
                              label={`Amount ${t.truck_id} ${day}`}
                              placeholder="Amount $"
                              inputMode="decimal"
                              value={
                                e?.amount === null || e?.amount === undefined
                                  ? ''
                                  : String(e.amount)
                              }
                              onCommit={(v) => saveCell(day, t.truck_id, { amount: v })}
                            />
                            <DayStatusSelect
                              big
                              label={`Day status ${t.truck_id} ${day}`}
                              value={e?.day_status ?? null}
                              onChange={(v) => saveCell(day, t.truck_id, { day_status: v })}
                            />
                            {loadButton(day, t, e, true)}
                          </div>
                        ) : (
                          <div className="grid grid-cols-2 gap-x-3 gap-y-1 rounded-[12px] bg-[var(--seg)] px-3 py-2 text-[12.5px]">
                            <span className="text-muted">Amount</span>
                            <span className="mono text-right">{money(e?.amount) || '—'}</span>
                            <span className="text-muted">Day status</span>
                            <span className="text-right">
                              {e?.day_status ? DAY_LABEL[e.day_status] : '—'}
                            </span>
                            <div className="col-span-2">
                              <LoadSummary data={{ ...e, load: e?.load_ref }} />
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </section>
              );
            })}
          </div>
        </div>
      </>
    );

  return (
    <>
      {header}
      {loadDialog}
      {noteBar}
      <div className="flex min-h-0 flex-1 flex-col gap-3 px-3 pb-3 pt-3 sm:px-6 sm:pb-6">
        <WeekStats s={w.stats} plan={w.plan_reach} />
        <div
          ref={viewRef}
          className="panel gross-scroll min-h-0 flex-1 overflow-auto !rounded-[18px]"
          data-scroll-x={scrolledX || undefined}
          onScroll={(e) => {
            const x = e.currentTarget.scrollLeft > 0;
            if (x !== scrolledX) setScrolledX(x);
          }}
        >
          <table
            className="gross-table"
            data-testid="gross-table"
            style={{ minWidth: 1080, '--driver-w': `${DRIVER_W}px` } as CSSProperties}
          >
            <colgroup>
              <col style={{ width: DRIVER_W }} />
              <col style={{ width: 54 }} />
              {w.days.map((d) => (
                <col key={d} />
              ))}
              <col style={{ width: 86 }} />
              <col style={{ width: 86 }} />
            </colgroup>
            <thead>
              <tr>
                <th className="col-driver">Driver</th>
                <th className="col-unit">Truck #</th>
                {w.days.map((d, i) => (
                  <th key={d} className={d === today ? '!text-accent' : ''}>
                    {DAY_NAMES[i]} {d.slice(5).replace('-', '/')}
                  </th>
                ))}
                <th className="!text-right">Total</th>
                <th className="!pr-3.5 !text-right">Plan reach</th>
              </tr>
            </thead>
            <tbody>
              {groups.map((g) => {
                const trucks = w.trucks.filter((t) => t.dispatcher_id === g.dispatcher_id);
                if (trucks.length === 0) return null;
                const editable = canEdit(g.dispatcher_id);
                return [
                  <tr key={`g-${g.label}`} className="gross-group">
                    <td colSpan={11}>
                      {/* Centered on screen while the grid scrolls sideways. */}
                      <div className="gross-group-title">{title(g, editable)}</div>
                    </td>
                  </tr>,
                  ...trucks.map((t) => (
                    <tr
                      key={t.truck_id}
                      data-truck={t.truck_id}
                      aria-readonly={!editable || undefined}
                    >
                      <td className="col-driver">
                        <span className="block truncate pt-1 font-medium" title={t.driver}>
                          {titleCase(t.driver)}
                        </span>
                        {moveNote(t) && (
                          <span
                            className="block truncate text-[11px] text-warn"
                            title={moveNote(t) ?? undefined}
                          >
                            {moveNote(t)}
                          </span>
                        )}
                      </td>
                      <td className="col-unit mono">
                        <span className="block pt-1">{t.unit}</span>
                      </td>
                      {w.days.map((d, i) => {
                        const e = entry(d, t.truck_id);
                        if (!isOwn(t, i))
                          return (
                            <td key={d}>
                              <OtherGroupDay {...other(t, i)} e={e} />
                            </td>
                          );
                        if (!editable)
                          return (
                            <td key={d}>
                              <DayView e={e} />
                            </td>
                          );
                        return (
                          <td key={d}>
                            <div className="flex flex-col gap-1">
                              <GrossInput
                                label={`Amount ${t.truck_id} ${d}`}
                                num
                                placeholder="$"
                                inputMode="decimal"
                                value={
                                  e?.amount === null || e?.amount === undefined
                                    ? ''
                                    : String(e.amount)
                                }
                                onCommit={(v) => saveCell(d, t.truck_id, { amount: v })}
                              />
                              <DayStatusSelect
                                label={`Day status ${t.truck_id} ${d}`}
                                value={e?.day_status ?? null}
                                onChange={(v) => saveCell(d, t.truck_id, { day_status: v })}
                              />
                              {loadButton(d, t, e)}
                              {typeof e?.miles === 'number' && (
                                <span
                                  className="mono whitespace-nowrap px-1 text-[11px] text-muted"
                                  title={
                                    typeof e.deadhead_miles === 'number'
                                      ? `${e.deadhead_miles} deadhead mi${typeof e.loaded_miles === 'number' ? ` + ${e.loaded_miles} loaded mi` : ''}`
                                      : 'Total miles'
                                  }
                                >
                                  {e.miles} mi
                                </span>
                              )}
                            </div>
                          </td>
                        );
                      })}
                      <td className="mono text-right">
                        <span className="block pt-1 font-medium">
                          {totalOf(t) ? money(totalOf(t)) : <span className="text-faint">—</span>}
                        </span>
                        {split(t) && (t.others_total ?? 0) > 0 && (
                          <span
                            className="block text-[10.5px] text-muted"
                            title="Gross of this truck's days in the other group"
                          >
                            +{money(t.others_total)} other
                          </span>
                        )}
                      </td>
                      <td className={`mono !pr-3.5 text-right ${planCls(reachOf(t))}`}>
                        <span className="block pt-1">{reachText(reachOf(t))}</span>
                      </td>
                    </tr>
                  )),
                ];
              })}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}
