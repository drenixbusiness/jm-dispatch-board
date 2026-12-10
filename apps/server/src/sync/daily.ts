/**
 * Time-based jobs:
 * - Day change at 00:00 Central: Yesterday snapshot (SQLite first, then Snapshots tab +
 *   Yesterday tab), Today rebuild (Date cell), monthly Events rotation.
 *   If the server was down at midnight the snapshot is taken at startup with taken_late=true (SYS-003).
 * - Gross tab render (weekly view from Gross_Daily), debounced.
 * - Logs uploader: WARN/ERROR + startup/shutdown/mode lines to Logs_YYYY-MM, within the budget.
 */
import {
  addDays,
  businessDay,
  formatDayUS,
  formatMoney,
  formatPhone,
  archiveTabName,
  grossStats,
  LOAD_DETAIL_FIELDS,
  mondayOf,
  parseDay,
  zonedToUtc,
  planReach,
  truckWeekTotal,
  weekDays,
  type GrossDaily,
  type GroupHeader,
  type SnapshotDay,
  type TruckRow,
} from '@jm/shared';
import { getMeta, setMeta } from '../db.js';
import { BoardState } from '../core/state.js';
import type { CellValue, Schema$CellData, Schema$Request } from '../sheets/client.js';
import { withTimeout } from '../sheets/client.js';
import { archiveWeekOf, parseArchiveTab, type ArchiveWeek } from './archive-read.js';
import {
  ARCHIVE_STATUS_WORD,
  archiveTabRequests,
  buildArchiveRows,
  findTemplateRows,
  type ArchiveGroupWeek,
  type ArchiveTemplateRows,
} from './archive-write.js';

import {
  eventsArchiveName,
  HEADERS,
  q,
  TABS,
  TODAY_COLS,
  TODAY_MAX_ROW,
  TODAY_WIDTH,
} from '../sheets/layout.js';
import {
  ACTIVE_FORMULA,
  groupTitle,
  headerBlock,
  rowLayout,
  toCellData,
  type GridCell,
} from '../sheets/today-style.js';
import { cellValueOf, type SyncEngine } from './engine.js';

/** How often the Gross archive spreadsheet is read again. */
const ARCHIVE_READ_EVERY_MS = 15 * 60_000;
/** A failed weekly tab write is tried again after this long (not at every 30 s tick). */
const ARCHIVE_RETRY_MS = 10 * 60_000;

export interface ArchiveStatus {
  /** Weekly tabs are written (GROSS_ARCHIVE_WRITE). */
  enabled: boolean;
  last_week: string | null;
  last_at: string | null;
  /** The archive is read into Gross history (SHEET_GROSS_ARCHIVE_ID set). */
  reading: boolean;
  weeks: number;
  first_week: string | null;
  last_read_week: string | null;
  read_at: string | null;
}

const LATE_AFTER_MS = 5 * 60_000;

function cd(v: CellValue | null | undefined): Schema$CellData {
  if (v === null || v === undefined || v === '') return {};
  if (typeof v === 'number') return { userEnteredValue: { numberValue: v } };
  return { userEnteredValue: { stringValue: String(v) } };
}

export class DailyJobs {
  grossDirty = true;
  private lastGrossRender = 0;
  private logTabs: Set<string> | null = null;

  constructor(
    private readonly engine: SyncEngine,
    private readonly now: () => Date = () => new Date(),
  ) {}

  private get db() {
    return this.engine.db;
  }

  // ---------------------------------------------------------------- snapshot

  /** Returns the snapshot taken now, if any. Safe to call often. */
  checkDayChange(): SnapshotDay | null {
    const now = this.now();
    const today = businessDay(now);
    const last = getMeta(this.db, 'current_day');
    if (last === null) {
      setMeta(this.db, 'current_day', today);
      return null;
    }
    if (last >= today) return null;
    const snapDay = addDays(today, -1);
    const p = parseDay(today);
    const startOfToday = zonedToUtc(p.year, p.month, p.day, 0, 0);
    const late = now.getTime() - startOfToday.getTime() > LATE_AFTER_MS || last < snapDay;
    const snap = this.takeSnapshot(snapDay, late);
    setMeta(this.db, 'current_day', today);
    if (last.slice(0, 7) !== today.slice(0, 7)) setMeta(this.db, 'rotate_events', last.slice(0, 7));
    if (late) {
      this.engine.alerts.raise(
        'SYS-003',
        `snapshot for ${snapDay} taken at ${now.toISOString()}`,
        `SYS-003:${snapDay}`,
      );
      this.engine.log.warn(
        'SYS-003',
        'snapshot',
        `${snapDay} kuni uchun Yesterday snapshot kech olindi (server 00:00 Central da ishlamagan). Ma'lumot ishga tushgandagi holatdan olindi.`,
        { upload: true },
      );
    } else {
      this.engine.log.info(
        'snapshot',
        `${snapDay} kuni uchun Yesterday snapshot olindi (${snap.trucks.length} ta mashina).`,
        {
          upload: true,
        },
      );
    }
    this.engine.needsRebuild = true; // Date cell on Today
    this.grossDirty = true;
    return snap;
  }

  takeSnapshot(day: string, late: boolean): SnapshotDay {
    const st = this.engine.state;
    const trucks = st.orderedRows().map((r) => ({ ...r }));
    const groups = st.groups();
    this.db
      .prepare(
        `INSERT INTO snapshots(snap_day, taken_at, taken_late, rows_json, groups_json) VALUES(?,?,?,?,?)
         ON CONFLICT(snap_day) DO UPDATE SET taken_at=excluded.taken_at, taken_late=excluded.taken_late,
         rows_json=excluded.rows_json, groups_json=excluded.groups_json`,
      )
      .run(
        day,
        this.now().toISOString(),
        late ? 1 : 0,
        JSON.stringify(trucks),
        JSON.stringify(groups),
      );
    setMeta(this.db, 'snapshot_sheet_pending', day);
    return { day, taken_late: late, trucks, groups };
  }

  lastSnapshot(): SnapshotDay | null {
    const r = this.db
      .prepare(
        'SELECT snap_day, taken_late, rows_json, groups_json FROM snapshots ORDER BY snap_day DESC LIMIT 1',
      )
      .get() as
      { snap_day: string; taken_late: number; rows_json: string; groups_json: string } | undefined;
    if (!r) return null;
    return {
      day: r.snap_day,
      taken_late: r.taken_late === 1,
      trucks: JSON.parse(r.rows_json) as TruckRow[],
      groups: JSON.parse(r.groups_json) as GroupHeader[],
    };
  }

  /**
   * Write a pending snapshot to the Snapshots and Yesterday tabs. After a layout change
   * (`yesterday_rerender`), write the last snapshot to Yesterday again, without a new Snapshots row.
   */
  async syncSnapshotToSheet(): Promise<boolean> {
    if (!this.engine.writerEnabled()) return false;
    const pending = getMeta(this.db, 'snapshot_sheet_pending');
    const rerender = !pending && getMeta(this.db, 'yesterday_rerender') === '1';
    if (!pending && !rerender) return false;
    type Snap = { snap_day: string; taken_late: number; rows_json: string; groups_json: string };
    const snap = (
      pending
        ? this.db
            .prepare(
              'SELECT snap_day, taken_late, rows_json, groups_json FROM snapshots WHERE snap_day = ?',
            )
            .get(pending)
        : this.db
            .prepare(
              'SELECT snap_day, taken_late, rows_json, groups_json FROM snapshots ORDER BY snap_day DESC LIMIT 1',
            )
            .get()
    ) as Snap | undefined;
    if (!snap) {
      setMeta(this.db, pending ? 'snapshot_sheet_pending' : 'yesterday_rerender', '');
      return false;
    }
    const day = snap.snap_day;
    const rows = JSON.parse(snap.rows_json) as TruckRow[];
    const groups = JSON.parse(snap.groups_json) as GroupHeader[];
    return this.engine.lock.run(async () => {
      if (!this.engine.budget.tryTake(2)) return false;
      if (this.engine.sheetIds.size === 0) await this.engine.loadSheetIds();
      const ys = this.engine.sheetIds.get(TABS.yesterday);
      const ss = this.engine.sheetIds.get(TABS.snapshots);
      if (ys === undefined || ss === undefined) return false;
      const grid = this.yesterdayGrid(snap.snap_day, rows, groups, snap.taken_late === 1);
      const requests: Schema$Request[] = [];
      if (pending)
        requests.push({
          appendCells: {
            sheetId: ss,
            rows: rows.map((r) => ({
              values: [
                snap.snap_day,
                r.truck_id,
                r.status,
                JSON.stringify(r),
                snap.taken_late ? 'TRUE' : 'FALSE',
              ].map(cd),
            })),
            fields: 'userEnteredValue',
          },
        });
      requests.push(
        {
          updateCells: {
            range: {
              sheetId: ys,
              startRowIndex: 0,
              endRowIndex: TODAY_MAX_ROW,
              startColumnIndex: 0,
              endColumnIndex: TODAY_WIDTH,
            },
            // Rows below the snapshot are cleared (empty cells); text stays plain text.
            rows: grid.map((r) => ({ values: r.map(toCellData) })),
            fields: 'userEnteredValue',
          },
        },
        ...rowLayout(ys, grid, this.engine.sheetIds.get(TABS.todayStyle)),
      );
      try {
        await withTimeout(
          this.engine.client.spreadsheets.batchUpdate({
            spreadsheetId: this.engine.ids.board,
            requestBody: { requests },
          }),
          30_000,
          'snapshot',
        );
      } catch (err) {
        this.engine.sheetIds.clear(); // a tab may have been added or removed: look them up again
        this.engine.log.warn(
          'SYNC-003',
          'snapshot',
          `${day} snapshotini Sheetga yozish amaldan keyin xato: keyinroq qayta uriniladi.`,
          {
            detail: err,
          },
        );
        return false;
      }
      setMeta(this.db, pending ? 'snapshot_sheet_pending' : 'yesterday_rerender', '');
      if (pending) setMeta(this.db, 'yesterday_rerender', '');
      return true;
    });
  }

  /** Yesterday in the same layout as Today (teal block, titles, dispatcher rows, trucks). */
  yesterdayGrid(day: string, rows: TruckRow[], groups: GroupHeader[], late: boolean): GridCell[][] {
    const st = this.engine.state;
    const C = TODAY_COLS;
    const blank = () => Array<GridCell>(TODAY_WIDTH).fill(null);
    const grid = headerBlock(this.engine.company(), day, {
      activeFormula: ACTIVE_FORMULA,
      note: late ? 'Snapshot taken late (the server was down at 00:00 CT)' : undefined,
    });
    const known = new Set(groups.map((g) => g.dispatcher_id));
    const line = (r: TruckRow) => {
      const x = blank();
      x[C.truck_id] = r.truck_id;
      x[C.driver] = r.driver;
      x[C.unit] = r.unit;
      x[C.eq] = r.eq;
      x[C.phone] = formatPhone(r.phone);
      x[C.status] = r.status;
      x[C.load] = r.load;
      for (const field of LOAD_DETAIL_FIELDS) x[C[field]] = cellValueOf(r, field);
      x[C.eta_raw] = r.eta_raw;
      x[C.origin] = r.origin;
      x[C.destination] = r.destination;
      x[C.total] = r.total;
      x[C.plan_reach] = planReach(r.total, st.planReach());
      x[C.notes] = r.notes;
      const order = groups.find((g) => g.dispatcher_id === r.dispatcher_id)?.sort_order;
      x[C.dispatch] = order === undefined ? null : String(order); // text, like the dropdown
      return x;
    };
    for (const g of groups) {
      const h = blank();
      h[C.driver] = groupTitle(g);
      grid.push(h);
      for (const r of rows)
        if (r.dispatcher_id === g.dispatcher_id && !BoardState.inUpcoming(r, known))
          grid.push(line(r));
    }
    const up = blank();
    up[C.driver] = 'UPCOMING';
    grid.push(up);
    for (const r of rows) if (BoardState.inUpcoming(r, known)) grid.push(line(r));
    return grid;
  }

  // ---------------------------------------------------------------- events rotation

  /** At a month change: rename Events -> Events_YYYY-MM and start a new Events tab. */
  async rotateEventsIfNeeded(): Promise<boolean> {
    const month = getMeta(this.db, 'rotate_events');
    if (!month || !this.engine.writerEnabled()) return false;
    return this.engine.lock.run(async () => {
      if (!this.engine.budget.tryTake(2)) return false;
      try {
        await this.engine.loadSheetIds();
        const ev = this.engine.sheetIds.get(TABS.events);
        const archive = eventsArchiveName(month);
        if (ev === undefined || this.engine.sheetIds.has(archive)) {
          setMeta(this.db, 'rotate_events', '');
          return false;
        }
        await withTimeout(
          this.engine.client.spreadsheets.batchUpdate({
            spreadsheetId: this.engine.ids.board,
            requestBody: {
              requests: [
                {
                  updateSheetProperties: {
                    properties: { sheetId: ev, title: archive },
                    fields: 'title',
                  },
                },
                {
                  addSheet: {
                    properties: {
                      title: TABS.events,
                      hidden: true,
                      gridProperties: { frozenRowCount: 1 },
                    },
                  },
                },
              ],
            },
          }),
          30_000,
          'rotate events',
        );
        await this.engine.loadSheetIds();
        const newId = this.engine.sheetIds.get(TABS.events) as number;
        await withTimeout(
          this.engine.client.spreadsheets.batchUpdate({
            spreadsheetId: this.engine.ids.board,
            requestBody: {
              requests: [
                {
                  updateCells: {
                    start: { sheetId: newId, rowIndex: 0, columnIndex: 0 },
                    rows: [{ values: HEADERS.Events.map((h) => cd(h)) }],
                    fields: 'userEnteredValue',
                  },
                },
              ],
            },
          }),
          30_000,
          'events header',
        );
        this.engine.eventsRowEstimate = 1;
        setMeta(this.db, 'events_rows', '1');
        setMeta(this.db, 'rotate_events', '');
        this.engine.log.info(
          'events.rotate',
          `Events varag'i ${archive} deb nomlandi, yangi Events varag'i ochildi.`,
          { upload: true },
        );
        return true;
      } catch (err) {
        this.engine.log.warn(
          'SYNC-003',
          'events.rotate',
          "Events varag'ini oylik almashtirish amaldan keyin xato: keyinroq qayta uriniladi.",
          {
            detail: err,
          },
        );
        return false;
      }
    });
  }

  // ---------------------------------------------------------------- gross

  /**
   * Weekly Gross view. For past weeks a truck is shown in the group it belonged to when the
   * entries were made, and trucks that left the board since then are still listed.
   */
  grossWeek(monday: string, entries: GrossDaily[]) {
    const st = this.engine.state;
    const days = weekDays(monday);
    const plan = st.planReach();
    const historic = monday < mondayOf(businessDay(this.now()));
    const groups = [
      ...st
        .groups()
        .map((g) => ({ dispatcher_id: g.dispatcher_id as string | null, label: g.label })),
      { dispatcher_id: null, label: 'UPCOMING' },
    ];
    const known = new Set(st.ref.dispatchers.map((d) => d.dispatcher_id));
    const snapGroup = new Map<string, string | null>();
    const snapDriver = new Map<string, string>();
    for (const e of entries) {
      if (!snapGroup.has(e.truck_id))
        snapGroup.set(
          e.truck_id,
          e.dispatcher_id && known.has(e.dispatcher_id) ? e.dispatcher_id : null,
        );
      if (e.driver && !snapDriver.has(e.truck_id)) snapDriver.set(e.truck_id, e.driver);
    }
    const amountOn = new Map<string, number>();
    for (const e of entries)
      if (typeof e.amount === 'number') amountOn.set(`${e.work_day}|${e.truck_id}`, e.amount);
    /** One row per group that owns a day of this truck's week (a mid-week move: two rows). */
    const rows = (truck_id: string, driver: string, unit: string, current: string | null) => {
      const base =
        historic && snapGroup.has(truck_id) ? (snapGroup.get(truck_id) ?? null) : current;
      // With no move recorded the whole week is the truck's group (past weeks: of that time).
      const owners = days.map((d) => (st.moves.has(truck_id) ? st.grossOwner(truck_id, d) : base));
      const total = truckWeekTotal(entries, truck_id);
      let groupsOfRow = [...new Set(owners)];
      // A truck that only came from UPCOMING mid-week is listed in its group, not twice.
      if (groupsOfRow.length > 1) groupsOfRow = groupsOfRow.filter((g) => g !== null);
      return groupsOfRow.map((g) => {
        let mine = 0;
        days.forEach((d, i) => {
          if (owners[i] === g) mine += amountOn.get(`${d}|${truck_id}`) ?? 0;
        });
        mine = Math.round(mine * 100) / 100;
        return {
          truck_id,
          driver,
          unit,
          dispatcher_id: g,
          total: mine,
          days_owner: owners,
          others_total: Math.round((total - mine) * 100) / 100,
          // As in the original sheet: minus the weekly plan until the truck makes gross.
          plan_reach: planReach(total, plan),
        };
      });
    };
    const trucks = st
      .orderedRows()
      .flatMap((r) =>
        rows(
          r.truck_id,
          r.driver,
          r.unit,
          BoardState.inUpcoming(r, known) ? null : r.dispatcher_id,
        ),
      );
    if (historic) {
      const listed = new Set(trucks.map((t) => t.truck_id));
      for (const id of new Set(entries.map((e) => e.truck_id))) {
        if (listed.has(id)) continue;
        const t = st.ref.trucks.find((x) => x.truck_id === id);
        trucks.push(...rows(id, snapDriver.get(id) ?? '', t?.unit ?? '', null));
      }
    }
    return {
      week: monday,
      days,
      groups,
      // Names of every group, also those a dispatcher does not see ("moved to Frank").
      group_names: Object.fromEntries(st.ref.dispatchers.map((d) => [d.dispatcher_id, d.label])),
      trucks,
      entries,
      stats: grossStats(entries),
      plan_reach: plan,
    };
  }

  /** The Gross grid (same layout for the board's Gross tab and the weekly archive tabs). */
  grossGrid(
    monday: string,
    entries: GrossDaily[],
  ): { grid: (CellValue | null)[][]; width: number } {
    const wk = this.grossWeek(monday, entries);
    const grid: (CellValue | null)[][] = [];
    const W = 16;
    const blank = () => Array<CellValue | null>(W).fill(null);
    const t = blank();
    t[0] = 'Gross';
    t[1] = `${formatDayUS(wk.days[0] as string)} - ${formatDayUS(wk.days[6] as string)}`;
    grid.push(t);
    const head = blank();
    head[0] = 'Driver Name';
    head[1] = 'Truck #';
    const names = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
    wk.days.forEach((d, i) => (head[2 + i] = `${names[i]} ${d.slice(5).replace('-', '/')}`));
    head[9] = 'Total';
    head[10] = 'Plan Reach';
    grid.push(head);
    const byKey = new Map(wk.entries.map((e) => [`${e.work_day}|${e.truck_id}`, e]));
    for (const g of wk.groups) {
      const trucks = wk.trucks.filter((x) => x.dispatcher_id === g.dispatcher_id);
      if (trucks.length === 0) continue;
      const gr = blank();
      gr[0] = g.label;
      grid.push(gr);
      for (const tr of trucks) {
        const a = blank();
        const m = blank();
        const l = blank();
        a[0] = tr.driver;
        a[1] = tr.unit;
        wk.days.forEach((d, i) => {
          // A day of a mid-week move that belongs to the other group: shown in its row there.
          if (tr.days_owner[i] !== tr.dispatcher_id) {
            m[2 + i] = 'Other group';
            return;
          }
          const e = byKey.get(`${d}|${tr.truck_id}`);
          a[2 + i] = e?.amount ?? null;
          m[2 + i] = e?.miles ?? e?.day_status ?? null;
          l[2 + i] = e?.load_ref || null;
        });
        a[9] = tr.total || null;
        a[10] = tr.plan_reach;
        grid.push(a, m, l);
      }
    }
    // Statistics block (columns M..N), never #DIV/0!: empty when not computable.
    const s = wk.stats;
    const stats: [string, CellValue | null][] = [
      ['Avg active trks', s.avg_active],
      ['Total miles', s.total_miles || null],
      [
        'Gross per active trks',
        s.gross_per_active === null ? null : formatMoney(s.gross_per_active),
      ],
      ['RPM', s.rpm],
      ['No loads', s.no_load],
      ['home', s.home],
      ['Shop', s.shop],
      ['Stuck', s.stuck],
      ['Load issue', s.load_issue],
      ['Enroute', s.enroute],
      ['Vacation', s.vacation],
      ['Rest', s.rest],
    ];
    stats.forEach(([k, v], i) => {
      while (grid.length <= i + 1) grid.push(blank());
      const r = grid[i + 1] as (CellValue | null)[];
      r[12] = k;
      r[13] = v;
    });
    return { grid, width: W };
  }

  /** One updateCells request that writes the grid and clears the rest of the tab area. */
  private gridRequest(
    sheetId: number,
    grid: (CellValue | null)[][],
    width: number,
  ): Schema$Request {
    return {
      updateCells: {
        range: {
          sheetId,
          startRowIndex: 0,
          endRowIndex: Math.max(500, grid.length),
          startColumnIndex: 0,
          endColumnIndex: width,
        },
        rows: grid.map((r) => ({ values: r.map(cd) })),
        fields: 'userEnteredValue',
      },
    };
  }

  /** Render the Gross tab for the current week, at most once a minute. */
  async renderGrossIfDirty(
    entriesFor: (from: string, to: string) => GrossDaily[],
  ): Promise<boolean> {
    if (!this.grossDirty || !this.engine.writerEnabled()) return false;
    if (this.now().getTime() - this.lastGrossRender < 60_000) return false;
    const monday = mondayOf(businessDay(this.now()));
    const { grid, width } = this.grossGrid(monday, entriesFor(monday, addDays(monday, 6)));
    const ok = await this.engine.lock.run(async () => {
      if (!this.engine.budget.tryTake(5)) return false;
      if (this.engine.sheetIds.size === 0) await this.engine.loadSheetIds();
      const gs = this.engine.sheetIds.get(TABS.gross);
      if (gs === undefined) return false;
      try {
        await withTimeout(
          this.engine.client.spreadsheets.batchUpdate({
            spreadsheetId: this.engine.ids.board,
            requestBody: { requests: [this.gridRequest(gs, grid, width)] },
          }),
          30_000,
          'render gross',
        );
        return true;
      } catch (err) {
        this.engine.log.warn(
          'SYNC-003',
          'gross.render',
          "Gross varag'ini yangilash amaldan keyin xato: keyinroq qayta uriniladi.",
          { detail: err },
        );
        return false;
      }
    });
    if (ok) {
      this.grossDirty = false;
      this.lastGrossRender = this.now().getTime();
    }
    return ok;
  }

  // ---------------------------------------------------------------- weekly archive

  /**
   * Weekly archive: when a week is over (Monday 00:00 Central), its Gross is written to a new tab
   * in the Gross archive spreadsheet (SHEET_GROSS_ARCHIVE_ID, with GROSS_ARCHIVE_WRITE), in the
   * dispatch team's own template and tab name ("30-Nov - 06-Dec"; see archive-write.ts).
   * The first week written is the one after the newest weekly tab already in that spreadsheet
   * (and not before the board's own Gross starts). A week the spreadsheet already has is never
   * written over, and the board never changes a tab it did not create. If an admin later
   * changes a past week, its tab is written again. One week per call, within the write budget.
   * Returns the archived week's Monday, or null.
   */
  async archiveGrossWeeks(
    entriesFor: (from: string, to: string) => GrossDaily[],
  ): Promise<string | null> {
    const archiveId = this.engine.ids.archive;
    // Reading the archive needs only its id; writing weekly tabs is a separate, explicit switch.
    if (!archiveId || !this.engine.ids.archiveWrite || !this.engine.writerEnabled()) return null;
    if (this.now().getTime() < this.archiveRetryAt) return null; // after a failure
    const thisMonday = mondayOf(businessDay(this.now()));
    const from = getMeta(this.db, 'archive_from');
    if (from !== null) {
      this.registerArchiveWeeks(from, thisMonday);
      if (!this.nextArchiveJob(thisMonday)) return null;
    }
    const done = await this.engine.lock.run(
      async (): Promise<{ week: string; title: string } | null> => {
        if (!this.engine.budget.tryTake(5)) return null;
        const client = this.engine.client;
        let title = '';
        try {
          const meta = await withTimeout(
            client.spreadsheets.get({
              spreadsheetId: archiveId,
              fields:
                'sheets(properties(sheetId,title,index,gridProperties(rowCount,columnCount)),conditionalFormats)',
            }),
            30_000,
            'archive meta',
          );
          const today = businessDay(this.now());
          const tabs = (meta.data.sheets ?? []).map((sh) => ({
            id: sh.properties?.sheetId ?? 0,
            title: sh.properties?.title ?? '',
            rows: sh.properties?.gridProperties?.rowCount ?? 1000,
            cols: sh.properties?.gridProperties?.columnCount ?? 26,
            rules: sh.conditionalFormats ?? [],
            week: archiveWeekOf(sh.properties?.title ?? '', today),
          }));
          if (from === null) {
            // First run: continue after the newest week the spreadsheet already has.
            const newest = tabs.reduce<string | null>(
              (m, t) => (t.week && (!m || t.week > m) ? t.week : m),
              null,
            );
            const firstDay = (
              this.db.prepare('SELECT MIN(work_day) AS d FROM gross_daily').get() as {
                d: string | null;
              }
            ).d;
            let first = newest ? addDays(newest, 7) : thisMonday;
            const own = firstDay ? mondayOf(firstDay) : thisMonday;
            if (own > first) first = own;
            if (first > thisMonday) first = thisMonday;
            setMeta(this.db, 'archive_from', first);
            this.engine.log.info(
              'gross.archive',
              `Gross arxiviga ${archiveTabName(first)} haftasidan boshlab har dushanba yangi tab yoziladi.`,
              { upload: true },
            );
            this.registerArchiveWeeks(first, thisMonday);
          }
          const job = this.nextArchiveJob(thisMonday);
          if (!job) return null;
          const ours = job.archived_at !== null && job.tab_title !== '';
          const mine = ours ? tabs.find((t) => t.title === job.tab_title) : undefined;
          if (!ours) {
            const there = tabs.find((t) => t.week === job.week);
            if (there) {
              // The spreadsheet already has this week (made by hand): never written over.
              this.db
                .prepare("UPDATE gross_archive SET dirty = 0, tab_title = '' WHERE week = ?")
                .run(job.week);
              this.engine.log.info(
                'gross.archive',
                `${there.title} haftasi arxivda allaqachon bor: board unga yozmaydi.`,
                { upload: true },
              );
              return null;
            }
          }
          title = mine?.title ?? archiveTabName(job.week);
          // The same name from another year (no year in the name): add the year.
          if (!mine && tabs.some((t) => t.title === title))
            title = `${title} ${job.week.slice(0, 4)}`;
          // Formats come from the newest weekly tab before this week (or any other weekly tab).
          const weekly = tabs
            .filter((t) => t.week !== null && t.title !== title)
            .sort((a, b) => ((a.week as string) < (b.week as string) ? 1 : -1));
          const source = weekly.find((t) => (t.week as string) < job.week) ?? weekly[0];
          let template: { sheetId: number; rows: ArchiveTemplateRows } | null = null;
          if (source) {
            const res = await withTimeout(
              client.spreadsheets.values.batchGet({
                spreadsheetId: archiveId,
                ranges: [`${q(source.title)}!A1:P600`],
                valueRenderOption: 'FORMATTED_VALUE',
              }),
              30_000,
              'archive template',
            );
            const rows = findTemplateRows((res.data.valueRanges?.[0]?.values ?? []) as unknown[][]);
            if (rows) template = { sheetId: source.id, rows };
          }
          const { groups, plan } = this.archiveGroups(
            job.week,
            entriesFor(job.week, addDays(job.week, 6)),
          );
          const built = buildArchiveRows(groups, plan);
          const target = mine?.id ?? this.freeSheetId(tabs.map((t) => t.id));
          const copy = !mine && template && source ? source : null;
          await withTimeout(
            client.spreadsheets.batchUpdate({
              spreadsheetId: archiveId,
              requestBody: {
                requests: archiveTabRequests({
                  target,
                  ...(mine ? {} : { create: { title, index: tabs.length } }),
                  rowCount: mine?.rows ?? copy?.rows ?? 1000,
                  colCount: mine?.cols ?? copy?.cols ?? 26,
                  template,
                  rules: mine?.rules ?? copy?.rules ?? [],
                  week: job.week,
                  days: weekDays(job.week),
                  rows: built.rows,
                  layout: built.layout,
                }),
              },
            }),
            60_000,
            'archive write',
          );
          return { week: job.week, title };
        } catch (err) {
          this.archiveRetryAt = this.now().getTime() + ARCHIVE_RETRY_MS;
          this.engine.log.warn(
            'SYNC-003',
            'gross.archive',
            `${title || 'Haftani'} arxiv faylga yozish amaldan keyin xato: 10 daqiqadan keyin qayta uriniladi.`,
            { detail: err, upload: true },
          );
          return null;
        }
      },
    );
    if (!done) return null;
    this.db
      .prepare('UPDATE gross_archive SET dirty = 0, archived_at = ?, tab_title = ? WHERE week = ?')
      .run(this.now().toISOString(), done.title, done.week);
    this.engine.log.info(
      'gross.archive',
      `${done.title} haftasining Gross ma'lumoti arxiv faylga yozildi.`,
      {
        upload: true,
      },
    );
    return done.week;
  }

  private archiveRetryAt = 0;

  /** Finished weeks from `from` up to this Monday, each to be written once. */
  private registerArchiveWeeks(from: string, thisMonday: string): void {
    const ins = this.db.prepare(
      'INSERT OR IGNORE INTO gross_archive(week, tab_title, archived_at, dirty) VALUES(?,?,NULL,1)',
    );
    for (let w = from; w < thisMonday; w = addDays(w, 7)) ins.run(w, archiveTabName(w));
  }

  private nextArchiveJob(
    thisMonday: string,
  ): { week: string; tab_title: string; archived_at: string | null } | undefined {
    return this.db
      .prepare(
        'SELECT week, tab_title, archived_at FROM gross_archive WHERE dirty = 1 AND week < ? ORDER BY week LIMIT 1',
      )
      .get(thisMonday) as
      { week: string; tab_title: string; archived_at: string | null } | undefined;
  }

  /** A sheetId no tab of the spreadsheet has. */
  private freeSheetId(used: number[]): number {
    const taken = new Set(used);
    let id = 0;
    while (id === 0 || taken.has(id)) id = 1 + Math.floor(Math.random() * 2_000_000_000);
    return id;
  }

  /**
   * The week's Gross by group for the archive tab: the board's groups in order, named as the
   * archive names them ("Bob & George"), each truck with its driver, day amounts, miles or day
   * status, and loads. A day of a mid-week move stays empty in the group that did not own it.
   */
  archiveGroups(
    monday: string,
    entries: GrossDaily[],
  ): { groups: ArchiveGroupWeek[]; plan: number } {
    const wk = this.grossWeek(monday, entries);
    const byKey = new Map(entries.map((e) => [`${e.work_day}|${e.truck_id}`, e]));
    const letters = (v: string) => v.toLowerCase().replace(/[^a-z0-9]/g, '');
    const known = new Map<string, string>();
    for (const r of this.db
      .prepare('SELECT grp FROM archive_entries GROUP BY grp ORDER BY MAX(week) DESC')
      .all() as { grp: string }[])
      if (!known.has(letters(r.grp))) known.set(letters(r.grp), r.grp);
    const nameOf = (id: string, label: string) => {
      const d = this.engine.state.ref.dispatchers.find((x) => x.dispatcher_id === id);
      for (const n of [d?.name, d?.label, label])
        if (n && known.has(letters(n))) return known.get(letters(n)) as string;
      const words = label.replace(/\s*\/\s*/g, ' & ');
      return words === words.toUpperCase()
        ? words
            .toLowerCase()
            .replace(/(^|[\s&-])([a-z])/g, (_, a: string, b: string) => a + b.toUpperCase())
        : words;
    };
    const groups: ArchiveGroupWeek[] = [];
    for (const g of wk.groups) {
      const trucks = wk.trucks.filter((t) => t.dispatcher_id === g.dispatcher_id);
      const has = (truck_id: string) => wk.days.some((d) => byKey.has(`${d}|${truck_id}`));
      // UPCOMING only for a truck with Gross that week.
      const listed = g.dispatcher_id === null ? trucks.filter((t) => has(t.truck_id)) : trucks;
      if (listed.length === 0) continue;
      groups.push({
        name: g.dispatcher_id === null ? 'UPCOMING' : nameOf(g.dispatcher_id, g.label),
        drivers: listed.map((t) => {
          const days = wk.days.map((d, i) =>
            t.days_owner[i] === t.dispatcher_id ? byKey.get(`${d}|${t.truck_id}`) : undefined,
          );
          return {
            driver: t.driver,
            unit: t.unit,
            amounts: days.map((e) => (typeof e?.amount === 'number' ? e.amount : null)),
            miles: days.map((e) =>
              typeof e?.miles === 'number'
                ? e.miles
                : e?.day_status
                  ? ARCHIVE_STATUS_WORD[e.day_status]
                  : null,
            ),
            loads: days.map((e) => e?.load_ref ?? ''),
          };
        }),
      });
    }
    return { groups, plan: wk.plan_reach };
  }

  archiveStatus(): ArchiveStatus {
    const r = this.db
      .prepare(
        'SELECT week, archived_at FROM gross_archive WHERE archived_at IS NOT NULL ORDER BY archived_at DESC LIMIT 1',
      )
      .get() as { week: string; archived_at: string } | undefined;
    const read = this.db
      .prepare('SELECT COUNT(*) AS n, MIN(week) AS first, MAX(week) AS last FROM archive_weeks')
      .get() as { n: number; first: string | null; last: string | null };
    return {
      enabled: !!(this.engine.ids.archive && this.engine.ids.archiveWrite),
      last_week: r?.week ?? null,
      last_at: r?.archived_at ?? null,
      reading: !!this.engine.ids.archive,
      weeks: read.n,
      first_week: read.first,
      last_read_week: read.last,
      read_at: getMeta(this.db, 'archive_read_at'),
    };
  }

  // ---------------------------------------------------------------- Gross archive (read)

  /**
   * Copy the weeks of the Gross archive spreadsheet into the database (read-only: that file is
   * never written here), at most every 15 minutes. Gross history shows them. A failed read keeps
   * the last copy and is tried again after the interval.
   */
  async readArchiveIfDue(force = false): Promise<number | null> {
    const id = this.engine.ids.archive;
    if (!id) return null;
    const last = getMeta(this.db, 'archive_read_at');
    if (!force && last && this.now().getTime() - Date.parse(last) < ARCHIVE_READ_EVERY_MS)
      return null;
    setMeta(this.db, 'archive_read_at', this.now().toISOString());
    const client = this.engine.client;
    try {
      const today = businessDay(this.now());
      const meta = await withTimeout(
        client.spreadsheets.get({ spreadsheetId: id, fields: 'sheets.properties.title' }),
        30_000,
        'archive tabs',
      );
      // Weeks the board wrote there itself stay the board's own record (not read back).
      const written = new Set(
        (
          this.db
            .prepare(
              "SELECT tab_title FROM gross_archive WHERE archived_at IS NOT NULL AND tab_title <> ''",
            )
            .all() as { tab_title: string }[]
        ).map((r) => r.tab_title),
      );
      const titles = (meta.data.sheets ?? [])
        .map((x) => x.properties?.title ?? '')
        .filter((t) => archiveWeekOf(t, today) !== null && !written.has(t));
      const res = titles.length
        ? await withTimeout(
            client.spreadsheets.values.batchGet({
              spreadsheetId: id,
              ranges: titles.map((t) => `${q(t)}!A1:N600`),
              valueRenderOption: 'FORMATTED_VALUE',
            }),
            60_000,
            'archive read',
          )
        : { data: { valueRanges: [] } };
      // Two tabs of the same week (a copy, say): the first one in the file counts.
      const weeks = new Map<string, ArchiveWeek>();
      titles.forEach((t, i) => {
        const w = parseArchiveTab(
          t,
          (res.data.valueRanges?.[i]?.values ?? []) as unknown[][],
          today,
        );
        if (w && !weeks.has(w.week)) weeks.set(w.week, w);
      });
      const insWeek = this.db.prepare(
        'INSERT INTO archive_weeks(week, tab, plan, drivers, amount) VALUES(?,?,?,?,?)',
      );
      const insEntry = this.db.prepare(
        `INSERT INTO archive_entries(week, work_day, grp, driver, unit, amount, miles, day_status, note, load_ref)
         VALUES(?,?,?,?,?,?,?,?,?,?)`,
      );
      let entries = 0;
      let amount = 0;
      this.db.transaction(() => {
        this.db.prepare('DELETE FROM archive_entries').run();
        this.db.prepare('DELETE FROM archive_weeks').run();
        for (const w of weeks.values()) {
          insWeek.run(w.week, w.tab, w.plan, w.drivers, w.amount);
          for (const e of w.entries) {
            insEntry.run(
              e.week,
              e.work_day,
              e.group,
              e.driver,
              e.unit,
              e.amount,
              e.miles,
              e.day_status,
              e.note,
              e.load_ref,
            );
            entries++;
            amount += e.amount ?? 0;
          }
        }
      })();
      // Logged when the content changes, not at every read.
      const sig = `${weeks.size}|${entries}|${Math.round(amount * 100)}`;
      if (getMeta(this.db, 'archive_read_sig') !== sig) {
        setMeta(this.db, 'archive_read_sig', sig);
        this.engine.log.info(
          'gross.archive.read',
          `Gross arxividan ${weeks.size} hafta o'qildi (${entries} ta kunlik yozuv). Gross history'da ko'rinadi.`,
          { upload: true },
        );
      }
      return weeks.size;
    } catch (err) {
      this.engine.log.warn(
        'SYNC-003',
        'gross.archive.read',
        "Gross arxivini o'qib bo'lmadi: oldingi nusxa ko'rsatiladi, keyinroq qayta uriniladi.",
        { detail: err },
      );
      return null;
    }
  }

  // ---------------------------------------------------------------- logs uploader

  async uploadLogs(): Promise<number> {
    const rows = this.db
      .prepare('SELECT id, tab, row_json FROM log_buffer ORDER BY id LIMIT 200')
      .all() as {
      id: number;
      tab: string;
      row_json: string;
    }[];
    if (rows.length === 0 || this.engine.state.degraded) return 0;
    const client = this.engine.client;
    const id = this.engine.ids.logs;
    const byTab = new Map<string, typeof rows>();
    for (const r of rows) byTab.set(r.tab, [...(byTab.get(r.tab) ?? []), r]);
    let uploaded = 0;
    for (const [tab, list] of byTab) {
      try {
        if (!this.logTabs) {
          const meta = await withTimeout(
            client.spreadsheets.get({ spreadsheetId: id, fields: 'sheets.properties' }),
            30_000,
            'logs meta',
          );
          this.logTabs = new Set((meta.data.sheets ?? []).map((s) => s.properties?.title ?? ''));
        }
        if (!this.logTabs.has(tab)) {
          if (!this.engine.budget.tryTake(5)) return uploaded;
          await withTimeout(
            client.spreadsheets.batchUpdate({
              spreadsheetId: id,
              requestBody: {
                requests: [
                  {
                    addSheet: { properties: { title: tab, gridProperties: { frozenRowCount: 1 } } },
                  },
                ],
              },
            }),
            30_000,
            'logs tab',
          );
          this.logTabs.add(tab);
          list.unshift({ id: -1, tab, row_json: JSON.stringify(HEADERS.Logs) });
        }
        if (!this.engine.budget.tryTake(5)) return uploaded;
        await withTimeout(
          client.spreadsheets.values.append({
            spreadsheetId: id,
            range: `${q(tab)}!A1`,
            valueInputOption: 'RAW',
            insertDataOption: 'INSERT_ROWS',
            requestBody: { values: list.map((r) => JSON.parse(r.row_json) as CellValue[]) },
          }),
          30_000,
          'logs append',
        );
        const del = this.db.prepare('DELETE FROM log_buffer WHERE id = ?');
        this.db.transaction(() => list.forEach((r) => r.id > 0 && del.run(r.id)))();
        uploaded += list.filter((r) => r.id > 0).length;
      } catch {
        // Google is down or the budget is used: keep buffering. Never log here (loop).
        this.logTabs = null;
        return uploaded;
      }
    }
    return uploaded;
  }
}
