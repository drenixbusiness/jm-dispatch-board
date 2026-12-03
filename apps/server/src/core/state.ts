/**
 * In-memory board state. Reads (GET /board) are served from here only.
 * Writes go to SQLite first (service.ts), then here.
 */
import {
  canSeeGross,
  DEFAULT_SETTINGS,
  STATUSES,
  UPCOMING,
  type Dispatcher,
  type Driver,
  type GroupHeader,
  type Mode,
  type SettableMode,
  type Shift,
  type StatusRow,
  type Truck,
  type TruckRow,
  type UserRecord,
} from '@jm/shared';
import { STATUS_COLORS } from '@jm/shared';

export interface RefData {
  trucks: Truck[];
  drivers: Driver[];
  dispatchers: Dispatcher[];
  shifts: Shift[];
  statuses: StatusRow[];
  settings: Map<string, string>;
}

export function defaultStatuses(): StatusRow[] {
  return STATUSES.map((s) => ({
    code: s.code,
    hotkey: s.hotkey,
    color_name: STATUS_COLORS[s.code]?.color_name ?? '',
    group: s.group,
    sort_order: s.sort_order,
    active: true,
  }));
}

export class BoardState {
  rows = new Map<string, TruckRow>();
  ref: RefData = {
    trucks: [],
    drivers: [],
    dispatchers: [],
    shifts: [],
    statuses: defaultStatuses(),
    settings: new Map(Object.entries(DEFAULT_SETTINGS)),
  };
  users = new Map<string, UserRecord>();
  modeSetting: SettableMode = 'NORMAL';
  degraded = false;

  get mode(): Mode {
    if (this.modeSetting === 'SHEET') return 'SHEET';
    return this.degraded ? 'DEGRADED' : 'NORMAL';
  }

  setting(key: string): string {
    return (
      this.ref.settings.get(key) ?? DEFAULT_SETTINGS[key as keyof typeof DEFAULT_SETTINGS] ?? ''
    );
  }

  planReach(): number {
    const n = Number(this.setting('plan_reach'));
    return Number.isFinite(n) ? n : 8000;
  }

  isActiveStatus = (code: string): boolean =>
    this.ref.statuses.some((s) => s.code === code && s.active);

  userById(id: string): UserRecord | undefined {
    for (const u of this.users.values()) if (u.user_id === id) return u;
    return undefined;
  }

  dispatcher(id: string | null): Dispatcher | undefined {
    return id ? this.ref.dispatchers.find((d) => d.dispatcher_id === id) : undefined;
  }

  /** Group header lines: Main Disp / Main Upd / Afterhours, built from Dispatchers and Shifts. */
  groups(): GroupHeader[] {
    const update = this.ref.shifts.filter((s) => s.team === 'update');
    const after = this.ref.shifts.filter((s) => s.team === 'afterhours');
    return [...this.ref.dispatchers]
      .sort((a, b) => a.sort_order - b.sort_order)
      .map((d) => {
        const own = this.ref.shifts.find((s) => s.shift_id === d.shift_id);
        const upd = own?.team === 'update' ? own : update[0];
        return {
          dispatcher_id: d.dispatcher_id,
          name: d.name,
          label: d.label || d.name,
          sort_order: d.sort_order,
          main_disp: d.label || d.name,
          main_upd: upd?.members ?? '',
          afterhours: after[0]?.members ?? '',
        };
      });
  }

  /** Rows in Today order: dispatcher groups by sort order, then the UPCOMING section. */
  orderedRows(rows: Iterable<TruckRow> = this.rows.values()): TruckRow[] {
    const dOrder = new Map(this.ref.dispatchers.map((d) => [d.dispatcher_id, d.sort_order]));
    const key = (r: TruckRow) =>
      r.status === UPCOMING || r.dispatcher_id === null || !dOrder.has(r.dispatcher_id)
        ? 1_000_000
        : (dOrder.get(r.dispatcher_id) as number);
    return [...rows].sort(
      (a, b) =>
        key(a) - key(b) || a.sort_order - b.sort_order || a.truck_id.localeCompare(b.truck_id),
    );
  }

  /** Is this row shown in the UPCOMING section? */
  /** The dispatcher group a truck's Gross belongs to now (null: UPCOMING / no group). */
  grossGroupOf(truckId: string): string | null {
    const known = new Set(this.ref.dispatchers.map((d) => d.dispatcher_id));
    const row = this.rows.get(truckId);
    if (row) return BoardState.inUpcoming(row, known) ? null : row.dispatcher_id;
    const t = this.ref.trucks.find((x) => x.truck_id === truckId);
    return t?.dispatcher_id && known.has(t.dispatcher_id) ? t.dispatcher_id : null;
  }

  /**
   * The row as this user may see it: the week's Total (Gross) is blanked for trucks whose Gross
   * the user may not see (updaters: none; a dispatcher: other groups).
   */
  rowFor(viewer: Pick<UserRecord, 'role' | 'dispatcher_id'>, r: TruckRow): TruckRow {
    return r.total === null || canSeeGross(viewer, this.grossGroupOf(r.truck_id))
      ? r
      : { ...r, total: null };
  }

  static inUpcoming(r: TruckRow, knownDispatchers: Set<string>): boolean {
    return (
      r.status === UPCOMING || r.dispatcher_id === null || !knownDispatchers.has(r.dispatcher_id)
    );
  }
}
