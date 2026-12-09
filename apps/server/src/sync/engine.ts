/**
 * Sync engine: the Sheets reader, the outbox writer and Today layout rebuilds.
 *
 * - Reader (every 60 s): one batchGet of the Board tabs + one of Users. Validates rows,
 *   ingests manual edits (source=SHEET), applies the mode cell, refreshes the row map.
 * - Writer (every 2 s when there is work): one spreadsheets.batchUpdate per flush with the
 *   coalesced Today cells, Gross_Daily rows and appended Events rows. Max 30 writes/min.
 * - Never writes in SHEET mode, and never before the first successful read after startup.
 * - Reads, flushes and rebuilds run under one lock, so they never interleave.
 */
import {
  businessDay,
  checkLoadDetails,
  formatPhone,
  joinDrivers,
  logTimes,
  LOAD_DETAIL_FIELDS,
  parseEta,
  parseMoney,
  type EventRow,
  type SyncStatus,
  type TruckRow,
  type UserRecord,
} from '@jm/shared';
import { randomUUID } from 'node:crypto';
import type { DB } from '../db.js';
import { getMeta, setMeta } from '../db.js';
import type { Alerts } from '../core/alerts.js';
import type { EventBus } from '../core/bus.js';
import { Mutex } from '../core/mutex.js';
import type { OpsLog } from '../core/opslog.js';
import { BoardState } from '../core/state.js';
import {
  classifyError,
  errorStatus,
  withTimeout,
  type CellValue,
  type Schema$CellData,
  type Schema$Request,
  type SheetsClient,
} from '../sheets/client.js';
import {
  HEADERS,
  LEGACY_FIRST_DATA_ROW,
  LEGACY_TRUCK_ID_COL,
  q,
  SHEET_LAYOUT_VERSION,
  TABS,
  TODAY_COLS,
  TODAY_FIRST_DATA_ROW,
  TODAY_HEADER_LABELS,
  TODAY_HEADER_ROW,
  TODAY_MAX_ROW,
  TODAY_WIDTH,
  TODAY_WORKING_COLS,
  TRUCK_ID_RE,
  colLetter,
  isLegacyLayout,
  type TodayCol,
} from '../sheets/layout.js';
import {
  ACTIVE_FORMULA,
  groupTitle,
  headerBlock,
  rowLayout,
  staticLayout,
  statusList,
  statusValidation,
  toCellData,
  fx,
  type Company,
  type GridCell,
  type TabInfo,
} from '../sheets/today-style.js';
import type { WriteBudget } from './budget.js';
import {
  bumpAttempts,
  enqueue,
  getSynced,
  markQuarantined,
  markSuperseded,
  markWritten,
  oldestPendingAt,
  pendingCount,
  pendingForCell,
  pendingItems,
  setSynced,
  type OutboxItem,
} from './outbox.js';
import {
  canonical,
  isFormula,
  parseDispatchers,
  parseDrivers,
  parseSettings,
  parseShifts,
  parseStatuses,
  parseToday,
  parseGrossDaily,
  parseTrucks,
  parseUsers,
  str,
  type Grid,
} from './parse.js';

export const BACKOFF_S = [2, 4, 8, 16, 32, 60];
const DEGRADE_AFTER = 3;

export interface SheetIds {
  board: string;
  users: string;
  logs: string;
  /** The Gross archive spreadsheet (a tab per week), read into Gross history. Undefined: off. */
  archive?: string;
  /** Also write a tab per finished week there (GROSS_ARCHIVE_WRITE). Off by default. */
  archiveWrite?: boolean;
  /** The Save board spreadsheet (a tab per dispatcher group). Undefined: rows stay in SQLite. */
  save?: string;
}

export interface SyncDeps {
  db: DB;
  client: SheetsClient;
  ids: SheetIds;
  state: BoardState;
  bus: EventBus;
  alerts: Alerts;
  log: OpsLog;
  budget: WriteBudget;
  now?: () => Date;
  timeoutMs?: number;
  random?: () => number;
}

export type FlushResult = 'idle' | 'disabled' | 'backoff' | 'budget' | 'ok' | 'error';

/** Persist one row of last-known state (called inside transactions). */
export function saveRow(db: DB, row: TruckRow): void {
  db.prepare(
    `INSERT INTO trucks_state(truck_id, row_json, version) VALUES(?,?,?)
     ON CONFLICT(truck_id) DO UPDATE SET row_json = excluded.row_json, version = excluded.version`,
  ).run(row.truck_id, JSON.stringify(row), row.version);
}

export function makeEvent(
  p: Omit<EventRow, 'event_id' | 'at_utc' | 'at_central'> & { at?: Date },
): EventRow {
  const at = p.at ?? new Date();
  const { at: _at, ...rest } = p;
  return {
    event_id: randomUUID(),
    at_utc: at.toISOString(),
    at_central: logTimes(at).central,
    ...rest,
  };
}

/** Value written to the Sheet for a working/meta field of a row. */
export function cellValueOf(row: TruckRow, col: TodayCol): CellValue | null {
  switch (col) {
    case 'total':
      return row.total;
    case 'deadhead_miles':
    case 'loaded_miles':
      return row[col] ?? null;
    case 'version':
      return row.version;
    default: {
      const v = (row as unknown as Record<string, unknown>)[col];
      return v === null || v === undefined ? '' : String(v);
    }
  }
}

export function canonicalOf(row: TruckRow, col: TodayCol): string {
  return canonical(col, cellValueOf(row, col)) ?? '';
}

function cellData(v: CellValue | null): Schema$CellData {
  if (v === null || v === '') return {};
  if (typeof v === 'number') return { userEnteredValue: { numberValue: v } };
  if (typeof v === 'boolean') return { userEnteredValue: { boolValue: v } };
  // stringValue is never parsed as a formula: no formula injection.
  return { userEnteredValue: { stringValue: v } };
}

function eventRow(e: EventRow): CellValue[] {
  return [
    e.event_id,
    e.request_id,
    e.at_utc,
    e.at_central,
    e.changed_by,
    e.entity_type,
    e.entity_id,
    e.field_name,
    e.old_value,
    e.new_value,
    e.source,
    e.version,
  ];
}

export class SyncEngine {
  readonly lock = new Mutex();
  readonly db: DB;
  readonly client: SheetsClient;
  readonly ids: SheetIds;
  readonly state: BoardState;
  readonly bus: EventBus;
  readonly alerts: Alerts;
  readonly log: OpsLog;
  readonly budget: WriteBudget;
  private readonly now: () => Date;
  private readonly timeoutMs: number;
  private readonly random: () => number;

  /** truck_id -> 1-based row on Today, from the last read. */
  rowMap = new Map<string, number>();
  rowMapCheckedAt = 0;
  /** `${work_day}|${truck_id}` -> 1-based row on Gross_Daily. */
  grossRowMap = new Map<string, number>();
  grossRowMapFresh = false;
  sheetIds = new Map<string, number>();
  ready = false;
  needsRebuild = false;
  lastReadAt: string | null = null;
  lastWriteAt: string | null = null;
  failures = 0;
  nextAttemptAt = 0;
  eventsRowEstimate: number | null = null;
  stopped = false;
  private timers: NodeJS.Timeout[] = [];
  /** Hooks set by the app (snapshot, gross render, users changed). */
  onAfterRead: (() => Promise<void>) | null = null;

  constructor(d: SyncDeps) {
    this.db = d.db;
    this.client = d.client;
    this.ids = d.ids;
    this.state = d.state;
    this.bus = d.bus;
    this.alerts = d.alerts;
    this.log = d.log;
    this.budget = d.budget;
    this.now = d.now ?? (() => new Date());
    this.timeoutMs = d.timeoutMs ?? 30_000;
    this.random = d.random ?? Math.random;
    const est = getMeta(this.db, 'events_rows');
    this.eventsRowEstimate = est ? Number(est) : null;
    // A release with a new Today look: rebuild (and restyle) as soon as the writer may write.
    if (getMeta(this.db, 'sheet_layout') !== SHEET_LAYOUT_VERSION) this.needsRebuild = true;
  }

  /** Size and conditional format count of each Board tab (for the one-time layout reset). */
  private async tabInfo(): Promise<Map<string, TabInfo>> {
    const res = await this.call(
      this.client.spreadsheets.get({
        spreadsheetId: this.ids.board,
        fields:
          'sheets(properties(sheetId,title,gridProperties(rowCount,columnCount)),conditionalFormats(ranges(sheetId)))',
      }),
      'layout info',
    );
    const out = new Map<string, TabInfo>();
    for (const s of res.data.sheets ?? []) {
      const p = s.properties;
      if (!p?.title || p.sheetId === undefined || p.sheetId === null) continue;
      out.set(p.title, {
        sheetId: p.sheetId,
        cfCount: (s.conditionalFormats ?? []).length,
        rowCount: p.gridProperties?.rowCount ?? 0,
        columnCount: p.gridProperties?.columnCount ?? 0,
      });
    }
    return out;
  }

  // ------------------------------------------------------------------ status

  syncStatus(): SyncStatus {
    const pending = pendingCount(this.db);
    const oldest = oldestPendingAt(this.db);
    let state: SyncStatus['state'] = 'synced';
    if (this.state.degraded) state = 'offline';
    else if (oldest && this.now().getTime() - Date.parse(oldest) > 60_000) state = 'delayed';
    else if (pending > 0) state = 'syncing';
    return { state, pending, last_read_at: this.lastReadAt, last_write_at: this.lastWriteAt };
  }

  private publishSync(): void {
    this.bus.publish('sync.status', this.syncStatus());
  }

  /** Load last-known state from SQLite (startup, before Google answers). */
  loadLocalState(): number {
    const rows = this.db.prepare('SELECT row_json FROM trucks_state').all() as {
      row_json: string;
    }[];
    this.state.rows.clear();
    for (const r of rows) {
      const row = JSON.parse(r.row_json) as TruckRow;
      this.state.rows.set(row.truck_id, row);
    }
    const mode = getMeta(this.db, 'mode_setting');
    if (mode === 'SHEET' || mode === 'NORMAL') this.state.modeSetting = mode;
    return rows.length;
  }

  // ------------------------------------------------------------------ helpers

  private async call<T>(p: Promise<T>, what: string): Promise<T> {
    return withTimeout(p, this.timeoutMs, what);
  }

  private onGoogleSuccess(): void {
    this.failures = 0;
    this.nextAttemptAt = 0;
    if (this.state.degraded) {
      this.state.degraded = false;
      this.alerts.resolve('SYNC-002');
      this.log.info(
        'sync.recovered',
        "Google Sheets yana ishlayapti: DEGRADED rejimdan chiqildi, navbatdagi o'zgarishlar yozilmoqda.",
        {
          upload: true,
        },
      );
      this.bus.publish('mode', { mode: this.state.mode });
    }
  }

  private onGoogleFailure(err: unknown, action: string, actionUz: string): void {
    const kind = classifyError(err);
    this.failures++;
    const base = BACKOFF_S[Math.min(this.failures - 1, BACKOFF_S.length - 1)] as number;
    const delayMs = base * 1000 + Math.floor(this.random() * 1000);
    this.nextAttemptAt = this.now().getTime() + delayMs;
    const status = errorStatus(err);
    const what = kind === 'timeout' ? 'javob bermadi (30 s timeout)' : `${status ?? kind} qaytardi`;
    this.log.warn(
      'SYNC-003',
      action,
      `${actionUz} amaldan keyin: Sheets ${what}, ${Math.round(delayMs / 1000)} soniyadan keyin qayta uriniladi`,
      { detail: err instanceof Error ? err.message : String(err) },
    );
    if (kind !== 'quota' && this.failures >= DEGRADE_AFTER && !this.state.degraded) {
      this.state.degraded = true;
      this.alerts.raise('SYNC-002', `${action}: ${kind} x${this.failures}`);
      this.log.error(
        'SYNC-002',
        action,
        `Google Sheets ${this.failures} marta ketma-ket ishlamadi (${kind}): DEGRADED rejim. Board ishlashda davom etadi, o'zgarishlar outboxda saqlanadi.`,
        { upload: true },
      );
      this.bus.publish('mode', { mode: this.state.mode });
    }
    this.publishSync();
  }

  async loadSheetIds(): Promise<void> {
    const res = await this.call(
      this.client.spreadsheets.get({ spreadsheetId: this.ids.board, fields: 'sheets.properties' }),
      'get sheet ids',
    );
    this.sheetIds.clear();
    for (const s of res.data.sheets ?? []) {
      const p = s.properties;
      if (p?.title && p.sheetId !== undefined && p.sheetId !== null)
        this.sheetIds.set(p.title, p.sheetId);
    }
  }

  private sheetId(title: string): number {
    const id = this.sheetIds.get(title);
    if (id === undefined) throw new Error(`Tab not found: ${title}`);
    return id;
  }

  // ------------------------------------------------------------------ reader

  /** One reader cycle. Returns true on success. */
  async readOnce(): Promise<boolean> {
    return this.lock.run(() => this.readUnlocked());
  }

  private async readUnlocked(): Promise<boolean> {
    let board: Grid[];
    let usersGrid: Grid;
    try {
      if (this.sheetIds.size === 0) await this.loadSheetIds();
      const res = await this.call(
        this.client.spreadsheets.values.batchGet({
          spreadsheetId: this.ids.board,
          ranges: [
            `${q(TABS.today)}!1:${TODAY_MAX_ROW}`,
            q(TABS.statuses),
            q(TABS.trucks),
            q(TABS.drivers),
            q(TABS.dispatchers),
            q(TABS.shifts),
            q(TABS.settings),
          ],
          valueRenderOption: 'FORMULA',
        }),
        'read board',
      );
      board = (res.data.valueRanges ?? []).map((v) => (v.values ?? []) as Grid);
      const u = await this.call(
        this.client.spreadsheets.values.batchGet({
          spreadsheetId: this.ids.users,
          ranges: [q(TABS.users)],
          valueRenderOption: 'FORMULA',
        }),
        'read users',
      );
      usersGrid = (u.data.valueRanges?.[0]?.values ?? []) as Grid;
    } catch (err) {
      this.onGoogleFailure(err, 'sheets.read', "Sheetni o'qish (reader, har 60 soniyada)");
      return false;
    }
    this.onGoogleSuccess();
    try {
      this.ingest(board, usersGrid);
    } catch (err) {
      this.log.error(
        'SYS-001',
        'sheets.read',
        "Sheetdan o'qilgan ma'lumotni qayta ishlashda xato",
        {
          detail: err,
        },
      );
      return false;
    }
    const firstRead = !this.ready;
    this.ready = true;
    this.lastReadAt = this.now().toISOString();
    if (firstRead) {
      this.log.info(
        'sync.first_read',
        `Birinchi o'qish muvaffaqiyatli: ${this.state.rows.size} ta mashina, ${this.state.users.size} ta foydalanuvchi, rejim ${this.state.mode}. Writer yoqildi.`,
        { upload: true },
      );
    }
    this.publishSync();
    return true;
  }

  private ingest(board: Grid[], usersGrid: Grid): void {
    const [today = [], statuses, trucks, drivers, dispatchers, shifts, settings] = board;
    const st = this.state;

    // Reference data
    const parsedStatuses = parseStatuses(statuses);
    if (parsedStatuses.length > 0) st.ref.statuses = parsedStatuses;
    else
      this.log.warn(
        'SYS-004',
        'sheets.read',
        "Statuses varag'i bo'sh yoki o'qilmadi: standart 17 ta status ishlatildi.",
      );
    st.ref.trucks = parseTrucks(trucks);
    st.ref.drivers = parseDrivers(drivers);
    st.ref.dispatchers = parseDispatchers(dispatchers);
    st.ref.shifts = parseShifts(shifts);
    const s = parseSettings(settings);
    for (const [k, v] of s) st.ref.settings.set(k, v);
    const pr = Number(st.setting('plan_reach'));
    if (!Number.isFinite(pr)) {
      this.log.warn(
        'SYS-004',
        'sheets.read',
        'Settings.plan_reach raqam emas: standart 8000 ishlatildi.',
      );
      st.ref.settings.set('plan_reach', '8000');
    }

    // Users
    const { users, bad } = parseUsers(usersGrid);
    if (bad.length > 0) {
      this.log.warn(
        'SYNC-007',
        'sheets.read',
        `Users varag'ida ${bad.length} ta noto'g'ri qator e'tiborsiz qoldirildi.`,
        {
          detail: bad.slice(0, 20),
        },
      );
    }
    const map = new Map<string, UserRecord>();
    for (const u of users) map.set(u.username, u);
    st.users = map;

    // Mode
    this.applyModeSetting(s.get('mode'));

    // Today
    this.ingestToday(today);
  }

  applyModeSetting(raw: string | undefined): void {
    const v = (raw ?? '').trim().toUpperCase();
    let next: 'NORMAL' | 'SHEET';
    if (v === 'SHEET' || v === 'NORMAL') next = v;
    else {
      this.log.warn(
        'SYS-004',
        'sheets.read',
        `Settings.mode qiymati noto'g'ri ("${v.slice(0, 20)}"): NORMAL deb olindi.`,
      );
      next = 'NORMAL';
    }
    if (next !== this.state.modeSetting) {
      const prev = this.state.mode;
      this.state.modeSetting = next;
      setMeta(this.db, 'mode_setting', next);
      this.log.info(
        'mode.change',
        next === 'SHEET'
          ? "Rejim SHEET ga o'zgardi: board faqat o'qish uchun, writer to'xtatildi, Sheetdagi qo'lda o'zgarishlar qabul qilinadi."
          : "Rejim NORMAL ga qaytdi: avval Sheet o'qildi, endi writer yana yozadi.",
        { upload: true, detail: { from: prev, to: this.state.mode } },
      );
      this.bus.publish('mode', { mode: this.state.mode });
    }
  }

  /**
   * Truck keys in column A while this layout counts as applied: an older release wrote the tab
   * again (after a rollback, say). Apply this layout once more on the next rebuild.
   */
  private noteLegacyLayout(grid: readonly (readonly (CellValue | null | undefined)[])[]): void {
    if (getMeta(this.db, 'sheet_layout') !== SHEET_LAYOUT_VERSION || !isLegacyLayout(grid)) return;
    setMeta(this.db, 'sheet_layout', '');
    this.needsRebuild = true;
  }

  private ingestToday(grid: Grid): void {
    this.noteLegacyLayout(grid);
    const st = this.state;
    const trucksById = new Map(st.ref.trucks.filter((t) => t.active).map((t) => [t.truck_id, t]));
    const { rows, invalid } = parseToday(grid, TODAY_FIRST_DATA_ROW);
    const hasLoadColumns =
      grid[TODAY_HEADER_ROW - 1]?.[TODAY_COLS.trailer_id] ===
      TODAY_HEADER_LABELS[TODAY_COLS.trailer_id];
    for (const bad of invalid) {
      this.alerts.raise(
        'SYNC-007',
        `Today row ${bad.row}: ${bad.reason}`,
        `SYNC-007:today:${bad.row}:${bad.reason}`,
      );
      this.log.warn(
        'SYNC-007',
        'sheets.read',
        `Today varag'ida ${bad.row}-qator noto'g'ri (${bad.reason}) va e'tiborsiz qoldirildi.`,
      );
    }

    // Row map + drift detection
    const newMap = new Map<string, number>();
    for (const r of rows) newMap.set(r.truck_id, r.row);
    this.updateRowMap(newMap);

    const firstLoad = st.rows.size === 0;
    const now = this.now();
    const seen = new Set<string>();

    for (const r of rows) {
      const truck = trucksById.get(r.truck_id);
      if (!truck) {
        this.alerts.raise(
          'SYNC-007',
          `Today row ${r.row}: ${r.truck_id} is not an active truck`,
          `SYNC-007:unknown:${r.truck_id}`,
        );
        this.log.warn(
          'SYNC-007',
          'sheets.read',
          `Today ${r.row}-qator: ${r.truck_id} Trucks ro'yxatida yo'q yoki arxivlangan, e'tiborsiz qoldirildi.`,
        );
        continue;
      }
      const statusCell = canonical('status', r.cells[TODAY_COLS.status]) ?? '';
      if (statusCell !== '' && !st.isActiveStatus(statusCell)) {
        this.alerts.raise(
          'SYNC-007',
          `Today row ${r.row}: unknown status "${statusCell.slice(0, 30)}"`,
          `SYNC-007:status:${r.truck_id}:${statusCell}`,
        );
        this.log.warn(
          'SYNC-007',
          'sheets.read',
          `Today ${r.row}-qator (${r.truck_id}): status "${statusCell.slice(0, 30)}" Statuses ro'yxatida yo'q, qator e'tiborsiz qoldirildi.`,
        );
        seen.add(r.truck_id);
        continue;
      }
      seen.add(r.truck_id);
      const existing = st.rows.get(r.truck_id);
      if (!existing || firstLoad) {
        const cells = hasLoadColumns ? r.cells : r.cells.slice(0, TODAY_COLS.trailer_id);
        this.adoptRowFromSheet(r.truck_id, cells, truck.dispatcher_id, truck.sort_order);
        continue;
      }
      this.detectManualEdits(existing, r.cells, now, hasLoadColumns);
    }

    // Identity fields always come from Trucks/Drivers
    this.refreshIdentity();

    // Active trucks missing on Today, or rows for archived trucks
    for (const t of trucksById.values()) {
      if (!seen.has(t.truck_id)) {
        if (!st.rows.has(t.truck_id)) this.createRow(t.truck_id);
        this.needsRebuild = true;
      }
    }
    for (const id of [...st.rows.keys()]) {
      if (!trucksById.has(id)) {
        st.rows.delete(id);
        this.db.prepare('DELETE FROM trucks_state WHERE truck_id = ?').run(id);
        this.needsRebuild = true;
      }
    }
  }

  private updateRowMap(newMap: Map<string, number>): void {
    if (this.rowMap.size > 0) {
      const moved: string[] = [];
      for (const [id, row] of newMap) {
        const old = this.rowMap.get(id);
        if (old !== undefined && old !== row) moved.push(`${id}:${old}->${row}`);
      }
      if (moved.length > 0) {
        this.log.warn(
          'SYNC-008',
          'sheets.rowmap',
          `Today varag'ida ${moved.length} ta qator joyi siljigan, xarita tuzatildi.`,
          {
            detail: moved.slice(0, 20),
          },
        );
      }
    }
    this.rowMap = newMap;
    this.rowMapCheckedAt = this.now().getTime();
  }

  /** First load or lost SQLite: the Sheet is the truth for this row. */
  private adoptRowFromSheet(
    id: string,
    cells: CellValue[],
    dispatcher: string | null,
    sort: number,
  ): void {
    const get = (c: TodayCol) => cells[TODAY_COLS[c]];
    const totalCanon = canonical('total', get('total'));
    const etaRaw = canonical('eta_raw', get('eta_raw')) ?? '';
    const eta = parseEta(etaRaw, this.now());
    const prev = this.state.rows.get(id);
    const deadhead = canonical('deadhead_miles', get('deadhead_miles'));
    const loaded = canonical('loaded_miles', get('loaded_miles'));
    const pickup = canonical('pickup_date', get('pickup_date')) || null;
    const delivery = canonical('delivery_date', get('delivery_date')) || null;
    const row: TruckRow = {
      truck_id: id,
      driver: '',
      unit: '',
      eq: '',
      phone: '',
      status: canonical('status', get('status')) || 'UPCOMING',
      load: canonical('load', get('load')) ?? '',
      trailer_id: canonical('trailer_id', get('trailer_id')) ?? '',
      deadhead_miles: deadhead ? Number(deadhead) : null,
      loaded_miles: deadhead && loaded ? Number(loaded) : null,
      pickup_date: pickup,
      delivery_date: pickup && delivery && delivery < pickup ? null : delivery,
      eta_raw: etaRaw,
      eta_utc: eta.eta_utc,
      eta_stop: eta.eta_stop,
      origin: canonical('origin', get('origin')) ?? '',
      destination: canonical('destination', get('destination')) ?? '',
      total: totalCanon ? Number(totalCanon) : null,
      notes: canonical('notes', get('notes')) ?? '',
      dispatcher_id: dispatcher,
      sort_order: sort,
      version: Math.max(Number(get('version')) || 0, prev?.version ?? 0),
      updated_by: str(get('updated_by')) || 'sheet',
      updated_at_utc: str(get('updated_at_utc')) || this.now().toISOString(),
    };
    this.state.rows.set(id, row);
    this.db.transaction(() => {
      saveRow(this.db, row);
      for (const c of TODAY_WORKING_COLS) setSynced(this.db, id, c, canonicalOf(row, c));
    })();
  }

  private createRow(id: string): void {
    const t = this.state.ref.trucks.find((x) => x.truck_id === id);
    const row: TruckRow = {
      truck_id: id,
      driver: '',
      unit: t?.unit ?? '',
      eq: t?.eq ?? '',
      phone: '',
      // A new truck with a dispatcher starts as RE-UPDATE (needs an update); without one, UPCOMING.
      status: t?.dispatcher_id ? 'RE-UPDATE' : 'UPCOMING',
      load: '',
      eta_raw: '',
      eta_utc: null,
      eta_stop: null,
      origin: '',
      destination: '',
      total: null,
      notes: '',
      dispatcher_id: t?.dispatcher_id ?? null,
      sort_order: t?.sort_order ?? 0,
      version: 0,
      updated_by: 'system',
      updated_at_utc: this.now().toISOString(),
    };
    this.state.rows.set(id, row);
    saveRow(this.db, row);
  }

  /** Copy identity fields (driver, unit, eq, phone, dispatcher) from Trucks/Drivers onto rows. */
  refreshIdentity(): void {
    const st = this.state;
    const driversByTruck = new Map<string, { names: string[]; phone: string }>();
    for (const d of st.ref.drivers) {
      if (!d.active || !d.truck_id) continue;
      const e = driversByTruck.get(d.truck_id) ?? { names: [], phone: '' };
      e.names.push(d.name);
      if (!e.phone && d.phone) e.phone = d.phone;
      driversByTruck.set(d.truck_id, e);
    }
    let changed = false;
    for (const t of st.ref.trucks) {
      const row = st.rows.get(t.truck_id);
      if (!row) continue;
      const d = driversByTruck.get(t.truck_id);
      const next = {
        driver: joinDrivers(d?.names ?? []),
        phone: d?.phone ?? '',
        unit: t.unit,
        eq: t.eq,
        dispatcher_id: t.dispatcher_id,
        sort_order: t.sort_order,
      };
      if (
        row.driver !== next.driver ||
        row.phone !== next.phone ||
        row.unit !== next.unit ||
        row.eq !== next.eq ||
        row.dispatcher_id !== next.dispatcher_id ||
        row.sort_order !== next.sort_order
      ) {
        Object.assign(row, next);
        saveRow(this.db, row);
        changed = true;
      }
    }
    if (changed) this.bus.publish('ref.updated', { what: 'identity' });
  }

  /**
   * Compare working cells with synced_state. A difference the board did not make is a
   * manual edit: accept it (source=SHEET). If a board change for the same cell is still
   * pending, the Sheet wins and the pending change is dropped.
   */
  private detectManualEdits(
    row: TruckRow,
    cells: CellValue[],
    now: Date,
    hasLoadColumns: boolean,
  ): void {
    let changes: { col: TodayCol; old: string; next: string; formula: boolean }[] = [];
    const next = { ...row };
    for (const col of TODAY_WORKING_COLS) {
      if (!hasLoadColumns && TODAY_COLS[col] >= TODAY_COLS.trailer_id) continue;
      const raw = cells[TODAY_COLS[col]];
      const sheetVal = canonical(col, raw);
      const synced = getSynced(this.db, row.truck_id, col) ?? canonicalOf(row, col);
      if (sheetVal === null) {
        if (str(raw) !== '' && synced !== str(raw)) {
          this.alerts.raise(
            'SYNC-007',
            `${row.truck_id} ${col}: invalid value "${str(raw).slice(0, 30)}"`,
            `SYNC-007:val:${row.truck_id}:${col}`,
          );
          this.log.warn(
            'SYNC-007',
            'sheets.read',
            `${row.truck_id} uchun ${col} qiymati noto'g'ri ("${str(raw).slice(0, 30)}"), e'tiborsiz qoldirildi.`,
          );
        }
        continue;
      }
      if (col === 'status' && sheetVal === '') continue; // empty status: keep the board value
      if (sheetVal === synced) continue;
      changes.push({ col, old: canonicalOf(row, col), next: sheetVal, formula: isFormula(raw) });
      this.applyField(next, col, sheetVal);
    }
    const loadError = hasLoadColumns
      ? checkLoadDetails(row.load, next.load, next, {
          trailer_id:
            next.load !== row.load || changes.some((c) => c.col === 'trailer_id')
              ? (canonical('trailer_id', cells[TODAY_COLS.trailer_id]) ?? '')
              : undefined,
          deadhead_miles: changes.some((c) => c.col === 'deadhead_miles')
            ? next.deadhead_miles
            : undefined,
          loaded_miles: changes.some((c) => c.col === 'loaded_miles')
            ? next.loaded_miles
            : undefined,
        })
      : null;
    if (loadError) {
      this.alerts.raise(
        'SYNC-007',
        `${row.truck_id}: ${loadError.code} (${loadError.field})`,
        `SYNC-007:load:${row.truck_id}:${loadError.code}`,
      );
      changes = changes.filter(
        (c) => c.col !== 'load' && !LOAD_DETAIL_FIELDS.some((f) => f === c.col),
      );
    }
    if (changes.length === 0) return;

    const at = now.toISOString();
    const requestId = randomUUID();
    this.db.transaction(() => {
      for (const ch of changes) {
        const superseded = pendingForCell(this.db, row.truck_id, ch.col);
        if (superseded.length > 0) {
          markSuperseded(this.db, superseded);
          this.log.info(
            'sheets.conflict',
            `SYNC-006: ${row.truck_id} ${ch.col}: Sheetdagi qo'lda o'zgartirish va yozilmagan board o'zgarishi to'qnashdi, Sheet qiymati qoldi ("${ch.next.slice(0, 40)}").`,
            { detail: { code: 'SYNC-006', superseded } },
          );
        }
        this.applyField(row, ch.col, ch.next);
        setSynced(this.db, row.truck_id, ch.col, ch.next);
      }
      row.version += 1;
      row.updated_by = 'sheet';
      row.updated_at_utc = at;
      saveRow(this.db, row);
      changes.forEach((ch, i) => {
        const cells: { kind: 'today'; truck_id: string; col: TodayCol; value: CellValue | null }[] =
          [];
        if (i === changes.length - 1) {
          cells.push(
            { kind: 'today', truck_id: row.truck_id, col: 'version', value: row.version },
            { kind: 'today', truck_id: row.truck_id, col: 'updated_by', value: 'sheet' },
            { kind: 'today', truck_id: row.truck_id, col: 'updated_at_utc', value: at },
          );
        }
        // A typed formula (=HYPERLINK...) is stored as plain text and rewritten as text.
        if (ch.formula)
          cells.push({ kind: 'today', truck_id: row.truck_id, col: ch.col, value: ch.next });
        enqueue(this.db, {
          event: makeEvent({
            at: now,
            request_id: requestId,
            changed_by: 'sheet',
            entity_type: 'truck',
            entity_id: row.truck_id,
            field_name: ch.col,
            old_value: ch.old,
            new_value: ch.next,
            source: 'SHEET',
            version: row.version,
          }),
          cells,
        });
      });
    })();
    this.log.info(
      'sheets.manual_edit',
      `SYNC-005: Today varag'ida ${row.truck_id} uchun qo'lda o'zgartirish qabul qilindi (${changes.map((c) => c.col).join(', ')}), source=SHEET.`,
      { actor: 'sheet', request_id: requestId, detail: { code: 'SYNC-005' } },
    );
    this.bus.publish('truck.updated', {
      row: { ...row },
      by: 'sheet',
      fields: changes.map((c) => c.col),
    });
  }

  private applyField(row: TruckRow, col: TodayCol, value: string): void {
    switch (col) {
      case 'total': {
        const m = parseMoney(value);
        row.total = m.ok ? m.value : null;
        break;
      }
      case 'eta_raw': {
        const eta = parseEta(value, this.now());
        row.eta_raw = value;
        row.eta_utc = eta.eta_utc;
        row.eta_stop = eta.eta_stop;
        break;
      }
      case 'status':
      case 'load':
      case 'trailer_id':
      case 'origin':
      case 'destination':
      case 'notes':
        row[col] = value;
        break;
      case 'deadhead_miles':
      case 'loaded_miles':
        row[col] = value === '' ? null : Number(value);
        break;
      case 'pickup_date':
      case 'delivery_date':
        row[col] = value || null;
        break;
      default:
        break;
    }
  }

  // ------------------------------------------------------------------ writer

  writerEnabled(): boolean {
    return this.ready && this.state.mode !== 'SHEET' && !this.stopped;
  }

  async flushOnce(): Promise<FlushResult> {
    if (!this.writerEnabled()) return 'disabled';
    if (this.now().getTime() < this.nextAttemptAt) return 'backoff';
    return this.lock.run(async () => {
      if (!this.writerEnabled()) return 'disabled';
      const items = pendingItems(this.db, 200);
      if (items.length === 0) return 'idle';
      try {
        if (this.sheetIds.size === 0) await this.loadSheetIds();
        if (this.now().getTime() - this.rowMapCheckedAt > 60_000) await this.verifyRowMap();
        if (
          items.some((i) => i.payload.cells.some((c) => c.kind === 'gross')) &&
          !this.grossRowMapFresh
        ) {
          await this.loadGrossRowMap();
        }
      } catch (err) {
        this.onGoogleFailure(
          err,
          'sheets.write',
          `${items.length} ta o'zgarishni yozishdan oldin tekshirish`,
        );
        return 'error';
      }
      const ready = items.filter((i) =>
        i.payload.cells.every((c) => c.kind !== 'today' || this.rowMap.has(c.truck_id)),
      );
      if (ready.length < items.length) this.needsRebuild = true;
      if (ready.length === 0) return 'idle';
      const res = await this.writeItems(ready);
      this.checkDelay();
      return res;
    });
  }

  /** SYNC-001: pending events older than 60 s. */
  checkDelay(): void {
    const oldest = oldestPendingAt(this.db);
    const late = oldest !== null && this.now().getTime() - Date.parse(oldest) > 60_000;
    if (late) {
      if (this.alerts.raise('SYNC-001', `oldest pending: ${oldest}`)) {
        this.log.warn(
          'SYNC-001',
          'sheets.write',
          `Sinxronlash kechikmoqda: ${pendingCount(this.db)} ta o'zgarish 60 soniyadan ko'proq kutmoqda.`,
        );
      }
    } else if (this.alerts.hasOpen('SYNC-001')) {
      this.alerts.resolve('SYNC-001');
    }
    this.publishSync();
  }

  private buildRequests(items: OutboxItem[]): {
    requests: Schema$Request[];
    grossAppends: string[];
  } {
    const todayId = this.sheetId(TABS.today);
    const eventsId = this.sheetId(TABS.events);
    const todayCells = new Map<string, { row: number; col: number; value: CellValue | null }>();
    const grossRows = new Map<string, (CellValue | null)[]>();
    for (const it of items) {
      for (const c of it.payload.cells) {
        if (c.kind === 'today') {
          const row = this.rowMap.get(c.truck_id) as number;
          todayCells.set(`${c.truck_id}|${c.col}`, { row, col: TODAY_COLS[c.col], value: c.value });
        } else {
          grossRows.set(`${c.work_day}|${c.truck_id}`, c.row);
        }
      }
    }
    const requests: Schema$Request[] = [];
    for (const c of todayCells.values()) {
      requests.push({
        updateCells: {
          start: { sheetId: todayId, rowIndex: c.row - 1, columnIndex: c.col },
          rows: [{ values: [cellData(c.value)] }],
          fields: 'userEnteredValue',
        },
      });
    }
    const appends: (CellValue | null)[][] = [];
    const grossAppends: string[] = [];
    if (grossRows.size > 0) {
      const grossId = this.sheetId(TABS.grossDaily);
      if (!this.grossHeaderCurrent) {
        requests.push({
          updateCells: {
            start: { sheetId: grossId, rowIndex: 0, columnIndex: 0 },
            rows: [{ values: HEADERS.Gross_Daily.map(cellData) }],
            fields: 'userEnteredValue',
          },
        });
      }
      for (const [key, vals] of grossRows) {
        const row = this.grossRowMap.get(key);
        if (row !== undefined) {
          requests.push({
            updateCells: {
              start: { sheetId: grossId, rowIndex: row - 1, columnIndex: 0 },
              rows: [{ values: vals.map(cellData) }],
              fields: 'userEnteredValue',
            },
          });
        } else {
          appends.push(vals);
          grossAppends.push(key);
        }
      }
      if (appends.length > 0) {
        requests.push({
          appendCells: {
            sheetId: grossId,
            rows: appends.map((r) => ({ values: r.map(cellData) })),
            fields: 'userEnteredValue',
          },
        });
      }
    }
    requests.push({
      appendCells: {
        sheetId: eventsId,
        rows: items.map((i) => ({ values: eventRow(i.payload.event).map(cellData) })),
        fields: 'userEnteredValue',
      },
    });
    return { requests, grossAppends };
  }

  private async writeItems(items: OutboxItem[]): Promise<FlushResult> {
    if (!this.budget.tryTake()) return 'budget';
    const { requests, grossAppends } = this.buildRequests(items);
    try {
      await this.call(
        this.client.spreadsheets.batchUpdate({
          spreadsheetId: this.ids.board,
          requestBody: { requests },
        }),
        'flush',
      );
    } catch (err) {
      const kind = classifyError(err);
      if (kind === 'timeout') {
        // The request may have been applied. Look before retrying (no duplicate Events).
        let written = false;
        try {
          written = await this.eventsAlreadyWritten(items);
        } catch (e2) {
          this.onGoogleFailure(e2, 'sheets.write', `Timeoutdan keyin Events varag'ini tekshirish`);
          bumpAttempts(
            this.db,
            items.map((i) => i.id),
            'timeout',
          );
          return 'error';
        }
        if (written) {
          this.log.info(
            'sheets.timeout_applied',
            `Yozish timeout bo'ldi, lekin Events varag'ida ${items.length} ta event topildi: yozilgan deb belgilandi (takror yozilmaydi).`,
          );
          this.onWritten(items, grossAppends);
          return 'ok';
        }
        bumpAttempts(
          this.db,
          items.map((i) => i.id),
          'timeout',
        );
        this.onGoogleFailure(err, 'sheets.write', `${items.length} ta o'zgarishni yozish`);
        return 'error';
      }
      if (kind === 'bad_request') {
        this.onGoogleSuccess(); // Google answered: it is up
        await this.bisect(items, err);
        return 'ok';
      }
      bumpAttempts(
        this.db,
        items.map((i) => i.id),
        String(errorStatus(err) ?? kind),
      );
      this.onGoogleFailure(err, 'sheets.write', `${items.length} ta o'zgarishni yozish`);
      return 'error';
    }
    this.onWritten(items, grossAppends);
    return 'ok';
  }

  /** A 400 means one bad event: split the batch to find it, quarantine it, write the rest. */
  private async bisect(items: OutboxItem[], firstErr: unknown): Promise<void> {
    if (items.length === 1) {
      const it = items[0] as OutboxItem;
      const msg = firstErr instanceof Error ? firstErr.message : String(firstErr);
      markQuarantined(this.db, it.id, msg.slice(0, 500));
      this.alerts.raise(
        'SYNC-004',
        `event ${it.event_id} (${it.entity_id} ${it.field_name}): ${msg.slice(0, 200)}`,
        `SYNC-004:${it.event_id}`,
      );
      this.log.error(
        'SYNC-004',
        'sheets.write',
        `${it.entity_id} ${it.field_name} o'zgarishini Sheetga yozib bo'lmadi (400): event karantinga olindi, admin xabardor qilindi.`,
        {
          request_id: it.payload.event.request_id,
          actor: it.payload.event.changed_by,
          detail: msg,
        },
      );
      return;
    }
    const mid = Math.ceil(items.length / 2);
    for (const half of [items.slice(0, mid), items.slice(mid)]) {
      if (!this.budget.tryTake()) return; // rest stays pending, next flush continues
      const { requests, grossAppends } = this.buildRequests(half);
      try {
        await this.call(
          this.client.spreadsheets.batchUpdate({
            spreadsheetId: this.ids.board,
            requestBody: { requests },
          }),
          'flush-bisect',
        );
        this.onWritten(half, grossAppends);
      } catch (err) {
        if (classifyError(err) === 'bad_request') await this.bisect(half, err);
        else {
          this.onGoogleFailure(err, 'sheets.write', `Xatoli eventni qidirish (bisect)`);
          return;
        }
      }
    }
  }

  private onWritten(items: OutboxItem[], grossAppends: string[]): void {
    const at = this.now().toISOString();
    this.db.transaction(() => {
      markWritten(
        this.db,
        items.map((i) => i.id),
        at,
      );
      for (const it of items) {
        for (const c of it.payload.cells) {
          if (c.kind === 'today') {
            const col = c.col;
            if ((TODAY_WORKING_COLS as readonly string[]).includes(col)) {
              setSynced(this.db, c.truck_id, col, canonical(col, c.value) ?? '');
            }
          }
        }
      }
      if (this.eventsRowEstimate !== null) {
        this.eventsRowEstimate += items.length;
        setMeta(this.db, 'events_rows', String(this.eventsRowEstimate));
      }
    })();
    if (items.some((i) => i.payload.cells.some((c) => c.kind === 'gross')))
      this.grossHeaderCurrent = true;
    if (grossAppends.length > 0) this.grossRowMapFresh = false;
    this.lastWriteAt = at;
    this.onGoogleSuccess();
    this.publishSync();
  }

  /** After a timeout: read the tail of Events and look for our event_ids. */
  private async eventsAlreadyWritten(items: OutboxItem[]): Promise<boolean> {
    const ids = new Set(items.map((i) => i.event_id));
    const from = this.eventsRowEstimate !== null ? Math.max(2, this.eventsRowEstimate - 50) : 1;
    const res = await this.call(
      this.client.spreadsheets.values.get({
        spreadsheetId: this.ids.board,
        range: `${q(TABS.events)}!A${from}:A`,
        valueRenderOption: 'FORMULA',
      }),
      'events tail',
    );
    const vals = (res.data.values ?? []).map((r) => str((r as CellValue[])[0]));
    if (this.eventsRowEstimate === null) {
      this.eventsRowEstimate = vals.length;
      setMeta(this.db, 'events_rows', String(vals.length));
    }
    return vals.some((v) => ids.has(v));
  }

  /** Read the key column of Today (O; A in the earlier layout) and fix the row map (SYNC-008). */
  async verifyRowMap(): Promise<void> {
    const key = colLetter(TODAY_COLS.truck_id);
    const legacy = colLetter(LEGACY_TRUCK_ID_COL);
    const res = await this.call(
      this.client.spreadsheets.values.batchGet({
        spreadsheetId: this.ids.board,
        ranges: [
          `${q(TABS.today)}!${key}1:${key}${TODAY_MAX_ROW}`,
          `${q(TABS.today)}!${legacy}1:${legacy}${TODAY_MAX_ROW}`,
        ],
        valueRenderOption: 'FORMULA',
      }),
      'verify row map',
    );
    const [keys = [], old = []] = (res.data.valueRanges ?? []).map(
      (v) => (v.values ?? []) as CellValue[][],
    );
    const map = new Map<string, number>();
    // From row 5: a sheet still in the earlier layout has trucks there (keys in A).
    for (let i = LEGACY_FIRST_DATA_ROW - 1; i < Math.max(keys.length, old.length); i++) {
      const k = str(keys[i]?.[0]).trim();
      const id = k !== '' ? k : str(old[i]?.[0]).trim();
      if (TRUCK_ID_RE.test(id) && !map.has(id)) map.set(id, i + 1);
    }
    this.noteLegacyLayout(old);
    this.updateRowMap(map);
  }

  async loadGrossRowMap(): Promise<void> {
    const res = await this.call(
      this.client.spreadsheets.values.get({
        spreadsheetId: this.ids.board,
        range: `${q(TABS.grossDaily)}!A:B`,
        valueRenderOption: 'FORMULA',
      }),
      'gross row map',
    );
    const map = new Map<string, number>();
    (res.data.values ?? []).forEach((r, i) => {
      if (i === 0) return;
      const row = r as CellValue[];
      map.set(`${str(row[0])}|${str(row[1])}`, i + 1);
    });
    this.grossRowMap = map;
    this.grossRowMapFresh = true;
  }

  private grossHeaderCurrent = false;
  private grossRestoreChecked = false;

  /**
   * SQLite lost (or a new install with history in the Sheet): Gross_Daily rows come back from
   * the Sheet. Runs once per start, only when the gross table is empty. Returns rows restored.
   */
  async restoreGrossIfEmpty(): Promise<number> {
    if (this.grossRestoreChecked) return 0;
    const n = (this.db.prepare('SELECT COUNT(*) AS n FROM gross_daily').get() as { n: number }).n;
    if (n > 0) {
      this.grossRestoreChecked = true;
      return 0;
    }
    const res = await this.call(
      this.client.spreadsheets.values.get({
        spreadsheetId: this.ids.board,
        range: q(TABS.grossDaily),
        valueRenderOption: 'UNFORMATTED_VALUE',
      }),
      'gross restore',
    );
    const rows = parseGrossDaily((res.data.values ?? []) as CellValue[][]);
    const ins = this.db.prepare(
      `INSERT OR REPLACE INTO gross_daily(work_day, truck_id, amount, miles, day_status, load_ref, updated_by, updated_at, dispatcher_id, driver,
                                         trailer_id, deadhead_miles, loaded_miles, pickup_date, delivery_date)
       VALUES(@work_day,@truck_id,@amount,@miles,@day_status,@load_ref,@updated_by,@updated_at,@dispatcher_id,@driver,
              @trailer_id,@deadhead_miles,@loaded_miles,@pickup_date,@delivery_date)`,
    );
    this.db.transaction(() => rows.forEach((r) => ins.run(r)))();
    this.grossRestoreChecked = true;
    if (rows.length > 0) {
      this.log.info(
        'gross.restore',
        `Gross_Daily varag'idan ${rows.length} ta qator SQLite ga tiklandi.`,
        { upload: true },
      );
    }
    return rows.length;
  }

  // ------------------------------------------------------------------ rebuild

  /** Company lines of the teal block, from the Settings tab. */
  company(): Company {
    const st = this.state;
    return {
      name: st.setting('company_name'),
      mc: st.setting('mc'),
      usdot: st.setting('usdot'),
      emails: st.setting('emails'),
      phones: st.setting('phones'),
      address: st.setting('address'),
    };
  }

  /** Values of the whole Today tab, rows 1..N, built from the current state. */
  buildTodayGrid(): { grid: GridCell[][]; map: Map<string, number> } {
    const st = this.state;
    const blank = () => Array<GridCell>(TODAY_WIDTH).fill(null);
    const grid: GridCell[][] = headerBlock(this.company(), businessDay(this.now()), {
      activeFormula: ACTIVE_FORMULA,
    });

    const map = new Map<string, number>();
    const known = new Set(st.ref.dispatchers.map((d) => d.dispatcher_id));
    const ordered = st.orderedRows();
    const truckRow = (r: TruckRow): GridCell[] => {
      const row = blank();
      const rowNum = grid.length + 1;
      row[TODAY_COLS.truck_id] = r.truck_id;
      row[TODAY_COLS.driver] = r.driver;
      row[TODAY_COLS.unit] = r.unit;
      row[TODAY_COLS.eq] = r.eq;
      row[TODAY_COLS.phone] = formatPhone(r.phone);
      row[TODAY_COLS.status] = r.status;
      row[TODAY_COLS.load] = r.load;
      for (const field of LOAD_DETAIL_FIELDS) row[TODAY_COLS[field]] = cellValueOf(r, field);
      row[TODAY_COLS.eta_raw] = r.eta_raw;
      row[TODAY_COLS.origin] = r.origin;
      row[TODAY_COLS.destination] = r.destination;
      row[TODAY_COLS.total] = r.total;
      row[TODAY_COLS.plan_reach] = fx(
        `=IF(ISNUMBER(K${rowNum}),K${rowNum}-VALUE(VLOOKUP("plan_reach",${q(TABS.settings)}!$A:$B,2,FALSE)),"")`,
      );
      row[TODAY_COLS.notes] = r.notes;
      // As text, like the original's Dispatch dropdown ("1".."8").
      const order = st.dispatcher(r.dispatcher_id)?.sort_order;
      row[TODAY_COLS.dispatch] = order === undefined ? null : String(order);
      row[TODAY_COLS.version] = r.version;
      row[TODAY_COLS.updated_by] = r.updated_by;
      row[TODAY_COLS.updated_at_utc] = r.updated_at_utc;
      map.set(r.truck_id, rowNum);
      return row;
    };
    for (const g of st.groups()) {
      const header = blank();
      header[TODAY_COLS.driver] = groupTitle(g);
      grid.push(header);
      for (const r of ordered) {
        if (r.dispatcher_id === g.dispatcher_id && !BoardState.inUpcoming(r, known))
          grid.push(truckRow(r));
      }
    }
    const up = blank();
    up[TODAY_COLS.driver] = 'UPCOMING';
    grid.push(up);
    for (const r of ordered) if (BoardState.inUpcoming(r, known)) grid.push(truckRow(r));
    return { grid, map };
  }

  /**
   * Rebuild the Today layout (structure change). NORMAL mode only.
   * Reads first (so manual edits are ingested, never overwritten), then writes the full tab.
   */
  async rebuildToday(reason: string): Promise<boolean> {
    if (this.state.mode === 'SHEET') return false;
    const ok = await this.readOnce();
    if (!ok || !this.writerEnabled()) return false;
    return this.lock.run(async () => {
      if (!this.budget.tryTake(0)) {
        this.needsRebuild = true;
        return false;
      }
      const { grid, map } = this.buildTodayGrid();
      const todayId = this.sheetId(TABS.today);
      // Once per layout version (first rebuild after a release that changes the look): reset
      // Today and Yesterday and apply the original sheet's look. Values follow right below.
      const layoutPending = getMeta(this.db, 'sheet_layout') !== SHEET_LAYOUT_VERSION;
      // The original's look is pasted from the hidden "Today style" tab when the Board has one.
      let style = this.sheetIds.get(TABS.todayStyle);
      const requests: Schema$Request[] = [];
      if (layoutPending) {
        try {
          const tabs = await this.tabInfo();
          style = tabs.get(TABS.todayStyle)?.sheetId;
          const t = tabs.get(TABS.today);
          const y = tabs.get(TABS.yesterday);
          const v = tabs.get(TABS.validation);
          if (t) requests.push(...staticLayout(t, 'today', style));
          if (y) requests.push(...staticLayout(y, 'yesterday', style));
          // The Status dropdown reads validation!A1:A20, as in the original sheet.
          if (v) requests.push(statusList(v.sheetId));
        } catch (err) {
          this.needsRebuild = true;
          this.onGoogleFailure(err, 'sheets.rebuild', "Today ko'rinishini yangilash (o'qish)");
          return false;
        }
      }
      requests.push(
        {
          updateCells: {
            range: {
              sheetId: todayId,
              startRowIndex: 0,
              endRowIndex: TODAY_MAX_ROW,
              startColumnIndex: 0,
              endColumnIndex: TODAY_WIDTH,
            },
            rows: grid.map((r) => ({
              // Only the board's own formulas are formulas; all other text stays plain text.
              values: r.map(toCellData),
            })),
            fields: 'userEnteredValue',
          },
        },
        // Truck rows get their column formats, dispatcher rows are merged and gray.
        ...rowLayout(todayId, grid, style),
      );
      // A pasted look brings its own dropdowns (with their colors); otherwise the API's.
      if (style === undefined) requests.push(statusValidation(todayId));
      try {
        await this.call(
          this.client.spreadsheets.batchUpdate({
            spreadsheetId: this.ids.board,
            requestBody: { requests },
          }),
          'rebuild today',
        );
      } catch (err) {
        this.needsRebuild = true;
        // A tab may have been added or removed by hand (the style tab, say): look them up again.
        this.sheetIds.clear();
        this.onGoogleFailure(err, 'sheets.rebuild', `Today varag'ini qayta qurish (${reason})`);
        return false;
      }
      this.onGoogleSuccess();
      if (layoutPending) {
        setMeta(this.db, 'sheet_layout', SHEET_LAYOUT_VERSION);
        // Yesterday was reset too: write the last snapshot again in the new layout.
        setMeta(this.db, 'yesterday_rerender', '1');
        this.log.info(
          'sheets.layout',
          `Today va Yesterday varaqlari asl jadval ko'rinishiga o'tkazildi (${SHEET_LAYOUT_VERSION}).`,
          { upload: true },
        );
      }
      this.rowMap = map;
      this.rowMapCheckedAt = this.now().getTime();
      this.needsRebuild = false;
      this.db.transaction(() => {
        for (const r of this.state.rows.values()) {
          for (const c of TODAY_WORKING_COLS) {
            // Cells with a pending event keep their old synced value until the event is written.
            if (pendingForCell(this.db, r.truck_id, c).length === 0)
              setSynced(this.db, r.truck_id, c, canonicalOf(r, c));
          }
        }
      })();
      this.lastWriteAt = this.now().toISOString();
      this.log.info(
        'sheets.rebuild',
        `Today varag'i qayta qurildi (${reason}): ${map.size} ta mashina.`,
        { upload: true },
      );
      return true;
    });
  }

  // ------------------------------------------------------------------ loops

  start(intervals = { writerMs: 2000, readerMs: 60_000 }): void {
    const writerTick = async () => {
      if (this.stopped) return;
      try {
        if (
          this.needsRebuild &&
          this.writerEnabled() &&
          this.now().getTime() >= this.nextAttemptAt
        ) {
          await this.rebuildToday('structure');
        }
        await this.flushOnce();
      } catch (err) {
        this.log.error('SYS-001', 'sheets.write', 'Writer siklida kutilmagan xato', {
          detail: err,
        });
      }
      if (!this.stopped) this.timers[0] = setTimeout(writerTick, intervals.writerMs);
    };
    const readerTick = async () => {
      if (this.stopped) return;
      let ok = false;
      try {
        if (this.now().getTime() >= this.nextAttemptAt || !this.ready) ok = await this.readOnce();
        if (ok && this.onAfterRead) await this.onAfterRead();
      } catch (err) {
        this.log.error('SYS-001', 'sheets.read', 'Reader siklida kutilmagan xato', { detail: err });
      }
      // Until the first successful read, retry with backoff instead of waiting 60 s.
      const next = this.ready
        ? intervals.readerMs
        : Math.max(2000, this.nextAttemptAt - this.now().getTime());
      if (!this.stopped) this.timers[1] = setTimeout(readerTick, next);
    };
    this.timers = [setTimeout(writerTick, intervals.writerMs), setTimeout(readerTick, 0)];
  }

  /** Stop loops. Optionally flush the outbox first (graceful shutdown, max `flushMs`). */
  async stop(flushMs = 0): Promise<void> {
    if (flushMs > 0 && this.writerEnabled()) {
      const deadline = Date.now() + flushMs;
      while (Date.now() < deadline && pendingCount(this.db) > 0) {
        const r = await Promise.race([
          this.flushOnce(),
          new Promise<FlushResult>((res) =>
            setTimeout(() => res('error'), Math.max(0, deadline - Date.now())),
          ),
        ]);
        if (r !== 'ok') break;
      }
    }
    this.stopped = true;
    for (const t of this.timers) clearTimeout(t);
  }
}

export { HEADERS };
