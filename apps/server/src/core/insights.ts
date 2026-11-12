/**
 * CEO / admin insights: the dashboard (fleet now, gross and plan for the week and month, top and
 * bottom drivers) and the Gross history with filters. Read-only, computed from memory + SQLite.
 *
 * Plan rules (see DECISIONS.md):
 * - the weekly plan per truck is Settings.plan_reach (8000);
 * - a period's plan is prorated by days: a full week = plan, a month to date = plan x days / 7;
 *   the current week and month are compared with the plan "to date" (days elapsed so far);
 * - below < plan <= met < plan x 1.1 <= above;
 * - trucks counted: every truck on the board now (not UPCOMING) plus any truck with gross in
 *   the period. A truck is shown with the driver and dispatcher group of its entries.
 */
import {
  addDays,
  businessDay,
  mondayOf,
  planResult,
  proratedPlan,
  STATUSES,
  UPCOMING,
  type DashboardResponse,
  type DriverGross,
  type GrossDaily,
  type GrossHistoryEntry,
  type GrossHistoryGroup,
  type GrossHistoryQuery,
  type GrossHistoryResponse,
  type PlanSummary,
} from '@jm/shared';
import type { DB } from '../db.js';
import { BoardState } from './state.js';

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const round2 = (n: number) => Math.round(n * 100) / 100;

function daysBetween(from: string, to: string): number {
  return (
    Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400_000) + 1
  );
}

function monthEnd(day: string): string {
  const [y, m] = day.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

export class Insights {
  constructor(
    private readonly db: DB,
    private readonly state: BoardState,
    private readonly now: () => Date = () => new Date(),
  ) {}

  private range(from: string, to: string, truckId?: string): GrossDaily[] {
    return (
      truckId
        ? this.db
            .prepare(
              'SELECT * FROM gross_daily WHERE work_day >= ? AND work_day <= ? AND truck_id = ? ORDER BY work_day, truck_id',
            )
            .all(from, to, truckId)
        : this.db
            .prepare(
              'SELECT * FROM gross_daily WHERE work_day >= ? AND work_day <= ? ORDER BY work_day, truck_id',
            )
            .all(from, to)
    ) as GrossDaily[];
  }

  private dispatcherName(id: string | null): string {
    if (!id) return 'UPCOMING';
    const d = this.state.dispatcher(id);
    return d ? d.label || d.name : id;
  }

  /** Who a truck is shown as: driver and group from its latest entry, else the board now. */
  private identity(truckId: string, entries: GrossDaily[]) {
    const row = this.state.rows.get(truckId);
    const truck = this.state.ref.trucks.find((t) => t.truck_id === truckId);
    const last = [...entries].reverse().find((e) => e.truck_id === truckId);
    const dispatcher_id = last ? (last.dispatcher_id ?? null) : this.state.grossGroupOf(truckId);
    return {
      driver: last?.driver || row?.driver || '',
      unit: row?.unit ?? truck?.unit ?? '',
      dispatcher_id,
      dispatcher: this.dispatcherName(dispatcher_id),
    };
  }

  private summary(from: string, to: string, planDays: number): PlanSummary {
    const entries = this.range(from, to);
    const weekly = this.state.planReach();
    const plan = proratedPlan(weekly, planDays);
    const known = new Set(this.state.ref.dispatchers.map((d) => d.dispatcher_id));
    const ids = new Set<string>();
    for (const r of this.state.orderedRows())
      if (!BoardState.inUpcoming(r, known)) ids.add(r.truck_id);
    for (const e of entries) ids.add(e.truck_id);
    const sums = new Map<string, { amount: number; miles: number }>();
    for (const e of entries) {
      const s = sums.get(e.truck_id) ?? { amount: 0, miles: 0 };
      s.amount += e.amount ?? 0;
      s.miles += e.miles ?? 0;
      sums.set(e.truck_id, s);
    }
    const rows: DriverGross[] = [...ids].map((id) => {
      const s = sums.get(id) ?? { amount: 0, miles: 0 };
      const amount = round2(s.amount);
      return {
        truck_id: id,
        ...this.identity(id, entries),
        amount,
        miles: s.miles,
        plan,
        diff: round2(amount - plan),
        result: planResult(amount, plan),
      };
    });
    const count = (r: DriverGross['result']) => rows.filter((x) => x.result === r).length;
    return {
      from,
      to,
      plan,
      below: count('below'),
      met: count('met'),
      above: count('above'),
      total_amount: round2(rows.reduce((s, r) => s + r.amount, 0)),
      top: rows
        .filter((r) => r.amount > 0)
        .sort((a, b) => b.amount - a.amount)
        .slice(0, 5),
      bottom: rows
        .filter((r) => r.result === 'below')
        .sort((a, b) => a.diff - b.diff)
        .slice(0, 5),
    };
  }

  dashboard(opts: { month?: string } = {}): DashboardResponse {
    const today = businessDay(this.now());
    const thisMonday = mondayOf(today);
    const lastMonday = addDays(thisMonday, -7);
    const monthStart = opts.month ? `${opts.month}-01` : `${today.slice(0, 7)}-01`;
    const mEnd = monthEnd(monthStart);
    const monthTo = mEnd < today ? mEnd : today;

    // Fleet now
    const known = new Set(this.state.ref.dispatchers.map((d) => d.dispatcher_id));
    const groupOf = new Map(
      (this.state.ref.statuses.length > 0 ? this.state.ref.statuses : STATUSES).map((s) => [
        s.code,
        s.group,
      ]),
    );
    const rows = this.state.orderedRows();
    const board = rows.filter((r) => !BoardState.inUpcoming(r, known));
    const by_status: Record<string, number> = {};
    for (const r of board) by_status[r.status] = (by_status[r.status] ?? 0) + 1;
    const n = (code: string) => by_status[code] ?? 0;
    const inGroup = (...g: string[]) =>
      board.filter((r) => g.includes(groupOf.get(r.status) ?? '')).length;
    const moving = inGroup('READY', 'ROLLING');
    const rest = inGroup('REST');
    const boardIds = new Set(board.map((r) => r.truck_id));
    const drivers = this.state.ref.drivers.filter(
      (d) => d.active && d.truck_id && boardIds.has(d.truck_id),
    ).length;
    const shop = n('SHOP');
    const home = n('HOME');
    const truckIssue = n('TRUCK ISSUE');

    const week = this.summary(thisMonday, today, daysBetween(thisMonday, today));
    const last_week = this.summary(lastMonday, addDays(lastMonday, 6), 7);
    const month = this.summary(monthStart, monthTo, daysBetween(monthStart, monthTo));
    const [y, m] = monthStart.split('-').map(Number) as [number, number];

    // Gross by dispatcher group (week to date and month to date)
    const per = new Map<string, { id: string | null; week: number; month: number }>();
    const add = (list: GrossDaily[], k: 'week' | 'month') => {
      for (const e of list) {
        const id = e.dispatcher_id ?? this.state.grossGroupOf(e.truck_id);
        const key = id ?? '';
        const cur = per.get(key) ?? { id, week: 0, month: 0 };
        cur[k] += e.amount ?? 0;
        per.set(key, cur);
      }
    };
    add(this.range(thisMonday, today), 'week');
    add(this.range(monthStart, monthTo), 'month');
    const order = new Map(this.state.ref.dispatchers.map((d) => [d.dispatcher_id, d.sort_order]));
    const by_dispatcher = [...per.values()]
      .map((p) => ({
        dispatcher_id: p.id,
        dispatcher: this.dispatcherName(p.id),
        week: round2(p.week),
        month: round2(p.month),
      }))
      .sort(
        (a, b) =>
          (order.get(a.dispatcher_id ?? '') ?? 99) - (order.get(b.dispatcher_id ?? '') ?? 99),
      );

    return {
      day: today,
      plan_reach: this.state.planReach(),
      fleet: {
        trucks: board.length,
        drivers,
        moving,
        ready: inGroup('READY'),
        shop,
        home,
        truck_issue: truckIssue,
        rest,
        other: Math.max(0, board.length - moving - shop - home - truckIssue - rest),
        upcoming: rows.filter((r) => r.status === UPCOMING || BoardState.inUpcoming(r, known))
          .length,
        by_status,
      },
      week,
      last_week,
      month: { ...month, label: `${MONTHS[m - 1]} ${y}` },
      by_dispatcher,
    };
  }

  history(q: GrossHistoryQuery, limit = 2000): GrossHistoryResponse {
    const needle = q.q?.trim().toLowerCase() ?? '';
    const trucks = new Map(this.state.ref.trucks.map((t) => [t.truck_id, t]));
    const all = this.range(q.from, q.to, q.truck_id);
    const rows: GrossHistoryEntry[] = [];
    for (const e of all) {
      const group = e.dispatcher_id ?? this.state.grossGroupOf(e.truck_id);
      if (q.dispatcher_id && group !== q.dispatcher_id) continue;
      const unit = trucks.get(e.truck_id)?.unit ?? this.state.rows.get(e.truck_id)?.unit ?? '';
      const driver = e.driver || this.state.rows.get(e.truck_id)?.driver || '';
      if (
        needle &&
        !driver.toLowerCase().includes(needle) &&
        !unit.toLowerCase().includes(needle) &&
        !e.truck_id.toLowerCase().includes(needle) &&
        !e.load_ref.toLowerCase().includes(needle)
      )
        continue;
      rows.push({
        ...e,
        dispatcher_id: group,
        driver,
        unit,
        dispatcher: this.dispatcherName(group),
      });
    }

    const keyOf = (
      e: GrossHistoryEntry,
    ): { key: string; label: string; from: string; to: string } => {
      switch (q.group_by) {
        case 'day':
          return { key: e.work_day, label: e.work_day, from: e.work_day, to: e.work_day };
        case 'week': {
          const mon = mondayOf(e.work_day);
          return { key: mon, label: mon, from: mon, to: addDays(mon, 6) };
        }
        case 'month': {
          const k = e.work_day.slice(0, 7);
          const [y, m] = k.split('-').map(Number) as [number, number];
          return {
            key: k,
            label: `${MONTHS[m - 1]} ${y}`,
            from: `${k}-01`,
            to: monthEnd(`${k}-01`),
          };
        }
        case 'truck':
          return {
            key: e.truck_id,
            label: `${e.driver || e.truck_id}${e.unit ? ` (#${e.unit})` : ''}`,
            from: q.from,
            to: q.to,
          };
        case 'dispatcher':
          return { key: e.dispatcher_id ?? '', label: e.dispatcher, from: q.from, to: q.to };
      }
    };
    const groups = new Map<string, GrossHistoryGroup & { truckSet: Set<string> }>();
    for (const e of rows) {
      const k = keyOf(e);
      const g =
        groups.get(k.key) ??
        ({
          ...k,
          amount: 0,
          miles: 0,
          days: 0,
          trucks: 0,
          truckSet: new Set<string>(),
        } as GrossHistoryGroup & {
          truckSet: Set<string>;
        });
      g.amount += e.amount ?? 0;
      g.miles += e.miles ?? 0;
      if ((e.amount ?? 0) > 0) g.days++;
      g.truckSet.add(e.truck_id);
      groups.set(k.key, g);
    }
    const sortedGroups = [...groups.values()]
      .map(({ truckSet, ...g }) => ({ ...g, amount: round2(g.amount), trucks: truckSet.size }))
      .sort((a, b) =>
        q.group_by === 'truck' || q.group_by === 'dispatcher'
          ? b.amount - a.amount
          : b.key.localeCompare(a.key),
      );
    const amount = round2(rows.reduce((s, e) => s + (e.amount ?? 0), 0));
    const miles = rows.reduce((s, e) => s + (e.miles ?? 0), 0);
    const sorted = rows.sort(
      (a, b) => b.work_day.localeCompare(a.work_day) || a.truck_id.localeCompare(b.truck_id),
    );
    return {
      from: q.from,
      to: q.to,
      group_by: q.group_by,
      groups: sortedGroups,
      entries: sorted.slice(0, limit),
      truncated: sorted.length > limit,
      totals: {
        amount,
        miles,
        rpm: miles > 0 ? round2(amount / miles) : null,
        trucks: new Set(rows.map((e) => e.truck_id)).size,
      },
    };
  }
}
