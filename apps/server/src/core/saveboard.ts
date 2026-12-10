/**
 * Save board (owner's request, 2026-12-09). Per load, what a dispatcher agreed with the driver:
 * booked rate, driver's rate, the difference ("Saved" when 0 or more, "Added" when less), note.
 *
 * SQLite is the source of truth. Each dispatcher group has its own tab in the Save board
 * spreadsheet (SHEET_SAVE_BOARD_ID), named after the group; the tab is rewritten from SQLite
 * after each change (a background job, inside the shared write budget). A dispatcher sees only
 * own group's rows; admin and CEO see every group in one table.
 */
import {
  canEditSave,
  cleanText,
  isAdmin,
  saveAmount,
  saveKind,
  type Role,
  type SaveBoardResponse,
  type SaveEntry,
  type SaveImportReport,
} from '@jm/shared';
import type { z } from 'zod';
import type { saveCreateSchema, savePatchSchema } from '@jm/shared';
import { randomUUID } from 'node:crypto';
import type { DB } from '../db.js';
import {
  errorStatus,
  withTimeout,
  type CellValue,
  type Schema$CellData,
  type Schema$Request,
} from '../sheets/client.js';
import { makeEvent, type SyncEngine } from '../sync/engine.js';
import { enqueue } from '../sync/outbox.js';
import { AppError } from './service.js';
import { parseCsv, parseOldBoard, type OldRow, type ParsedOldBoard } from './saveimport.js';

type Actor = {
  user_id: string;
  username: string;
  role: Role;
  dispatcher_id: string | null;
  read_only?: boolean;
};

/** The tab header, as in the dispatch team's board. */
export const SAVE_HEADER = [
  'Load ID',
  'Driver Name',
  'Dispatcher',
  'Date',
  'Booked Rate',
  "Driver's rate",
  'Amount',
  'Save/Add',
  'Note',
] as const;

const W = SAVE_HEADER.length;

interface Row {
  id: string;
  dispatcher_id: string;
  load_id: string;
  driver: string;
  day: string;
  booked_rate: number;
  driver_rate: number;
  note: string;
  created_by: string;
  created_at: string;
  updated_by: string;
  updated_at: string;
}

function toEntry(r: Row): SaveEntry {
  const amount = saveAmount(r.booked_rate, r.driver_rate);
  return { ...r, amount, kind: saveKind(amount) };
}

/** "MAGNUS" -> "Magnus", "bob/george" -> "Bob/George". */
export function groupTitle(label: string): string {
  return label
    .toLowerCase()
    .replace(/(^|[\s/&-])(\p{L})/gu, (_, a: string, b: string) => a + b.toUpperCase());
}

/** Google's date serial (days since 1899-12-30). */
function dateSerial(day: string): number {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  return (Date.UTC(y, m - 1, d) - Date.UTC(1899, 11, 30)) / 86_400_000;
}

function cell(v: CellValue | null): Schema$CellData {
  if (v === null || v === '') return {};
  if (typeof v === 'number') return { userEnteredValue: { numberValue: v } };
  return { userEnteredValue: { stringValue: String(v) } };
}

const rgb = (hex: string) => ({
  red: parseInt(hex.slice(1, 3), 16) / 255,
  green: parseInt(hex.slice(3, 5), 16) / 255,
  blue: parseInt(hex.slice(5, 7), 16) / 255,
});

/** Look of a new tab: header like the team's board, money and date formats, colored Save/Add. */
export function tabFormat(sheetId: number): Schema$Request[] {
  const col = (c: number, c2 = c + 1) => ({
    sheetId,
    startRowIndex: 1,
    startColumnIndex: c,
    endColumnIndex: c2,
  });
  const fmt = (c: number, type: string, pattern: string): Schema$Request => ({
    repeatCell: {
      range: col(c),
      cell: { userEnteredFormat: { numberFormat: { type, pattern } } },
      fields: 'userEnteredFormat.numberFormat',
    },
  });
  const chip = (text: string, hex: string): Schema$Request => ({
    addConditionalFormatRule: {
      index: 0,
      rule: {
        ranges: [col(7)],
        booleanRule: {
          condition: { type: 'TEXT_EQ', values: [{ userEnteredValue: text }] },
          format: {
            backgroundColor: rgb(hex),
            textFormat: { bold: true, foregroundColor: rgb('#ffffff') },
          },
        },
      },
    },
  });
  const amount = (type: string, hex: string): Schema$Request => ({
    addConditionalFormatRule: {
      index: 0,
      rule: {
        ranges: [col(6)],
        booleanRule: {
          condition: { type, values: [{ userEnteredValue: '0' }] },
          format: { textFormat: { bold: true, foregroundColor: rgb(hex) } },
        },
      },
    },
  });
  const widths = [130, 230, 110, 105, 115, 115, 105, 110, 420];
  return [
    {
      repeatCell: {
        range: {
          sheetId,
          startRowIndex: 0,
          endRowIndex: 1,
          startColumnIndex: 0,
          endColumnIndex: W,
        },
        cell: {
          userEnteredFormat: {
            backgroundColor: rgb('#1d5c63'),
            horizontalAlignment: 'CENTER',
            textFormat: { bold: true, foregroundColor: rgb('#ffffff') },
          },
        },
        // A request's field mask takes full paths; the API refuses the `a(b,c)` form.
        fields:
          'userEnteredFormat.backgroundColor,userEnteredFormat.horizontalAlignment,userEnteredFormat.textFormat',
      },
    },
    {
      repeatCell: {
        range: col(0, W - 1),
        cell: { userEnteredFormat: { horizontalAlignment: 'CENTER' } },
        fields: 'userEnteredFormat.horizontalAlignment',
      },
    },
    fmt(3, 'DATE', 'mm/dd/yyyy'),
    fmt(4, 'CURRENCY', '$#,##0.00'),
    fmt(5, 'CURRENCY', '$#,##0.00'),
    fmt(6, 'CURRENCY', '$#,##0.00;-$#,##0.00'),
    amount('NUMBER_GREATER_THAN_EQ', '#188038'),
    amount('NUMBER_LESS', '#c5221f'),
    chip('Saved', '#1e7e4a'),
    chip('Added', '#c5221f'),
    ...widths.map((px, i): Schema$Request => ({
      updateDimensionProperties: {
        range: { sheetId, dimension: 'COLUMNS', startIndex: i, endIndex: i + 1 },
        properties: { pixelSize: px },
        fields: 'pixelSize',
      },
    })),
    {
      setBasicFilter: {
        filter: { range: { sheetId, startRowIndex: 0, startColumnIndex: 0, endColumnIndex: W } },
      },
    },
  ];
}

export interface SaveBoardDeps {
  db: DB;
  engine: SyncEngine;
  now: () => Date;
  timeoutMs?: number;
  /** The service account's email (to share the old board with). */
  serviceEmail?: string;
}

export class SaveBoard {
  private lastError: string | null = null;
  /** HTTP status of the last failure (403: not shared with the service account). */
  private lastErrorStatus: number | null = null;
  private lastSyncAt: string | null = null;
  private sheet1Checked = false;
  private adoptChecked = false;

  constructor(private readonly d: SaveBoardDeps) {}

  private get st() {
    return this.d.engine.state;
  }
  private get sheetId(): string | undefined {
    return this.d.engine.ids.save;
  }

  private row(id: string): Row | undefined {
    return this.d.db.prepare('SELECT * FROM save_entries WHERE id = ? AND deleted = 0').get(id) as
      Row | undefined;
  }

  private groupRows(groupId: string): Row[] {
    return this.d.db
      .prepare(
        // Rows from the old board first, in their order; then rows entered in the app.
        'SELECT * FROM save_entries WHERE dispatcher_id = ? AND deleted = 0 ORDER BY import_key IS NULL, created_at, id',
      )
      .all(groupId) as Row[];
  }

  /** The groups this user works with: a dispatcher's own, or every active group. */
  private groups(actor: Actor): { dispatcher_id: string; label: string }[] {
    return this.st.ref.dispatchers
      .filter((g) => isAdmin(actor.role) || g.dispatcher_id === actor.dispatcher_id)
      .map((g) => ({ dispatcher_id: g.dispatcher_id, label: g.label }));
  }

  view(actor: Actor): SaveBoardResponse {
    const admin = isAdmin(actor.role);
    const rows = (
      admin
        ? this.d.db.prepare('SELECT * FROM save_entries WHERE deleted = 0').all()
        : actor.dispatcher_id
          ? this.d.db
              .prepare('SELECT * FROM save_entries WHERE deleted = 0 AND dispatcher_id = ?')
              .all(actor.dispatcher_id)
          : []
    ) as Row[];
    const groups = this.groups(actor);
    // Groups that have rows but are archived now still need a name.
    for (const r of rows)
      if (!groups.some((g) => g.dispatcher_id === r.dispatcher_id)) {
        const g = this.st.dispatcher(r.dispatcher_id);
        groups.push({ dispatcher_id: r.dispatcher_id, label: g?.label ?? r.dispatcher_id });
      }
    const ids = new Set(groups.map((g) => g.dispatcher_id));
    const drivers = this.st.ref.drivers
      .filter((dr) => dr.active && dr.truck_id)
      .flatMap((dr) => {
        const t = this.st.ref.trucks.find((x) => x.truck_id === dr.truck_id && x.active);
        return t?.dispatcher_id && ids.has(t.dispatcher_id)
          ? [{ name: dr.name, unit: t.unit, dispatcher_id: t.dispatcher_id }]
          : [];
      });
    return {
      entries: rows
        .map(toEntry)
        .sort((a, b) => b.day.localeCompare(a.day) || b.created_at.localeCompare(a.created_at)),
      groups,
      drivers,
      sheet: this.status(admin),
    };
  }

  /** `admin`: also say what to do when the board cannot use the sheet. */
  status(admin = false): SaveBoardResponse['sheet'] {
    const pending = (
      this.d.db.prepare('SELECT COUNT(*) n FROM save_tabs WHERE dirty > 0').get() as { n: number }
    ).n;
    return {
      connected: !!this.sheetId,
      pending,
      last_sync_at: this.lastSyncAt,
      error: this.lastError,
      hint: admin ? this.hint() : null,
    };
  }

  private hint(): string | null {
    if (!this.sheetId)
      return 'The server has no Save board sheet: add SHEET_SAVE_BOARD_ID to the server settings and restart the board.';
    if (this.lastError === null) return null;
    const s = this.lastErrorStatus;
    if (s === 401 || s === 403)
      return `The board cannot open the Save board sheet. Share it with ${
        this.d.serviceEmail ?? 'the board’s service account'
      } as Editor. The rows already in its tabs then appear here within a minute.`;
    if (s === 404)
      return 'The Save board sheet was not found. Check SHEET_SAVE_BOARD_ID in the server settings.';
    return null;
  }

  private check(actor: Actor, groupId: string | null): void {
    if (actor.read_only) throw new AppError('PERM-004');
    if (!canEditSave(actor, groupId)) throw new AppError('PERM-002');
  }

  /**
   * A new row, or a change. The load ID is checked for a repeat only when it is new or changes
   * (rows brought from the old board may repeat a load and stay editable).
   */
  private validate(
    r: Omit<Row, 'id' | 'created_by' | 'created_at' | 'updated_by' | 'updated_at'>,
    id?: string,
    prev?: Row,
  ): void {
    if (!this.st.dispatcher(r.dispatcher_id))
      throw new AppError('VAL-002', { field: 'dispatcher_id', message: 'Choose a dispatcher.' });
    // A load with only a payment to the driver has a booked rate of 0.
    if (r.booked_rate <= 0 && r.driver_rate <= 0)
      throw new AppError('VAL-002', { field: 'booked_rate', message: 'Enter the booked rate.' });
    if (
      !r.load_id ||
      (prev &&
        prev.load_id.toLowerCase() === r.load_id.toLowerCase() &&
        prev.dispatcher_id === r.dispatcher_id)
    )
      return;
    const dup = this.d.db
      .prepare(
        `SELECT id, day FROM save_entries
         WHERE deleted = 0 AND dispatcher_id = ? AND lower(load_id) = lower(?) AND id != ?`,
      )
      .get(r.dispatcher_id, r.load_id, id ?? '') as { id: string; day: string } | undefined;
    if (dup)
      throw new AppError('VAL-002', {
        field: 'load_id',
        message: `Load ${r.load_id} is already on this Save board. Edit that row instead.`,
      });
  }

  private audit(actor: Actor, id: string, field: string, oldV: string, newV: string): void {
    enqueue(this.d.db, {
      event: makeEvent({
        at: this.d.now(),
        request_id: randomUUID(),
        changed_by: actor.username,
        entity_type: 'save',
        entity_id: id,
        field_name: field,
        old_value: oldV,
        new_value: newV,
        source: 'BOARD',
        version: 0,
      }),
      cells: [],
    });
  }

  private markDirty(groupId: string): void {
    this.d.db
      .prepare(
        `INSERT INTO save_tabs(dispatcher_id, dirty) VALUES(?, 1)
         ON CONFLICT(dispatcher_id) DO UPDATE SET dirty = dirty + 1`,
      )
      .run(groupId);
  }

  private changed(groupIds: string[]): void {
    for (const g of new Set(groupIds))
      this.d.engine.bus.publish('save.updated', { dispatcher_id: g });
  }

  create(actor: Actor, input: z.infer<typeof saveCreateSchema>): SaveEntry {
    const groupId = isAdmin(actor.role) ? (input.dispatcher_id ?? '') : (actor.dispatcher_id ?? '');
    this.check(actor, groupId || null);
    const at = this.d.now().toISOString();
    const n = (
      this.d.db
        .prepare(
          "SELECT MAX(CAST(substr(id, 3) AS INTEGER)) n FROM save_entries WHERE id LIKE 'SV%'",
        )
        .get() as { n: number | null }
    ).n;
    const r: Row = {
      id: `SV${String((n ?? 0) + 1).padStart(6, '0')}`,
      dispatcher_id: groupId,
      load_id: cleanText(input.load_id),
      driver: cleanText(input.driver),
      day: input.day,
      booked_rate: input.booked_rate,
      driver_rate: input.driver_rate,
      note: cleanText(input.note ?? ''),
      created_by: actor.username,
      created_at: at,
      updated_by: actor.username,
      updated_at: at,
    };
    this.validate(r);
    this.d.db.transaction(() => {
      this.d.db
        .prepare(
          `INSERT INTO save_entries(id, dispatcher_id, load_id, driver, day, booked_rate, driver_rate,
             note, created_by, created_at, updated_by, updated_at)
           VALUES(@id, @dispatcher_id, @load_id, @driver, @day, @booked_rate, @driver_rate,
             @note, @created_by, @created_at, @updated_by, @updated_at)`,
        )
        .run(r);
      this.audit(actor, r.id, 'created', '', `${r.load_id} ${r.booked_rate}/${r.driver_rate}`);
      this.markDirty(groupId);
    })();
    this.changed([groupId]);
    return toEntry(r);
  }

  patch(actor: Actor, id: string, input: z.infer<typeof savePatchSchema>): SaveEntry {
    const cur = this.row(id);
    if (!cur) throw new AppError('VAL-004');
    this.check(actor, cur.dispatcher_id);
    if (input.dispatcher_id !== undefined && input.dispatcher_id !== cur.dispatcher_id)
      this.check(actor, input.dispatcher_id); // only admin and CEO move a row to another group
    const next: Row = {
      ...cur,
      ...(input.dispatcher_id !== undefined ? { dispatcher_id: input.dispatcher_id } : {}),
      ...(input.load_id !== undefined ? { load_id: cleanText(input.load_id) } : {}),
      ...(input.driver !== undefined ? { driver: cleanText(input.driver) } : {}),
      ...(input.day !== undefined ? { day: input.day } : {}),
      ...(input.booked_rate !== undefined ? { booked_rate: input.booked_rate } : {}),
      ...(input.driver_rate !== undefined ? { driver_rate: input.driver_rate } : {}),
      ...(input.note !== undefined ? { note: cleanText(input.note) } : {}),
      updated_by: actor.username,
      updated_at: this.d.now().toISOString(),
    };
    this.validate(next, id, cur);
    const fields = (Object.keys(input) as (keyof Row)[]).filter((k) => cur[k] !== next[k]);
    if (fields.length === 0) return toEntry(cur);
    this.d.db.transaction(() => {
      this.d.db
        .prepare(
          `UPDATE save_entries SET dispatcher_id=@dispatcher_id, load_id=@load_id, driver=@driver,
             day=@day, booked_rate=@booked_rate, driver_rate=@driver_rate, note=@note,
             updated_by=@updated_by, updated_at=@updated_at WHERE id=@id`,
        )
        .run(next);
      for (const f of fields) this.audit(actor, id, f, String(cur[f]), String(next[f]));
      this.markDirty(cur.dispatcher_id);
      if (next.dispatcher_id !== cur.dispatcher_id) this.markDirty(next.dispatcher_id);
    })();
    this.changed([cur.dispatcher_id, next.dispatcher_id]);
    return toEntry(next);
  }

  remove(actor: Actor, id: string): void {
    const cur = this.row(id);
    if (!cur) throw new AppError('VAL-004');
    this.check(actor, cur.dispatcher_id);
    this.d.db.transaction(() => {
      this.d.db
        .prepare('UPDATE save_entries SET deleted = 1, updated_by = ?, updated_at = ? WHERE id = ?')
        .run(actor.username, this.d.now().toISOString(), id);
      this.audit(actor, id, 'deleted', cur.load_id, '');
      this.markDirty(cur.dispatcher_id);
    })();
    this.changed([cur.dispatcher_id]);
  }

  // ---------------------------------------------------------------- the old Save Board

  /**
   * Bring the dispatch team's old "Save Board" tab in (admin, CEO). With dry_run only a report.
   * Each row goes to its dispatcher's group (and so to that group's tab); rows already brought
   * in are not added twice.
   */
  async importOld(
    actor: Actor,
    src: { spreadsheet?: string; csv?: string },
    dryRun: boolean,
  ): Promise<SaveImportReport> {
    if (actor.read_only) throw new AppError('PERM-004');
    if (!isAdmin(actor.role)) throw new AppError('PERM-003');
    let tab = 'CSV file';
    let values: unknown[][];
    if (src.csv !== undefined) values = parseCsv(src.csv);
    else ({ tab, values } = await this.readOldSheet(src.spreadsheet ?? ''));
    let parsed: ParsedOldBoard;
    try {
      parsed = parseOldBoard(
        values,
        this.st.ref.dispatchers.map((g) => ({ dispatcher_id: g.dispatcher_id, label: g.label })),
      );
    } catch (err) {
      throw new AppError('VAL-002', {
        field: 'spreadsheet',
        message: `The "${tab}" tab does not look like the Save board: ${(err as Error).message}`,
      });
    }
    const has = this.d.db.prepare('SELECT 1 FROM save_entries WHERE import_key = ?');
    const fresh = parsed.rows.filter((r) => !has.get(r.key));
    const by = new Map<string, SaveImportReport['by_dispatcher'][number]>();
    for (const r of parsed.rows) {
      const label = this.st.dispatcher(r.dispatcher_id)?.label ?? r.dispatcher_id;
      const k = `${r.name.toLowerCase()}|${r.dispatcher_id}`;
      const e = by.get(k) ?? { name: r.name, label, rows: 0, new_rows: 0 };
      e.rows++;
      by.set(k, e);
    }
    for (const r of fresh) by.get(`${r.name.toLowerCase()}|${r.dispatcher_id}`)!.new_rows++;
    if (!dryRun && fresh.length > 0) {
      const at = this.d.now().toISOString();
      const db = this.d.db;
      db.transaction(() => {
        this.insertImported(fresh, actor.username, at);
        this.audit(actor, 'old-board', 'imported', '', `${fresh.length} rows from ${tab}`);
      })();
      this.changed(fresh.map((r) => r.dispatcher_id));
    }
    return {
      dry_run: dryRun,
      tab,
      rows: parsed.rows.length,
      imported: dryRun ? 0 : fresh.length,
      already: parsed.rows.length - fresh.length,
      blank: parsed.blank,
      by_dispatcher: [...by.values()].sort((a, b) => b.rows - a.rows),
      skipped: parsed.skipped,
      fixed: parsed.fixed,
    };
  }

  /** Rows from the old board into SQLite (inside the caller's transaction); their tabs follow. */
  private insertImported(rows: OldRow[], by: string, at: string): void {
    if (rows.length === 0) return;
    const db = this.d.db;
    let n =
      (
        db
          .prepare(
            "SELECT MAX(CAST(substr(id, 3) AS INTEGER)) n FROM save_entries WHERE id LIKE 'SV%'",
          )
          .get() as { n: number | null }
      ).n ?? 0;
    const ins = db.prepare(
      `INSERT INTO save_entries(id, dispatcher_id, load_id, driver, day, booked_rate, driver_rate,
         note, created_by, created_at, updated_by, updated_at, import_key)
       VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const r of rows) {
      n++;
      ins.run(
        `SV${String(n).padStart(6, '0')}`,
        r.dispatcher_id,
        r.load_id,
        r.driver,
        r.day,
        r.booked_rate,
        r.driver_rate,
        r.note,
        by,
        at,
        by,
        at,
        r.key,
      );
    }
    for (const g of new Set(rows.map((r) => r.dispatcher_id))) this.markDirty(g);
  }

  /**
   * A dispatcher's tab that is already in the Save board spreadsheet before the board first
   * writes it (the old board's rows put there by hand) comes into SQLite first, so the board's
   * rewrite keeps those rows and the Save board page shows them. Once per group: after that the
   * board owns the tab. Rows already in SQLite (the same key) are not added twice.
   */
  private async adoptTabs(
    spreadsheetId: string,
    tabs: { sheetId: number; title: string }[],
  ): Promise<void> {
    const owned = new Set(
      (
        this.d.db
          .prepare('SELECT dispatcher_id FROM save_tabs WHERE sheet_id IS NOT NULL')
          .all() as { dispatcher_id: string }[]
      ).map((r) => r.dispatcher_id),
    );
    const client = this.d.engine.client;
    const t = this.d.timeoutMs ?? 30_000;
    const has = this.d.db.prepare('SELECT 1 FROM save_entries WHERE import_key = ?');
    for (const g of this.st.ref.dispatchers) {
      if (owned.has(g.dispatcher_id)) continue;
      const title = groupTitle(g.label);
      const tab = tabs.find((x) => x.title === title);
      if (!tab) continue;
      const res = await withTimeout(
        client.spreadsheets.values.get({
          spreadsheetId,
          range: `'${title.replace(/'/g, "''")}'!A1:I`,
          valueRenderOption: 'FORMATTED_VALUE',
        }),
        t,
        'save board tab rows',
      );
      const values = (res.data.values ?? []) as unknown[][];
      const filled = values.some((r) => r.some((c) => String(c ?? '').trim() !== ''));
      let rows: OldRow[] = [];
      if (filled) {
        try {
          rows = parseOldBoard(values, [], { dispatcher_id: g.dispatcher_id, label: g.label }).rows;
        } catch {
          // Not a Save board table: stop here rather than write over it.
          throw new Error(`The "${title}" tab has rows but no Save board header (Load ID …).`);
        }
      }
      const fresh = rows.filter((r) => !has.get(r.key));
      const at = this.d.now().toISOString();
      this.d.db.transaction(() => {
        this.insertImported(fresh, 'save-sheet', at);
        this.d.db
          .prepare(
            `INSERT INTO save_tabs(dispatcher_id, sheet_id, title, rows_written, dirty)
             VALUES(?, ?, ?, ?, 1)
             ON CONFLICT(dispatcher_id) DO UPDATE SET sheet_id = excluded.sheet_id,
               title = excluded.title, rows_written = MAX(rows_written, excluded.rows_written),
               dirty = dirty + 1`,
          )
          .run(g.dispatcher_id, tab.sheetId, title, Math.max(0, values.length - 1));
        if (fresh.length > 0)
          this.audit(
            { username: 'save-sheet' } as Actor,
            g.dispatcher_id,
            'imported',
            '',
            `${fresh.length} rows from the "${title}" tab`,
          );
      })();
      if (fresh.length > 0) this.changed([g.dispatcher_id]);
    }
  }
  /** The "Save Board" tab of the old spreadsheet, read through the service account. */
  private async readOldSheet(link: string): Promise<{ tab: string; values: unknown[][] }> {
    const spreadsheetId = /\/d\/([A-Za-z0-9_-]{20,})/.exec(link)?.[1] ?? link.trim();
    if (!/^[A-Za-z0-9_-]{20,}$/.test(spreadsheetId))
      throw new AppError('VAL-002', {
        field: 'spreadsheet',
        message: 'Paste the link of the old board (docs.google.com/spreadsheets/d/…).',
      });
    if (spreadsheetId === this.sheetId)
      throw new AppError('VAL-002', {
        field: 'spreadsheet',
        message: 'That is the new Save board. Paste the link of the old board.',
      });
    const client = this.d.engine.client;
    const t = this.d.timeoutMs ?? 30_000;
    try {
      const meta = await withTimeout(
        client.spreadsheets.get({ spreadsheetId, fields: 'sheets.properties' }),
        t,
        'old save board meta',
      );
      const titles = (meta.data.sheets ?? []).map((s) => s.properties?.title ?? '');
      const tab =
        titles.find((x) => x.trim().toLowerCase() === 'save board') ??
        titles.find((x) => /save/i.test(x) && /board/i.test(x));
      if (!tab)
        throw new AppError('VAL-002', {
          field: 'spreadsheet',
          message: 'There is no "Save Board" tab in that spreadsheet.',
        });
      const res = await withTimeout(
        client.spreadsheets.values.get({
          spreadsheetId,
          range: `'${tab.replace(/'/g, "''")}'!A1:L`,
          valueRenderOption: 'FORMATTED_VALUE',
        }),
        t,
        'old save board rows',
      );
      return { tab, values: (res.data.values ?? []) as unknown[][] };
    } catch (err) {
      if (err instanceof AppError) throw err;
      throw new AppError('VAL-002', {
        field: 'spreadsheet',
        message: `The board cannot open that spreadsheet. Share it with ${
          this.d.serviceEmail ?? 'the service account'
        } (Viewer), or upload the "Save Board" tab as a CSV file.`,
      });
    }
  }

  // ---------------------------------------------------------------- the spreadsheet

  /**
   * Rewrite the tab of every group with changes. Returns the number of tabs written.
   * A failure keeps the changes for the next run (every 30 s).
   */
  async syncSheet(): Promise<number> {
    const spreadsheetId = this.sheetId;
    if (!spreadsheetId || this.st.degraded) return 0;
    const dirtyTabs = () =>
      this.d.db.prepare('SELECT * FROM save_tabs WHERE dirty > 0').all() as {
        dispatcher_id: string;
        sheet_id: number | null;
        title: string | null;
        rows_written: number;
        dirty: number;
      }[];
    let dirty = dirtyTabs();
    if (this.adoptChecked && dirty.length === 0) return 0;
    const client = this.d.engine.client;
    const t = this.d.timeoutMs ?? 30_000;
    const budget = this.d.engine.budget;
    let written = 0;
    try {
      const meta = await withTimeout(
        client.spreadsheets.get({ spreadsheetId, fields: 'sheets.properties' }),
        t,
        'save board meta',
      );
      const tabs = (meta.data.sheets ?? []).map((s) => ({
        sheetId: s.properties?.sheetId ?? 0,
        title: s.properties?.title ?? '',
        rowCount: s.properties?.gridProperties?.rowCount ?? 1000,
      }));
      if (!this.adoptChecked) {
        await this.adoptTabs(spreadsheetId, tabs);
        this.adoptChecked = true;
        dirty = dirtyTabs();
      }
      for (const tab of dirty) {
        const g = this.st.dispatcher(tab.dispatcher_id);
        const title = groupTitle(g?.label ?? tab.dispatcher_id);
        const reqs: Schema$Request[] = [];
        let found =
          (tab.sheet_id !== null ? tabs.find((x) => x.sheetId === tab.sheet_id) : undefined) ??
          tabs.find((x) => x.title === title);
        if (!found) {
          if (!budget.tryTake()) break;
          const res = await withTimeout(
            client.spreadsheets.batchUpdate({
              spreadsheetId,
              requestBody: {
                requests: [
                  { addSheet: { properties: { title, gridProperties: { frozenRowCount: 1 } } } },
                ],
              },
            }),
            t,
            'save board tab',
          );
          const sid = res.data.replies?.[0]?.addSheet?.properties?.sheetId ?? 0;
          found = { sheetId: sid, title, rowCount: 1000 };
          tabs.push(found);
          reqs.push(...tabFormat(sid));
        } else if (found.title !== title && !tabs.some((x) => x.title === title)) {
          // The group was renamed: the tab follows.
          reqs.push({
            updateSheetProperties: {
              properties: { sheetId: found.sheetId, title },
              fields: 'title',
            },
          });
          found.title = title;
        }
        const label = groupTitle(g?.label ?? tab.dispatcher_id);
        const rows = this.groupRows(tab.dispatcher_id).map((r) => {
          const e = toEntry(r);
          return [
            e.load_id,
            e.driver,
            label,
            e.day ? dateSerial(e.day) : '',
            e.booked_rate,
            e.driver_rate,
            e.amount,
            e.kind,
            e.note,
          ] as CellValue[];
        });
        const grid = [[...SAVE_HEADER] as CellValue[], ...rows];
        const end = Math.max(grid.length, tab.rows_written + 1);
        if (end > found.rowCount) {
          reqs.push({
            appendDimension: {
              sheetId: found.sheetId,
              dimension: 'ROWS',
              length: end - found.rowCount + 500,
            },
          });
          found.rowCount = end + 500;
        }
        reqs.push({
          updateCells: {
            range: {
              sheetId: found.sheetId,
              startRowIndex: 0,
              endRowIndex: end,
              startColumnIndex: 0,
              endColumnIndex: W,
            },
            rows: grid.map((r) => ({ values: r.map(cell) })),
            fields: 'userEnteredValue',
          },
        });
        if (!budget.tryTake()) break;
        await withTimeout(
          client.spreadsheets.batchUpdate({ spreadsheetId, requestBody: { requests: reqs } }),
          t,
          'save board write',
        );
        // Changes made while writing stay dirty for the next run.
        this.d.db
          .prepare(
            `UPDATE save_tabs SET sheet_id = ?, title = ?, rows_written = ?, synced_at = ?,
               dirty = CASE WHEN dirty = ? THEN 0 ELSE dirty END
             WHERE dispatcher_id = ?`,
          )
          .run(
            found.sheetId,
            title,
            rows.length,
            this.d.now().toISOString(),
            tab.dirty,
            tab.dispatcher_id,
          );
        written++;
      }
      await this.dropEmptySheet1(spreadsheetId, tabs);
      this.lastError = null;
      this.lastErrorStatus = null;
      this.lastSyncAt = this.d.now().toISOString();
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : String(err);
      this.lastErrorStatus = errorStatus(err);
    }
    return written;
  }

  /** The new spreadsheet's empty "Sheet1" goes once a dispatcher tab exists. */
  private async dropEmptySheet1(
    spreadsheetId: string,
    tabs: { sheetId: number; title: string }[],
  ): Promise<void> {
    if (this.sheet1Checked) return;
    const s1 = tabs.find((x) => /^(Sheet1|Лист1|Sayfa1|Feuille 1|Hoja 1)$/.test(x.title));
    const ours = (
      this.d.db.prepare('SELECT sheet_id FROM save_tabs WHERE sheet_id IS NOT NULL').all() as {
        sheet_id: number;
      }[]
    ).map((r) => r.sheet_id);
    if (!s1) {
      this.sheet1Checked = true;
      return;
    }
    if (!tabs.some((x) => ours.includes(x.sheetId))) return;
    const client = this.d.engine.client;
    const t = this.d.timeoutMs ?? 30_000;
    const v = await withTimeout(
      client.spreadsheets.values.get({ spreadsheetId, range: `'${s1.title}'!A1:J20` }),
      t,
      'save board Sheet1',
    );
    this.sheet1Checked = true;
    const empty = (v.data.values ?? []).every((r) =>
      (r as unknown[]).every((c) => c === '' || c === null || c === undefined),
    );
    if (!empty || !this.d.engine.budget.tryTake()) return;
    await withTimeout(
      client.spreadsheets.batchUpdate({
        spreadsheetId,
        requestBody: { requests: [{ deleteSheet: { sheetId: s1.sheetId } }] },
      }),
      t,
      'save board drop Sheet1',
    );
  }
}
