/**
 * Spreadsheet layout: tab names, technical headers, Today columns (brief section 6.2).
 */
import { LOAD_DETAIL_FIELDS, WORKING_FIELDS } from '@jm/shared';

export const TABS = {
  today: 'Today',
  yesterday: 'Yesterday',
  gross: 'Gross',
  validation: 'validation',
  trucks: 'Trucks',
  drivers: 'Drivers',
  dispatchers: 'Dispatchers',
  shifts: 'Shifts',
  statuses: 'Statuses',
  settings: 'Settings',
  events: 'Events',
  snapshots: 'Snapshots',
  grossDaily: 'Gross_Daily',
  users: 'Users',
  /** Optional, hidden: a copy of the original sheet's Today, the source of the look (import-style). */
  todayStyle: 'Today style',
} as const;

/** Tab order in the Board spreadsheet. */
export const BOARD_TAB_ORDER = [
  TABS.today,
  TABS.yesterday,
  TABS.gross,
  TABS.validation,
  TABS.trucks,
  TABS.drivers,
  TABS.dispatchers,
  TABS.shifts,
  TABS.statuses,
  TABS.settings,
  TABS.events,
  TABS.snapshots,
  TABS.grossDaily,
] as const;

export const TECHNICAL_TABS = BOARD_TAB_ORDER.slice(4);

export const HEADERS = {
  Trucks: ['truck_id', 'unit', 'eq', 'dispatcher_id', 'sort_order', 'active'],
  Drivers: ['driver_id', 'name', 'phone', 'truck_id', 'active', 'notes'],
  Dispatchers: ['dispatcher_id', 'name', 'label', 'sort_order', 'shift_id'],
  Shifts: ['shift_id', 'name', 'team', 'members', 'start_local', 'end_local', 'days'],
  Statuses: ['code', 'hotkey', 'color_name', 'group', 'sort_order', 'active'],
  Settings: ['setting_key', 'setting_value', 'updated_by', 'updated_at'],
  Events: [
    'event_id',
    'request_id',
    'at_utc',
    'at_central',
    'changed_by',
    'entity_type',
    'entity_id',
    'field_name',
    'old_value',
    'new_value',
    'source',
    'version',
  ],
  Snapshots: ['snap_day', 'truck_id', 'status', 'row_json', 'taken_late'],
  Gross_Daily: [
    'work_day',
    'truck_id',
    'amount',
    'miles',
    'day_status',
    'load_ref',
    'updated_by',
    'updated_at',
    'dispatcher_id',
    'driver',
    ...LOAD_DETAIL_FIELDS,
  ],
  Users: [
    'user_id',
    'username',
    'display_name',
    'password_hash',
    'role',
    'dispatcher_id',
    'active',
    'must_change_password',
    'created_at',
    'updated_at',
    'dispatcher_ids',
    'read_only',
  ],
  Logs: [
    'at_central',
    'at_tashkent',
    'level',
    'code',
    'actor',
    'action',
    'request_id',
    'message',
    'detail',
  ],
} as const;

/**
 * Columns added after the first release. Older sheets may not have them yet: parsing treats them
 * as empty and setup-sheets appends them to the header.
 */
export const NEW_COLUMNS: Partial<Record<keyof typeof HEADERS, readonly string[]>> = {
  Users: ['dispatcher_ids', 'read_only'],
  // Added on the first driver save (SheetOps.upsertRow extends the header) or by setup-sheets.
  Drivers: ['notes'],
  Gross_Daily: ['dispatcher_id', 'driver', ...LOAD_DETAIL_FIELDS],
};

/**
 * Today columns. Index is 0-based (A = 0). The layout is the dispatch team's original sheet:
 * A is the narrow teal strip, B..N the original columns, O..R hidden, S..W load details.
 */
export const TODAY_COLS = {
  // A: teal strip, empty
  driver: 1, // B
  unit: 2, // C
  eq: 3, // D
  phone: 4, // E
  status: 5, // F
  load: 6, // G
  eta_raw: 7, // H
  origin: 8, // I
  destination: 9, // J
  total: 10, // K
  plan_reach: 11, // L
  notes: 12, // M
  dispatch: 13, // N
  truck_id: 14, // O, hidden
  version: 15, // P, hidden
  updated_by: 16, // Q, hidden
  updated_at_utc: 17, // R, hidden
  trailer_id: 18, // S
  deadhead_miles: 19, // T
  loaded_miles: 20, // U
  pickup_date: 21, // V
  delivery_date: 22, // W
} as const;
export type TodayCol = keyof typeof TODAY_COLS;
export const TODAY_WIDTH = 23; // A..W
/** Before layout v2 the truck_id was in column A. Still read, so a running sheet keeps working. */
export const LEGACY_TRUCK_ID_COL = 0;
/** ...and the trucks started at row 5. */
export const LEGACY_FIRST_DATA_ROW = 5;
/** Version of the Today / Yesterday look. A new value makes the server re-apply it once. */
export const SHEET_LAYOUT_VERSION = 'today-v4';

/** Fields that people may edit by hand in SHEET mode. */
export const TODAY_WORKING_COLS = WORKING_FIELDS;

/** Rows 1-11: company and counters (teal block). Row 12: column titles. Trucks from row 13. */
export const TODAY_HEADER_ROW = 12; // 1-based
export const TODAY_FIRST_DATA_ROW = 13;
export const TODAY_MAX_ROW = 400;

export const TODAY_HEADER_LABELS: string[] = [
  '',
  'Driver',
  'Unit',
  'EQ',
  'Phone Number',
  'Status',
  'Load',
  'ETA',
  'Origin',
  'Destination',
  'Total',
  'Plan Reach',
  'Notes',
  'Dispatch',
  'truck_id',
  'version',
  'updated_by',
  'updated_at_utc',
  'Trailer ID',
  'Deadhead Miles',
  'Loaded Miles',
  'LOT PU date',
  'LOT Del date',
];

export const TRUCK_ID_RE = /^T\d{3,}$/;

/** The truck_id of a Today row: column O, or column A in a sheet of the earlier layout. */
export function todayKey(cells: readonly (CellValueLike | null | undefined)[]): string {
  const k = String(cells[TODAY_COLS.truck_id] ?? '').trim();
  if (k !== '') return k;
  const legacy = String(cells[LEGACY_TRUCK_ID_COL] ?? '').trim();
  return TRUCK_ID_RE.test(legacy) ? legacy : '';
}
type CellValueLike = string | number | boolean;

/** A Today/Yesterday grid still in the earlier layout: a truck key in column A (now an empty strip). */
export function isLegacyLayout(
  grid: readonly (readonly (CellValueLike | null | undefined)[])[],
): boolean {
  return grid.some((r) => TRUCK_ID_RE.test(String(r[LEGACY_TRUCK_ID_COL] ?? '').trim()));
}

export function colLetter(index: number): string {
  let n = index + 1;
  let s = '';
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

/** Quote a tab name for A1 notation. */
export function q(tab: string): string {
  return `'${tab.replace(/'/g, "''")}'`;
}

export function logsTabName(day: string): string {
  return `Logs_${day.slice(0, 7)}`;
}

export function eventsArchiveName(month: string): string {
  return `Events_${month}`;
}
