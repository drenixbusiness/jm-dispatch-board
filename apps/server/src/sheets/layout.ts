/**
 * Spreadsheet layout: tab names, technical headers, Today columns (brief section 6.2).
 */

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
  Drivers: ['driver_id', 'name', 'phone', 'truck_id', 'active'],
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
  Gross_Daily: ['dispatcher_id', 'driver'],
};

/** Today columns. Index is 0-based (A = 0). */
export const TODAY_COLS = {
  truck_id: 0, // A, hidden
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
  // O unused
  version: 15, // P, hidden
  updated_by: 16, // Q, hidden
  updated_at_utc: 17, // R, hidden
} as const;
export type TodayCol = keyof typeof TODAY_COLS;
export const TODAY_WIDTH = 18; // A..R

/** Fields that people may edit by hand in SHEET mode. */
export const TODAY_WORKING_COLS = [
  'status',
  'load',
  'eta_raw',
  'origin',
  'destination',
  'total',
  'notes',
] as const;

export const TODAY_HEADER_ROW = 4; // 1-based
export const TODAY_FIRST_DATA_ROW = 5;
export const TODAY_MAX_ROW = 400;

export const TODAY_HEADER_LABELS: string[] = [
  'truck_id',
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
  '',
  'version',
  'updated_by',
  'updated_at_utc',
];

export const TRUCK_ID_RE = /^T\d{3,}$/;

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
