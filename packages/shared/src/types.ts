import type { GrossStats } from './domain/gross.js';
import type { DayStatus, EventSource, Mode, Role, ShiftTeam } from './enums.js';
import type { StatusGroup } from './statuses.js';

export interface LoadDetails {
  trailer_id: string;
  deadhead_miles: number | null;
  loaded_miles: number | null;
  pickup_date: string | null;
  delivery_date: string | null;
}

/** One row of Today, as the board sees it. Older snapshots omit the load details. */
export interface TruckRow extends Partial<LoadDetails> {
  truck_id: string;
  driver: string;
  unit: string;
  eq: string;
  /** Digits only. */
  phone: string;
  status: string;
  load: string;
  eta_raw: string;
  eta_utc: string | null;
  eta_stop: string | null;
  origin: string;
  destination: string;
  total: number | null;
  notes: string;
  dispatcher_id: string | null;
  sort_order: number;
  version: number;
  updated_by: string;
  updated_at_utc: string;
}

export interface Truck {
  truck_id: string;
  unit: string;
  eq: string;
  dispatcher_id: string | null;
  sort_order: number;
  active: boolean;
}

export interface Driver {
  driver_id: string;
  name: string;
  phone: string;
  truck_id: string | null;
  active: boolean;
}

export interface Dispatcher {
  dispatcher_id: string;
  name: string;
  label: string;
  sort_order: number;
  shift_id: string | null;
}

export interface Shift {
  shift_id: string;
  name: string;
  team: ShiftTeam;
  members: string;
  start_local: string;
  end_local: string;
  days: string;
}

export interface StatusRow {
  code: string;
  hotkey: string;
  color_name: string;
  group: StatusGroup;
  sort_order: number;
  active: boolean;
}

export interface SettingRow {
  setting_key: string;
  setting_value: string;
  updated_by: string;
  updated_at: string;
}

export interface UserRecord {
  user_id: string;
  username: string;
  display_name: string;
  password_hash: string;
  role: Role;
  /** Dispatch role: the one group the user works in. */
  dispatcher_id: string | null;
  /** Update role: the dispatcher groups this updater looks after. */
  dispatcher_ids: string[];
  active: boolean;
  /** Restricted: may sign in and look, but cannot change anything. */
  read_only: boolean;
  must_change_password: boolean;
  created_at: string;
  updated_at: string;
}

export type PublicUser = Omit<UserRecord, 'password_hash'> & { last_login_at?: string | null };

export interface EventRow {
  event_id: string;
  request_id: string;
  at_utc: string;
  at_central: string;
  changed_by: string;
  entity_type: 'truck' | 'gross' | 'ref' | 'setting' | 'user' | 'mode';
  entity_id: string;
  field_name: string;
  old_value: string;
  new_value: string;
  source: EventSource;
  version: number;
}

export interface GrossDaily extends Partial<LoadDetails> {
  work_day: string;
  truck_id: string;
  amount: number | null;
  miles: number | null;
  day_status: DayStatus | null;
  load_ref: string;
  updated_by: string;
  updated_at: string;
  /** Dispatcher group and driver name when the entry was made (history keeps them). */
  dispatcher_id: string | null;
  driver: string;
}

export interface Counters {
  ready: number;
  reserved: number;
  dispatched: number;
  enroute: number;
  shop: number;
  reupdate: number;
  home: number;
  active: number;
  total: number;
}

export interface GroupHeader {
  dispatcher_id: string;
  name: string;
  label: string;
  sort_order: number;
  main_disp: string;
  main_upd: string;
  afterhours: string;
}

export type SyncState = 'synced' | 'syncing' | 'delayed' | 'offline';

export interface SyncStatus {
  state: SyncState;
  pending: number;
  last_read_at: string | null;
  last_write_at: string | null;
}

export interface BoardResponse {
  day: string;
  mode: Mode;
  trucks: TruckRow[];
  groups: GroupHeader[];
  counters: Counters;
  plan_reach: number;
  sync: SyncStatus;
  /** The last SSE event id; the client sends it back as Last-Event-ID. */
  stream_id: number;
}

export interface MeResponse {
  user: PublicUser;
  csrf: string;
  mode: Mode;
  datatruck_links?: boolean;
}

export interface LoadListRow extends Partial<LoadDetails> {
  load_id: string;
  truck_id: string;
  driver: string;
  dispatcher: string;
  work_day: string;
  price: number | null;
}

export interface LoadsResponse {
  items: LoadListRow[];
  dispatchers: string[];
  page: number;
  page_size: number;
  total: number;
}

export interface AlertItem {
  id: number;
  code: string;
  level: 'critical' | 'normal';
  message: string;
  detail: string | null;
  created_at: string;
  acked_at: string | null;
}

export interface SnapshotDay {
  day: string;
  taken_late: boolean;
  trucks: TruckRow[];
  groups: GroupHeader[];
}

export interface GrossWeekResponse {
  week: string;
  days: string[];
  groups: { dispatcher_id: string | null; label: string }[];
  trucks: {
    truck_id: string;
    driver: string;
    unit: string;
    dispatcher_id: string | null;
    plan_reach: number | null;
    total: number;
  }[];
  entries: GrossDaily[];
  stats: GrossStats;
  plan_reach: number;
}

// ---------------------------------------------------------------- CEO / admin insights

/** Gross of one truck over a period, compared with the plan. */
export interface DriverGross {
  truck_id: string;
  driver: string;
  unit: string;
  dispatcher_id: string | null;
  dispatcher: string;
  amount: number;
  miles: number;
  /** Plan for the period (weekly plan prorated by days). */
  plan: number;
  /** amount - plan */
  diff: number;
  result: PlanResult;
}

export type PlanResult = 'below' | 'met' | 'above';

export interface PlanSummary {
  from: string;
  to: string;
  plan: number;
  below: number;
  met: number;
  above: number;
  total_amount: number;
  top: DriverGross[];
  bottom: DriverGross[];
}

export interface DashboardResponse {
  day: string;
  plan_reach: number;
  fleet: {
    trucks: number;
    drivers: number;
    /** Group READY or ROLLING. */
    moving: number;
    ready: number;
    shop: number;
    home: number;
    truck_issue: number;
    rest: number;
    other: number;
    upcoming: number;
    by_status: Record<string, number>;
  };
  week: PlanSummary;
  last_week: PlanSummary;
  month: PlanSummary & { label: string };
  by_dispatcher: {
    dispatcher_id: string | null;
    dispatcher: string;
    week: number;
    month: number;
    /** Trucks of the group running on an average day this week (active truck-days / days). */
    week_active_trucks: number;
    /** This week's gross per active truck (week / week_active_trucks); null with none active. */
    week_per_active_truck: number | null;
  }[];
}

export interface GrossHistoryEntry extends GrossDaily {
  unit: string;
  dispatcher: string;
  /** "archive": a day read from the Gross archive spreadsheet (read-only there). */
  source?: 'archive';
  /** Other text the archive has for that day ("load canceled", "new driver"). */
  note?: string;
}

export interface GrossHistoryGroup {
  key: string;
  label: string;
  from: string;
  to: string;
  amount: number;
  miles: number;
  /** Truck-days with an amount. */
  days: number;
  trucks: number;
}

export interface GrossHistoryResponse {
  from: string;
  to: string;
  group_by: 'day' | 'week' | 'month' | 'driver' | 'truck' | 'dispatcher';
  groups: GrossHistoryGroup[];
  /** The weeks read from the Gross archive (for those weeks the archive is the record). */
  archive: {
    weeks: number;
    first: string | null;
    last: string | null;
    read_at: string | null;
  } | null;
  entries: GrossHistoryEntry[];
  /** True when entries were cut at the limit (groups and totals are still complete). */
  truncated: boolean;
  totals: { amount: number; miles: number; rpm: number | null; trucks: number };
}

export interface MetricsResponse {
  at: string;
  uptime_s: number;
  process: {
    rss_mb: number;
    heap_used_mb: number;
    heap_total_mb: number;
    event_loop_lag_ms: number;
    node: string;
    pid: number;
  };
  http: {
    since: string;
    requests: number;
    per_minute: number;
    errors_4xx: number;
    errors_5xx: number;
    latency_ms: { p50: number; p95: number; p99: number; max: number };
    by_route: {
      route: string;
      count: number;
      errors: number;
      p50: number;
      p95: number;
      max: number;
    }[];
    by_code: { code: string; count: number }[];
    last_minutes: { minute: string; requests: number; errors: number; p95: number }[];
  };
  sessions: { active: number; users_online: number };
  sse: { clients: number };
  sheets: {
    mode: string;
    sync: string;
    outbox_pending: number;
    last_read_at: string | null;
    last_write_at: string | null;
    calls: number;
    failures: number;
    latency_ms: { p50: number; p95: number; max: number };
    budget_used_last_minute: number;
    budget_limit: number;
  };
  db: { size_mb: number; gross_rows: number; events_pending: number };
  archive: {
    /** Weekly tabs are written into the archive (GROSS_ARCHIVE_WRITE). */
    enabled: boolean;
    last_week: string | null;
    last_at: string | null;
    /** The archive is read into Gross history. */
    reading: boolean;
    weeks: number;
    first_week: string | null;
    last_read_week: string | null;
    read_at: string | null;
  };
}
