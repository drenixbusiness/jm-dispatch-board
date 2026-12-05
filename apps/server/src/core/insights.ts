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
  isActiveDay,
  loadWarningDays,
  mondayOf,
  planResult,
  proratedPlan,
  STATUSES,
  UPCOMING,
  type DashboardResponse,
  type DayStatus,
  type DriverGross,
  type GrossDaily,
  type GrossHistoryEntry,
  type GrossHistoryGroup,
  type GrossHistoryQuery,
  type GrossHistoryResponse,
  type LoadListRow,
  type LoadsResponse,
  type PlanSummary,
} from '@jm/shared';
import { getMeta, type DB } from '../db.js';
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
const loadKey = (row: LoadListRow) => JSON.stringify([row.work_day, row.truck_id, row.load_id]);
const loadDayKey = (row: Pick<LoadListRow, 'work_day' | 'load_id'>) =>
  JSON.stringify([row.work_day, row.load_id]);
const LOADS_PAGE_SIZE = 50;

interface LoadsQuery {
  from?: string;
  to?: string;
  dispatcher?: string;
  q?: string;
  late?: boolean;
  page: number;
}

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

  /**
   * Days read from the Gross archive spreadsheet in [from, to] as history entries, and every
   * week the archive has. For those weeks the archive is the record: the board's own entries of
   * those weeks are left out, so nothing is counted twice.
   */
  private archiveDays(
    from: string,
    to: string,
    loadsOnly = false,
  ): { weeks: Set<string>; rows: GrossHistoryEntry[]; info: GrossHistoryResponse['archive'] } {
    const list = this.db.prepare('SELECT week FROM archive_weeks ORDER BY week').all() as {
      week: string;
    }[];
    const weeks = new Set(list.map((w) => w.week));
    if (weeks.size === 0) return { weeks, rows: [], info: null };
    const info = {
      weeks: weeks.size,
      first: list[0]?.week ?? null,
      last: list[list.length - 1]?.week ?? null,
      read_at: getMeta(this.db, 'archive_read_at'),
    };
    const letters = (v: string) => v.toLowerCase().replace(/[^a-z0-9]/g, '');
    const unitKey = (u: string) => u.replace(/^#\s*/, '').trim().toLowerCase();
    // A unit stands for a board truck only when no other truck has the same number.
    const byUnit = new Map<string, string | null>();
    for (const t of this.state.ref.trucks) {
      const k = unitKey(t.unit);
      byUnit.set(k, byUnit.has(k) ? null : t.truck_id);
    }
    // "Bob & George" is the board's BOB/GEORGE.
    const byGroup = new Map<string, string>();
    for (const d of this.state.ref.dispatchers) {
      byGroup.set(letters(d.name), d.dispatcher_id);
      byGroup.set(letters(d.label || d.name), d.dispatcher_id);
    }
    const raw = this.db
      .prepare(
        `SELECT * FROM archive_entries WHERE work_day >= ? AND work_day <= ?
         ${loadsOnly ? "AND trim(load_ref) <> ''" : ''} ORDER BY work_day, grp, driver`,
      )
      .all(from, to) as {
      work_day: string;
      grp: string;
      driver: string;
      unit: string;
      amount: number | null;
      miles: number | null;
      day_status: DayStatus | null;
      note: string;
      load_ref: string;
    }[];
    const rows = raw.map((a): GrossHistoryEntry => {
      const dispatcher_id = byGroup.get(letters(a.grp)) ?? null;
      return {
        work_day: a.work_day,
        truck_id: byUnit.get(unitKey(a.unit)) ?? `archive:${a.unit || a.driver}`,
        amount: a.amount,
        miles: a.miles === null ? null : Math.round(a.miles),
        day_status: a.day_status,
        load_ref: a.load_ref,
        updated_by: 'archive',
        updated_at: '',
        dispatcher_id,
        driver: a.driver,
        unit: a.unit,
        dispatcher: dispatcher_id ? this.dispatcherName(dispatcher_id) : a.grp,
        source: 'archive',
        ...(a.note ? { note: a.note } : {}),
      };
    });
    return { weeks, rows, info };
  }

  private dispatcherName(id: string | null): string {
    if (!id) return 'UPCOMING';
    const d = this.state.dispatcher(id);
    return d ? d.label || d.name : id;
  }

  hasSavedLoad(loadId: string): boolean {
    return !!this.db
      .prepare(
        `SELECT 1 FROM gross_daily WHERE load_ref = ?
       UNION ALL SELECT 1 FROM archive_entries WHERE load_ref = ? LIMIT 1`,
      )
      .get(loadId, loadId);
  }

  loads(q: LoadsQuery): LoadsResponse {
    const rows = new Map<string, LoadListRow & { updated_at: string }>();
    const uniqueDaily = new Map<string, string | null>();
    const daily = this.db
      .prepare("SELECT * FROM gross_daily WHERE trim(load_ref) <> ''")
      .all() as GrossDaily[];
    for (const e of daily) {
      const row = {
        work_day: e.work_day,
        truck_id: e.truck_id,
        load_id: e.load_ref,
        driver: e.driver || this.state.rows.get(e.truck_id)?.driver || '',
        dispatcher: this.dispatcherName(e.dispatcher_id ?? this.state.grossGroupOf(e.truck_id)),
        pickup_date: e.pickup_date,
        delivery_date: e.delivery_date,
        trailer_id: e.trailer_id,
        deadhead_miles: e.deadhead_miles,
        loaded_miles: e.loaded_miles,
        price: e.amount,
        updated_at: e.updated_at,
      };
      const key = loadKey(row);
      rows.set(key, row);
      const dayKey = loadDayKey(row);
      uniqueDaily.set(dayKey, uniqueDaily.has(dayKey) ? null : key);
    }
    const archive = this.archiveDays('0001-01-01', '9999-12-31', true).rows.map((e) => ({
      work_day: e.work_day,
      truck_id: e.truck_id,
      load_id: e.load_ref,
      driver: e.driver,
      dispatcher: e.dispatcher,
      price: e.amount,
    }));
    const archiveCounts = new Map<string, number>();
    for (const row of archive) {
      const key = loadDayKey(row);
      archiveCounts.set(key, (archiveCounts.get(key) ?? 0) + 1);
    }
    for (const archived of archive) {
      const exact = loadKey(archived);
      const dayKey = loadDayKey(archived);
      // The archive truck can be unresolved when several board trucks share a unit number.
      const key =
        rows.has(exact) || archiveCounts.get(dayKey) !== 1
          ? exact
          : (uniqueDaily.get(dayKey) ?? exact);
      const saved = rows.get(key);
      // The archive supplies the historical amount and identity. Daily Gross can carry more load details.
      rows.set(key, {
        ...saved,
        ...archived,
        truck_id: saved?.truck_id ?? archived.truck_id,
        driver: archived.driver || saved?.driver || '',
        dispatcher: archived.dispatcher || saved?.dispatcher || '',
        price: archived.price ?? saved?.price ?? null,
        updated_at: saved?.updated_at ?? '',
      });
    }
    const all = [...rows.values()];
    const dispatchers = [...new Set(all.map((row) => row.dispatcher).filter(Boolean))].sort(
      (a, b) => a.localeCompare(b),
    );
    const needle = q.q?.toLowerCase() ?? '';
    const matching = all
      .filter(
        (row) =>
          (!q.from || row.work_day >= q.from) &&
          (!q.to || row.work_day <= q.to) &&
          (!q.dispatcher || row.dispatcher === q.dispatcher) &&
          (!q.late || loadWarningDays(row) !== null) &&
          (!needle ||
            [row.load_id, row.driver, row.dispatcher, row.trailer_id].some((text) =>
              text?.toLowerCase().includes(needle),
            )),
      )
      .sort(
        (a, b) =>
          b.work_day.localeCompare(a.work_day) ||
          b.updated_at.localeCompare(a.updated_at) ||
          a.load_id.localeCompare(b.load_id) ||
          a.truck_id.localeCompare(b.truck_id),
      );
    const page = Math.min(q.page, Math.max(1, Math.ceil(matching.length / LOADS_PAGE_SIZE)));
    const start = (page - 1) * LOADS_PAGE_SIZE;
    return {
      dispatchers,
      page,
      page_size: LOADS_PAGE_SIZE,
      total: matching.length,
      items: matching
        .slice(start, start + LOADS_PAGE_SIZE)
        .map(({ updated_at: _updatedAt, ...row }) => row),
    };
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
    const per = new Map<
      string,
      { id: string | null; week: number; month: number; activeDays: number }
    >();
    const add = (list: GrossDaily[], k: 'week' | 'month') => {
      for (const e of list) {
        const id = e.dispatcher_id ?? this.state.grossGroupOf(e.truck_id);
        const key = id ?? '';
        const cur = per.get(key) ?? { id, week: 0, month: 0, activeDays: 0 };
        cur[k] += e.amount ?? 0;
        if (k === 'week' && isActiveDay(e)) cur.activeDays++;
        per.set(key, cur);
      }
    };
    // Top dispatchers (owner, 2026-12-05): gross per active truck, not the group's total. The
    // week's active truck-days over the days so far give the trucks the group had running on an
    // average day; the week's gross over that number is what one running truck brought in.
    const weekDays = daysBetween(thisMonday, today);
    add(this.range(thisMonday, today), 'week');
    add(this.range(monthStart, monthTo), 'month');
    const order = new Map(this.state.ref.dispatchers.map((d) => [d.dispatcher_id, d.sort_order]));
    const by_dispatcher = [...per.values()]
      .map((p) => ({
        dispatcher_id: p.id,
        dispatcher: this.dispatcherName(p.id),
        week: round2(p.week),
        month: round2(p.month),
        week_active_trucks: Math.round((p.activeDays / weekDays) * 10) / 10,
        week_per_active_truck: p.activeDays > 0 ? round2(p.week / (p.activeDays / weekDays)) : null,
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
    const archive = this.archiveDays(q.from, q.to);
    const all = this.range(q.from, q.to, q.truck_id).filter(
      (e) => !archive.weeks.has(mondayOf(e.work_day)),
    );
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
    for (const a of archive.rows) {
      if (q.truck_id && a.truck_id !== q.truck_id) continue;
      if (q.dispatcher_id && a.dispatcher_id !== q.dispatcher_id) continue;
      if (
        needle &&
        ![a.driver, a.unit, a.load_ref, a.note ?? ''].some((v) => v.toLowerCase().includes(needle))
      )
        continue;
      rows.push(a);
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
        case 'driver': {
          // The same driver across trucks and weeks (names as written, spacing and case aside).
          const name = e.driver.replace(/s+/g, ' ').trim();
          return {
            key: name.toUpperCase() || e.truck_id,
            label: name || e.unit,
            from: q.from,
            to: q.to,
          };
        }
        case 'truck':
          return {
            key: e.truck_id,
            label: `${e.driver || e.truck_id}${e.unit ? ` (Unit ${e.unit})` : ''}`,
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
        q.group_by === 'driver' || q.group_by === 'truck' || q.group_by === 'dispatcher'
          ? b.amount - a.amount
          : b.key.localeCompare(a.key),
      );
    const amount = round2(rows.reduce((s, e) => s + (e.amount ?? 0), 0));
    const miles = rows.reduce((s, e) => s + (e.miles ?? 0), 0);
    const sorted = rows.sort(
      (a, b) =>
        b.work_day.localeCompare(a.work_day) ||
        a.truck_id.localeCompare(b.truck_id) ||
        a.driver.localeCompare(b.driver),
    );
    return {
      from: q.from,
      to: q.to,
      group_by: q.group_by,
      groups: sortedGroups,
      archive: archive.info,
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
