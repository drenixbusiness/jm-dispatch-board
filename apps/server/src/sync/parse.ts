/**
 * Parsing of Sheet values into typed records. Tolerant: bad rows are reported, not thrown.
 */
import {
  cleanText,
  normalizePhone,
  normalizeUnit,
  DAY_STATUSES,
  isValidDay,
  parseMiles,
  parseMoney,
  ROLES,
  SHIFT_TEAMS,
  STATUS_GROUPS,
  type Dispatcher,
  type Driver,
  type GrossDaily,
  type Role,
  type Shift,
  type ShiftTeam,
  type StatusGroup,
  type StatusRow,
  type Truck,
  type UserRecord,
} from '@jm/shared';
import type { CellValue } from '../sheets/client.js';
import {
  HEADERS,
  LEGACY_FIRST_DATA_ROW,
  LEGACY_TRUCK_ID_COL,
  NEW_COLUMNS,
  TODAY_COLS,
  todayKey,
  TRUCK_ID_RE,
  type TodayCol,
} from '../sheets/layout.js';

export type Grid = CellValue[][];

export function str(v: CellValue | null | undefined): string {
  if (v === null || v === undefined) return '';
  return String(v);
}

export function bool(v: CellValue | null | undefined, dflt = false): boolean {
  if (v === null || v === undefined || v === '') return dflt;
  if (typeof v === 'boolean') return v;
  return ['true', '1', 'yes', 'y'].includes(String(v).trim().toLowerCase());
}

export function num(v: CellValue | null | undefined, dflt = 0): number {
  if (v === null || v === undefined || v === '') return dflt;
  const n = typeof v === 'number' ? v : Number(String(v).trim());
  return Number.isFinite(n) ? n : dflt;
}

/** Turn a tab (first row = header) into records. Unknown header -> throws (setup problem). */
export function records(
  grid: Grid | undefined,
  header: readonly string[],
  optional: readonly string[] = [],
): Record<string, CellValue>[] {
  if (!grid || grid.length === 0) return [];
  const head = (grid[0] ?? []).map((h) => str(h).trim());
  const idx = header.map((h) => head.indexOf(h));
  const missing = header.filter((h, i) => idx[i] === -1 && !optional.includes(h));
  if (missing.length > 0) throw new Error(`Header missing columns: ${missing.join(', ')}`);
  const out: Record<string, CellValue>[] = [];
  for (let r = 1; r < grid.length; r++) {
    const row = grid[r] ?? [];
    if (row.every((c) => str(c).trim() === '')) continue;
    const rec: Record<string, CellValue> = {};
    header.forEach((h, i) => (rec[h] = idx[i] === -1 ? '' : (row[idx[i] as number] ?? '')));
    out.push(rec);
  }
  return out;
}

/** The active cell of a truck deleted from the Drivers page (an older server reads it as FALSE). */
export const TRUCK_DELETED = 'DELETED';

export const parseTrucks = (g: Grid | undefined): Truck[] =>
  records(g, HEADERS.Trucks)
    .filter((r) => TRUCK_ID_RE.test(str(r.truck_id).trim()))
    .map((r) => {
      const deleted = str(r.active).trim().toUpperCase() === TRUCK_DELETED;
      return {
        truck_id: str(r.truck_id).trim(),
        unit: normalizeUnit(str(r.unit)),
        eq: cleanText(str(r.eq)),
        dispatcher_id: cleanText(str(r.dispatcher_id)) || null,
        sort_order: num(r.sort_order),
        active: !deleted && bool(r.active, true),
        ...(deleted ? { deleted: true } : {}),
      };
    });

export const parseDrivers = (g: Grid | undefined): Driver[] =>
  records(g, HEADERS.Drivers, NEW_COLUMNS.Drivers)
    .filter((r) => str(r.driver_id).trim() !== '')
    .map((r) => ({
      driver_id: str(r.driver_id).trim(),
      name: cleanText(str(r.name)),
      phone: normalizePhone(str(r.phone)),
      truck_id: cleanText(str(r.truck_id)) || null,
      active: bool(r.active, true),
      notes: cleanText(str(r.notes)),
    }));

export const parseDispatchers = (g: Grid | undefined): Dispatcher[] =>
  records(g, HEADERS.Dispatchers)
    .filter((r) => str(r.dispatcher_id).trim() !== '')
    .map((r) => ({
      dispatcher_id: str(r.dispatcher_id).trim(),
      name: cleanText(str(r.name)),
      label: cleanText(str(r.label)),
      sort_order: num(r.sort_order),
      shift_id: cleanText(str(r.shift_id)) || null,
    }));

export const parseShifts = (g: Grid | undefined): Shift[] =>
  records(g, HEADERS.Shifts)
    .filter((r) => str(r.shift_id).trim() !== '')
    .map((r) => {
      const team = cleanText(str(r.team)).toLowerCase();
      return {
        shift_id: str(r.shift_id).trim(),
        name: cleanText(str(r.name)),
        team: ((SHIFT_TEAMS as readonly string[]).includes(team) ? team : 'dispatch') as ShiftTeam,
        members: cleanText(str(r.members)),
        start_local: cleanText(str(r.start_local)),
        end_local: cleanText(str(r.end_local)),
        days: cleanText(str(r.days)),
      };
    });

export const parseStatuses = (g: Grid | undefined): StatusRow[] =>
  records(g, HEADERS.Statuses)
    .filter((r) => str(r.code).trim() !== '')
    .map((r) => {
      const group = cleanText(str(r.group)).toUpperCase();
      return {
        code: cleanText(str(r.code)).toUpperCase(),
        hotkey: cleanText(str(r.hotkey)).toLowerCase(),
        color_name: cleanText(str(r.color_name)),
        group: ((STATUS_GROUPS as readonly string[]).includes(group)
          ? group
          : 'NONE') as StatusGroup,
        sort_order: num(r.sort_order),
        active: bool(r.active, true),
      };
    });

export const parseSettings = (g: Grid | undefined): Map<string, string> =>
  new Map(
    records(g, HEADERS.Settings)
      .filter((r) => str(r.setting_key).trim() !== '')
      .map((r) => [str(r.setting_key).trim(), str(r.setting_value).trim()]),
  );

/** "D1, D3" -> ["D1", "D3"] */
export function splitIds(v: string): string[] {
  return [
    ...new Set(
      v
        .split(/[,; \t\r\n]+/)
        .map((x) => x.trim())
        .filter(Boolean),
    ),
  ];
}

/** Gross_Daily rows (used to restore SQLite from the Sheet). Bad rows are skipped. */
export function parseGrossDaily(g: Grid | undefined): GrossDaily[] {
  const out: GrossDaily[] = [];
  for (const r of records(g, HEADERS.Gross_Daily, NEW_COLUMNS.Gross_Daily)) {
    const day = str(r.work_day).trim();
    const truck = str(r.truck_id).trim();
    if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(day) || !TRUCK_ID_RE.test(truck)) continue;
    const status = cleanText(str(r.day_status)).toUpperCase();
    const money = parseMoney(typeof r.amount === 'number' ? r.amount : str(r.amount));
    const amount = money.ok ? money.value : null;
    const miles = str(r.miles).trim() === '' ? null : num(r.miles, NaN);
    const deadhead = canonical('deadhead_miles', r.deadhead_miles);
    const loaded = canonical('loaded_miles', r.loaded_miles);
    out.push({
      work_day: day,
      truck_id: truck,
      amount,
      miles: miles === null || Number.isNaN(miles) ? null : Math.round(miles),
      day_status: (DAY_STATUSES as readonly string[]).includes(status)
        ? (status as GrossDaily['day_status'])
        : null,
      load_ref: cleanText(str(r.load_ref)),
      updated_by: cleanText(str(r.updated_by)) || 'sheet',
      updated_at: str(r.updated_at).trim(),
      dispatcher_id: cleanText(str(r.dispatcher_id)) || null,
      driver: cleanText(str(r.driver)),
      trailer_id: canonical('trailer_id', r.trailer_id) ?? '',
      deadhead_miles: deadhead ? Number(deadhead) : null,
      loaded_miles: deadhead && loaded ? Number(loaded) : null,
      pickup_date: canonical('pickup_date', r.pickup_date) || null,
      delivery_date: canonical('delivery_date', r.delivery_date) || null,
    });
  }
  return out;
}

export function parseUsers(g: Grid | undefined): { users: UserRecord[]; bad: string[] } {
  const users: UserRecord[] = [];
  const bad: string[] = [];
  const seen = new Set<string>();
  for (const r of records(g, HEADERS.Users, NEW_COLUMNS.Users)) {
    const username = str(r.username).trim().toLowerCase();
    const role = str(r.role).trim().toLowerCase();
    const hash = str(r.password_hash).trim();
    if (!/^[a-z0-9._-]{3,32}$/.test(username) || seen.has(username)) {
      bad.push(username || '(empty)');
      continue;
    }
    if (!(ROLES as readonly string[]).includes(role) || !hash.startsWith('$argon2id$')) {
      bad.push(username);
      continue;
    }
    seen.add(username);
    users.push({
      user_id: str(r.user_id).trim(),
      username,
      display_name: cleanText(str(r.display_name)) || username,
      password_hash: hash,
      role: role as Role,
      dispatcher_id: cleanText(str(r.dispatcher_id)) || null,
      dispatcher_ids: splitIds(str(r.dispatcher_ids)),
      active: bool(r.active, false),
      read_only: bool(r.read_only, false),
      must_change_password: bool(r.must_change_password, true),
      created_at: str(r.created_at),
      updated_at: str(r.updated_at),
    });
  }
  return { users, bad };
}

// ---------- Today ----------

export interface TodaySheetRow {
  row: number; // 1-based
  truck_id: string;
  /** Raw Today cells (FORMULA render). */
  cells: CellValue[];
}

export interface TodayParse {
  rows: TodaySheetRow[];
  invalid: { row: number; reason: string }[];
}

export function parseToday(grid: Grid, firstDataRow: number): TodayParse {
  const rows: TodaySheetRow[] = [];
  const invalid: { row: number; reason: string }[] = [];
  const seen = new Set<string>();
  // A sheet still in the earlier layout (key in A, trucks from row 5) is read from row 5.
  let start = firstDataRow;
  for (let i = LEGACY_FIRST_DATA_ROW - 1; i < firstDataRow - 1; i++)
    if (TRUCK_ID_RE.test(str(grid[i]?.[LEGACY_TRUCK_ID_COL]).trim())) {
      start = LEGACY_FIRST_DATA_ROW;
      break;
    }
  for (let i = start - 1; i < grid.length; i++) {
    const cells = grid[i] ?? [];
    const a = todayKey(cells as CellValue[]);
    const b = str(cells[TODAY_COLS.driver]).trim();
    const f = str(cells[TODAY_COLS.status]).trim();
    if (a === '') {
      // Group header / section rows have no key and no status.
      if (f !== '' && !b.startsWith('Main Disp')) invalid.push({ row: i + 1, reason: 'empty key' });
      continue;
    }
    if (!TRUCK_ID_RE.test(a)) {
      invalid.push({ row: i + 1, reason: `bad key "${a.slice(0, 20)}"` });
      continue;
    }
    if (seen.has(a)) {
      invalid.push({ row: i + 1, reason: `duplicate ${a}` });
      continue;
    }
    seen.add(a);
    rows.push({ row: i + 1, truck_id: a, cells });
  }
  return { rows, invalid };
}

/** Is this cell a formula a person typed (=HYPERLINK, =IMPORTXML, ...)? */
export function isFormula(v: CellValue | null | undefined): boolean {
  return typeof v === 'string' && v.startsWith('=');
}

/**
 * Canonical string of a working field, for comparison with synced_state.
 * Returns null for an invalid number or date.
 */
export function canonical(col: TodayCol, v: CellValue | null | undefined): string | null {
  if (col === 'total') {
    if (v === null || v === undefined || v === '') return '';
    const m = parseMoney(typeof v === 'number' ? v : String(v));
    if (!m.ok) return null;
    return m.value === null ? '' : String(m.value);
  }
  if (col === 'deadhead_miles' || col === 'loaded_miles') {
    const m = parseMiles(str(v));
    return m.ok ? String(m.value ?? '') : null;
  }
  if (col === 'pickup_date' || col === 'delivery_date') {
    const day = str(v).trim();
    return day === '' || isValidDay(day) ? day : null;
  }
  if (col === 'status') return cleanText(str(v)).toUpperCase();
  return cleanText(str(v));
}
