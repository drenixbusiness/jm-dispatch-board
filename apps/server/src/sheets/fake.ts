/**
 * In-memory fake of the Google Sheets API, with the same request/response shapes.
 * Used by unit, integration, API and e2e tests. NEVER used in production
 * (main.ts refuses JM_FAKE_SHEETS when NODE_ENV=production).
 *
 * It can simulate: 429 and 5xx, timeouts where the request WAS applied but the response
 * was lost, a 400 caused by one specific request, quota counting (60 writes/min/user),
 * manual edits by a "human", moved rows, and formula/hyperlink injection.
 */
import type {
  CallOptions,
  CellValue,
  Schema$CellData,
  Schema$Request,
  Schema$Spreadsheet,
  SheetsClient,
  ValueRenderOption,
} from './client.js';
import { colLetter } from './layout.js';

interface Cell {
  v: CellValue | null;
  f?: string;
  note?: string;
}

interface FakeSheet {
  sheetId: number;
  title: string;
  index: number;
  hidden: boolean;
  tabColor?: unknown;
  frozenRows: number;
  frozenCols: number;
  rows: Cell[][];
  hiddenCols: Set<number>;
  protectedRanges: {
    protectedRangeId: number;
    range: unknown;
    warningOnly: boolean;
    description?: string;
  }[];
  conditionalFormats: unknown[];
  dataValidation: unknown[];
  colWidths: Map<number, number>;
  /** Merged ranges, 0-based and end-exclusive like the API's GridRange. */
  merges: { r0: number; r1: number; c0: number; c1: number }[];
  /** copyPaste requests that landed on this tab (formats are not simulated). */
  pastes: { from: number; fromRows: [number, number]; rows: [number, number]; type: string }[];
}

interface FakeBook {
  spreadsheetId: string;
  title: string;
  sheets: FakeSheet[];
}

export type FailureKind = 429 | 500 | 503 | 400 | 403 | 'timeout' | 'timeout-before-apply';

interface Failure {
  kind: FailureKind;
  /** Only fail calls of this type. */
  on?: 'write' | 'read' | 'any';
}

export interface CallRecord {
  at: number;
  type: 'read' | 'write';
  method: string;
  spreadsheetId: string;
}

function apiError(status: number, message: string): Error {
  const e = new Error(message) as Error & {
    status: number;
    code: number;
    response: { status: number };
  };
  e.status = status;
  e.code = status;
  e.response = { status };
  return e;
}

interface A1 {
  tab: string;
  r1: number; // 0-based inclusive
  c1: number;
  r2: number; // 0-based inclusive, Infinity = open
  c2: number;
}

function colIndex(letters: string): number {
  let n = 0;
  for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

export function parseA1(range: string): A1 {
  let tab = range;
  let ref = '';
  const bang = range.lastIndexOf('!');
  if (bang >= 0) {
    tab = range.slice(0, bang);
    ref = range.slice(bang + 1);
  }
  if (tab.startsWith("'") && tab.endsWith("'")) tab = tab.slice(1, -1).replace(/''/g, "'");
  if (!ref) return { tab, r1: 0, c1: 0, r2: Infinity, c2: Infinity };
  const [a, b] = ref.split(':');
  const cell = (s: string) => {
    const m = /^([A-Za-z]*)(\d*)$/.exec(s);
    if (!m) throw apiError(400, `Unable to parse range: ${range}`);
    return { c: m[1] ? colIndex(m[1]) : null, r: m[2] ? Number(m[2]) - 1 : null };
  };
  const p1 = cell(a ?? '');
  const p2 = b !== undefined ? cell(b) : p1;
  return {
    tab,
    r1: p1.r ?? 0,
    c1: p1.c ?? 0,
    r2: p2.r ?? Infinity,
    c2: p2.c ?? Infinity,
  };
}

const clone = <T>(x: T): T => structuredClone(x);

export class FakeSheets implements SheetsClient {
  private books = new Map<string, FakeBook>();
  private failures: Failure[] = [];
  private rejectRules: ((req: Schema$Request[]) => boolean)[] = [];
  private nextSheetId = 1000;
  private nextProtId = 1;
  calls: CallRecord[] = [];
  /** Simulated latency per call (ms). */
  latencyMs = 0;
  /** Clock used for call timestamps and quota (tests can control it). */
  clock: () => number = Date.now;
  /** Enforce the real per-user write limit (60/min) by answering 429. */
  enforceQuota = true;

  constructor(ids: string[] = []) {
    for (const id of ids) this.createSpreadsheet(id);
  }

  // ---------- test controls ----------

  createSpreadsheet(id: string, title = id): void {
    if (!this.books.has(id)) this.books.set(id, { spreadsheetId: id, title, sheets: [] });
  }

  /** The next matching call(s) fail. */
  failNext(kind: FailureKind, times = 1, on: Failure['on'] = 'write'): void {
    for (let i = 0; i < times; i++) this.failures.push({ kind, on });
  }

  clearFailures(): void {
    this.failures = [];
  }

  /** Answer 400 for any batchUpdate whose requests match. */
  rejectBatchWhen(rule: (requests: Schema$Request[]) => boolean): void {
    this.rejectRules.push(rule);
  }

  clearRejectRules(): void {
    this.rejectRules = [];
  }

  writeCallsSince(ms: number, now = this.clock()): number {
    return this.calls.filter((c) => c.type === 'write' && c.at > now - ms).length;
  }

  maxWritesInAnyMinute(): number {
    const w = this.calls.filter((c) => c.type === 'write').map((c) => c.at);
    let best = 0;
    for (let i = 0, j = 0; i < w.length; i++) {
      while ((w[i] as number) - (w[j] as number) >= 60_000) j++;
      best = Math.max(best, i - j + 1);
    }
    return best;
  }

  /** A person types into a cell (no quota, no failures). Strings starting with "=" become formulas. */
  humanEdit(spreadsheetId: string, tab: string, a1: string, value: CellValue | null): void {
    const sh = this.sheet(this.book(spreadsheetId), tab);
    const r = parseA1(`${tab}!${a1}`);
    const cell: Cell =
      typeof value === 'string' && value.startsWith('=')
        ? { v: null, f: value }
        : { v: value === '' ? null : value };
    this.setCell(sh, r.r1, r.c1, cell);
  }

  /** A person inserts an empty row above `row1` (1-based): everything below moves down. */
  humanInsertRow(spreadsheetId: string, tab: string, row1: number): void {
    const sh = this.sheet(this.book(spreadsheetId), tab);
    sh.rows.splice(row1 - 1, 0, []);
  }

  /** A person deletes a row (1-based). */
  humanDeleteRow(spreadsheetId: string, tab: string, row1: number): void {
    const sh = this.sheet(this.book(spreadsheetId), tab);
    sh.rows.splice(row1 - 1, 1);
  }

  /** Read without counting as an API call (for assertions). */
  peek(spreadsheetId: string, range: string, render: ValueRenderOption = 'FORMULA'): CellValue[][] {
    const book = this.book(spreadsheetId);
    return this.readRange(book, range, render);
  }

  peekSheet(spreadsheetId: string, tab: string): Readonly<FakeSheet> | undefined {
    return this.books.get(spreadsheetId)?.sheets.find((s) => s.title === tab);
  }

  tabTitles(spreadsheetId: string): string[] {
    return [...this.book(spreadsheetId).sheets]
      .sort((a, b) => a.index - b.index)
      .map((s) => s.title);
  }

  // ---------- SheetsClient ----------

  spreadsheets = {
    get: (
      params: { spreadsheetId: string; fields?: string; includeGridData?: boolean },
      opts?: CallOptions,
    ) =>
      this.call('read', 'get', params.spreadsheetId, opts, () => ({
        data: this.describe(params.spreadsheetId),
      })),

    batchUpdate: (
      params: { spreadsheetId: string; requestBody: { requests: Schema$Request[] } },
      opts?: CallOptions,
    ) =>
      this.call('write', 'batchUpdate', params.spreadsheetId, opts, () => {
        for (const rule of this.rejectRules) {
          if (rule(params.requestBody.requests))
            throw apiError(400, 'Invalid requests (fake rule)');
        }
        const book = this.book(params.spreadsheetId);
        const draft = clone(book);
        const replies: unknown[] = [];
        for (const req of params.requestBody.requests) replies.push(this.apply(draft, req));
        this.books.set(params.spreadsheetId, draft);
        return { data: { spreadsheetId: params.spreadsheetId, replies: replies as never[] } };
      }),

    values: {
      batchGet: (
        params: { spreadsheetId: string; ranges: string[]; valueRenderOption?: ValueRenderOption },
        opts?: CallOptions,
      ) =>
        this.call('read', 'values.batchGet', params.spreadsheetId, opts, () => {
          const book = this.book(params.spreadsheetId);
          return {
            data: {
              spreadsheetId: params.spreadsheetId,
              valueRanges: params.ranges.map((range) => ({
                range,
                majorDimension: 'ROWS',
                values: this.readRange(book, range, params.valueRenderOption ?? 'FORMATTED_VALUE'),
              })),
            },
          };
        }),

      get: (
        params: { spreadsheetId: string; range: string; valueRenderOption?: ValueRenderOption },
        opts?: CallOptions,
      ) =>
        this.call('read', 'values.get', params.spreadsheetId, opts, () => ({
          data: {
            range: params.range,
            majorDimension: 'ROWS',
            values: this.readRange(
              this.book(params.spreadsheetId),
              params.range,
              params.valueRenderOption ?? 'FORMATTED_VALUE',
            ),
          },
        })),

      batchUpdate: (
        params: {
          spreadsheetId: string;
          requestBody: {
            valueInputOption: 'RAW' | 'USER_ENTERED';
            data: { range: string; values: CellValue[][] }[];
          };
        },
        opts?: CallOptions,
      ) =>
        this.call('write', 'values.batchUpdate', params.spreadsheetId, opts, () => {
          const draft = clone(this.book(params.spreadsheetId));
          let cells = 0;
          for (const d of params.requestBody.data) {
            cells += this.writeValues(
              draft,
              d.range,
              d.values,
              params.requestBody.valueInputOption,
            );
          }
          this.books.set(params.spreadsheetId, draft);
          return { data: { spreadsheetId: params.spreadsheetId, totalUpdatedCells: cells } };
        }),

      append: (
        params: {
          spreadsheetId: string;
          range: string;
          valueInputOption: 'RAW' | 'USER_ENTERED';
          requestBody: { values: CellValue[][] };
        },
        opts?: CallOptions,
      ) =>
        this.call('write', 'values.append', params.spreadsheetId, opts, () => {
          const draft = clone(this.book(params.spreadsheetId));
          const r = parseA1(params.range);
          const sh = this.sheet(draft, r.tab);
          const start = this.lastDataRow(sh) + 1;
          const range = `'${r.tab}'!A${start + 1}`;
          this.writeValues(draft, range, params.requestBody.values, params.valueInputOption);
          this.books.set(params.spreadsheetId, draft);
          const end = start + params.requestBody.values.length;
          return {
            data: {
              spreadsheetId: params.spreadsheetId,
              updates: {
                updatedRange: `'${r.tab}'!A${start + 1}:A${end}`,
                updatedRows: params.requestBody.values.length,
              },
            },
          };
        }),
    },
  };

  // ---------- internals ----------

  private async call<T>(
    type: 'read' | 'write',
    method: string,
    spreadsheetId: string,
    _opts: CallOptions | undefined,
    fn: () => T,
  ): Promise<T> {
    const now = this.clock();
    this.calls.push({ at: now, type, method, spreadsheetId });
    if (this.latencyMs > 0) await new Promise((r) => setTimeout(r, this.latencyMs));
    if (this.enforceQuota && this.writeCallsSince(60_000, now) > 60 && type === 'write') {
      throw apiError(429, 'Quota exceeded (fake: >60 writes/min)');
    }
    const idx = this.failures.findIndex((f) => f.on === 'any' || f.on === type);
    if (idx >= 0) {
      const f = this.failures.splice(idx, 1)[0] as Failure;
      if (f.kind === 'timeout') {
        // Applied by "Google", but the response never arrives.
        fn();
        return new Promise<T>(() => undefined);
      }
      if (f.kind === 'timeout-before-apply') return new Promise<T>(() => undefined);
      throw apiError(
        f.kind,
        f.kind === 403 ? 'The caller does not have permission' : `Fake failure ${f.kind}`,
      );
    }
    if (!this.books.has(spreadsheetId)) throw apiError(404, 'Requested entity was not found.');
    return fn();
  }

  private book(id: string): FakeBook {
    const b = this.books.get(id);
    if (!b) throw apiError(404, 'Requested entity was not found.');
    return b;
  }

  private sheet(book: FakeBook, title: string): FakeSheet {
    const s = book.sheets.find((x) => x.title === title);
    if (!s) throw apiError(400, `Unable to parse range: ${title}`);
    return s;
  }

  private sheetById(book: FakeBook, id: number | null | undefined): FakeSheet {
    const s = book.sheets.find((x) => x.sheetId === (id ?? 0));
    if (!s) throw apiError(400, `No grid with id: ${id}`);
    return s;
  }

  private setCell(sh: FakeSheet, r: number, c: number, cell: Cell): void {
    while (sh.rows.length <= r) sh.rows.push([]);
    const row = sh.rows[r] as Cell[];
    while (row.length <= c) row.push({ v: null });
    row[c] = cell;
  }

  private lastDataRow(sh: FakeSheet): number {
    for (let r = sh.rows.length - 1; r >= 0; r--) {
      if ((sh.rows[r] ?? []).some((c) => c.v !== null || c.f)) return r;
    }
    return -1;
  }

  private render(cell: Cell | undefined, mode: ValueRenderOption): CellValue {
    if (!cell) return '';
    if (cell.f) return mode === 'FORMULA' ? cell.f : '';
    if (cell.v === null) return '';
    if (mode === 'FORMATTED_VALUE')
      return typeof cell.v === 'boolean' ? (cell.v ? 'TRUE' : 'FALSE') : String(cell.v);
    return cell.v;
  }

  private readRange(book: FakeBook, range: string, mode: ValueRenderOption): CellValue[][] {
    const r = parseA1(range);
    const sh = this.sheet(book, r.tab);
    const lastRow = Math.min(r.r2, sh.rows.length - 1);
    const out: CellValue[][] = [];
    for (let i = r.r1; i <= lastRow; i++) {
      const row = sh.rows[i] ?? [];
      const lastCol = Math.min(r.c2, row.length - 1);
      const vals: CellValue[] = [];
      for (let j = r.c1; j <= lastCol; j++) vals.push(this.render(row[j], mode));
      while (vals.length > 0 && vals[vals.length - 1] === '') vals.pop();
      out.push(vals);
    }
    while (out.length > 0 && (out[out.length - 1] as CellValue[]).length === 0) out.pop();
    return out;
  }

  private toCell(value: CellValue | null | undefined, input: 'RAW' | 'USER_ENTERED'): Cell {
    if (value === null || value === undefined || value === '') return { v: null };
    if (input === 'USER_ENTERED' && typeof value === 'string') {
      if (value.startsWith('=')) return { v: null, f: value };
      if (/^-?\d+(\.\d+)?$/.test(value)) return { v: Number(value) };
    }
    return { v: value };
  }

  private writeValues(
    book: FakeBook,
    range: string,
    values: CellValue[][],
    input: 'RAW' | 'USER_ENTERED',
  ): number {
    const r = parseA1(range);
    const sh = this.sheet(book, r.tab);
    let n = 0;
    values.forEach((row, i) =>
      row.forEach((v, j) => {
        this.setCell(sh, r.r1 + i, r.c1 + j, this.toCell(v, input));
        n++;
      }),
    );
    return n;
  }

  private cellFromData(cd: Schema$CellData | undefined): Cell {
    const uv = cd?.userEnteredValue;
    if (!uv) return { v: null };
    if (uv.formulaValue) return { v: null, f: uv.formulaValue };
    if (uv.stringValue !== undefined && uv.stringValue !== null)
      return { v: uv.stringValue === '' ? null : uv.stringValue };
    if (uv.numberValue !== undefined && uv.numberValue !== null) return { v: uv.numberValue };
    if (uv.boolValue !== undefined && uv.boolValue !== null) return { v: uv.boolValue };
    return { v: null };
  }

  private describe(id: string): Schema$Spreadsheet {
    const book = this.book(id);
    return {
      spreadsheetId: id,
      properties: { title: book.title },
      sheets: [...book.sheets]
        .sort((a, b) => a.index - b.index)
        .map((s) => ({
          properties: {
            sheetId: s.sheetId,
            title: s.title,
            index: s.index,
            hidden: s.hidden,
            gridProperties: {
              rowCount: Math.max(1000, s.rows.length),
              columnCount: 26,
              frozenRowCount: s.frozenRows,
              frozenColumnCount: s.frozenCols,
            },
          },
          protectedRanges: s.protectedRanges.map((p) => clone(p)) as never,
          conditionalFormats: s.conditionalFormats.length
            ? (clone(s.conditionalFormats) as never)
            : undefined,
        })),
    };
  }

  private reindex(book: FakeBook): void {
    [...book.sheets].sort((a, b) => a.index - b.index).forEach((s, i) => (s.index = i));
  }

  /** Apply one batchUpdate request to a draft book. Unknown request types answer 400. */
  private apply(book: FakeBook, req: Schema$Request): unknown {
    if (req.addSheet) {
      const p = req.addSheet.properties ?? {};
      const title = p.title ?? `Sheet${book.sheets.length + 1}`;
      if (book.sheets.some((s) => s.title === title)) {
        throw apiError(400, `A sheet with the name "${title}" already exists.`);
      }
      const sheetId = p.sheetId ?? this.nextSheetId++;
      const index = p.index ?? book.sheets.length;
      for (const s of book.sheets) if (s.index >= index) s.index++;
      const sh: FakeSheet = {
        sheetId,
        title,
        index,
        hidden: p.hidden ?? false,
        tabColor: p.tabColor,
        frozenRows: p.gridProperties?.frozenRowCount ?? 0,
        frozenCols: p.gridProperties?.frozenColumnCount ?? 0,
        rows: [],
        hiddenCols: new Set(),
        protectedRanges: [],
        conditionalFormats: [],
        dataValidation: [],
        colWidths: new Map(),
        merges: [],
        pastes: [],
      };
      book.sheets.push(sh);
      this.reindex(book);
      return { addSheet: { properties: { sheetId, title, index: sh.index } } };
    }
    if (req.duplicateSheet) {
      const d = req.duplicateSheet;
      const src = this.sheetById(book, d.sourceSheetId);
      const title = d.newSheetName ?? `Copy of ${src.title}`;
      if (book.sheets.some((s) => s.title === title))
        throw apiError(400, `A sheet with the name "${title}" already exists.`);
      const sheetId = d.newSheetId ?? this.nextSheetId++;
      if (book.sheets.some((s) => s.sheetId === sheetId))
        throw apiError(400, `A sheet with the id ${sheetId} already exists.`);
      const index = d.insertSheetIndex ?? book.sheets.length;
      for (const s of book.sheets) if (s.index >= index) s.index++;
      const copy: FakeSheet = {
        ...clone(src),
        sheetId,
        title,
        index,
        protectedRanges: [],
        pastes: [],
      };
      // Rules and merges now point at the copy.
      copy.conditionalFormats = copy.conditionalFormats.map((r) => {
        const rule = r as { ranges?: { sheetId?: number }[] };
        return { ...rule, ranges: (rule.ranges ?? []).map((g) => ({ ...g, sheetId })) };
      });
      book.sheets.push(copy);
      this.reindex(book);
      return { duplicateSheet: { properties: { sheetId, title, index: copy.index } } };
    }
    if (req.deleteSheet) {
      const sh = this.sheetById(book, req.deleteSheet.sheetId);
      book.sheets = book.sheets.filter((s) => s !== sh);
      this.reindex(book);
      return {};
    }
    if (req.updateSheetProperties) {
      const p = req.updateSheetProperties.properties ?? {};
      const sh = this.sheetById(book, p.sheetId);
      const fields = (req.updateSheetProperties.fields ?? '*').split(',');
      const has = (f: string) => fields.includes('*') || fields.some((x) => x.trim().startsWith(f));
      if (has('title') && p.title) {
        if (book.sheets.some((s) => s !== sh && s.title === p.title))
          throw apiError(400, 'Duplicate title');
        sh.title = p.title;
      }
      if (has('hidden') && p.hidden !== undefined && p.hidden !== null) sh.hidden = p.hidden;
      if (has('index') && p.index !== undefined && p.index !== null) {
        const others = [...book.sheets].filter((s) => s !== sh).sort((a, b) => a.index - b.index);
        others.splice(p.index, 0, sh);
        others.forEach((s, i) => (s.index = i));
      }
      if (has('gridProperties.frozenRowCount'))
        sh.frozenRows = p.gridProperties?.frozenRowCount ?? 0;
      if (has('gridProperties.frozenColumnCount'))
        sh.frozenCols = p.gridProperties?.frozenColumnCount ?? 0;
      if (has('tabColor')) sh.tabColor = p.tabColor;
      return {};
    }
    if (req.updateCells) {
      const u = req.updateCells;
      const sheetId = u.start?.sheetId ?? u.range?.sheetId;
      const sh = this.sheetById(book, sheetId);
      const r0 = u.start?.rowIndex ?? u.range?.startRowIndex ?? 0;
      const c0 = u.start?.columnIndex ?? u.range?.startColumnIndex ?? 0;
      if (u.range && (u.fields === '*' || (u.fields ?? '').includes('userEnteredValue'))) {
        // With a range, cells not covered by `rows` are cleared (real API behaviour).
        const r1 = Math.min(u.range.endRowIndex ?? sh.rows.length, sh.rows.length);
        for (let r = r0; r < r1; r++) {
          const row = sh.rows[r] ?? [];
          const c1 = Math.min(u.range.endColumnIndex ?? row.length, row.length);
          for (let c = c0; c < c1; c++) row[c] = { v: null };
        }
      }
      (u.rows ?? []).forEach((row, i) =>
        (row.values ?? []).forEach((cd, j) => {
          if (cd && Object.keys(cd).length > 0 && cd.userEnteredValue !== undefined) {
            this.setCell(sh, r0 + i, c0 + j, this.cellFromData(cd));
          } else if (
            cd &&
            (u.fields ?? '').includes('userEnteredValue') &&
            cd.userEnteredValue === undefined
          ) {
            // explicit clear
            this.setCell(sh, r0 + i, c0 + j, { v: null });
          }
        }),
      );
      return {};
    }
    if (req.appendCells) {
      const sh = this.sheetById(book, req.appendCells.sheetId);
      const start = this.lastDataRow(sh) + 1;
      (req.appendCells.rows ?? []).forEach((row, i) =>
        (row.values ?? []).forEach((cd, j) =>
          this.setCell(sh, start + i, j, this.cellFromData(cd)),
        ),
      );
      return {};
    }
    if (req.deleteDimension) {
      const rg = req.deleteDimension.range;
      const sh = this.sheetById(book, rg?.sheetId);
      if (rg?.dimension === 'ROWS') {
        const s = rg.startIndex ?? 0;
        const e = rg.endIndex ?? sh.rows.length;
        sh.rows.splice(s, e - s);
      }
      return {};
    }
    if (req.insertDimension) {
      const rg = req.insertDimension.range;
      const sh = this.sheetById(book, rg?.sheetId);
      if (rg?.dimension === 'ROWS') {
        const s = rg.startIndex ?? 0;
        const e = rg.endIndex ?? s;
        sh.rows.splice(s, 0, ...Array.from({ length: e - s }, () => [] as Cell[]));
      }
      return {};
    }
    if (req.updateDimensionProperties) {
      const u = req.updateDimensionProperties;
      const rg = u.range;
      const sh = this.sheetById(book, rg?.sheetId);
      if (rg?.dimension === 'COLUMNS') {
        for (let c = rg.startIndex ?? 0; c < (rg.endIndex ?? 26); c++) {
          if (u.properties?.hiddenByUser === true) sh.hiddenCols.add(c);
          if (u.properties?.hiddenByUser === false) sh.hiddenCols.delete(c);
          if (u.properties?.pixelSize) sh.colWidths.set(c, u.properties.pixelSize);
        }
      }
      return {};
    }
    if (req.addProtectedRange) {
      const pr = req.addProtectedRange.protectedRange ?? {};
      const sh = this.sheetById(book, pr.range?.sheetId);
      const id = this.nextProtId++;
      sh.protectedRanges.push({
        protectedRangeId: id,
        range: clone(pr.range),
        warningOnly: pr.warningOnly ?? false,
        description: pr.description ?? undefined,
      });
      return { addProtectedRange: { protectedRange: { protectedRangeId: id } } };
    }
    if (req.deleteProtectedRange) {
      const id = req.deleteProtectedRange.protectedRangeId;
      let found = false;
      for (const s of book.sheets) {
        const before = s.protectedRanges.length;
        s.protectedRanges = s.protectedRanges.filter((p) => p.protectedRangeId !== id);
        if (s.protectedRanges.length !== before) found = true;
      }
      if (!found) throw apiError(400, `No protected range with id ${id}`);
      return {};
    }
    if (req.addConditionalFormatRule) {
      const rule = req.addConditionalFormatRule.rule;
      const sid = rule?.ranges?.[0]?.sheetId;
      this.sheetById(book, sid).conditionalFormats.push(clone(rule));
      return {};
    }
    if (req.updateConditionalFormatRule) {
      const u = req.updateConditionalFormatRule;
      const sh = this.sheetById(book, u.sheetId);
      const i = u.index ?? 0;
      if (i >= sh.conditionalFormats.length) throw apiError(400, 'No conditional format at index');
      sh.conditionalFormats[i] = clone(u.rule);
      return {};
    }
    if (req.deleteConditionalFormatRule) {
      const sh = this.sheetById(book, req.deleteConditionalFormatRule.sheetId);
      const i = req.deleteConditionalFormatRule.index ?? 0;
      if (i >= sh.conditionalFormats.length) throw apiError(400, 'No conditional format at index');
      sh.conditionalFormats.splice(i, 1);
      return {};
    }
    if (req.setDataValidation) {
      const sh = this.sheetById(book, req.setDataValidation.range?.sheetId);
      sh.dataValidation.push(clone(req.setDataValidation));
      return {};
    }
    if (req.copyPaste) {
      const { source, destination, pasteType } = req.copyPaste;
      this.sheetById(book, source?.sheetId); // a missing source tab is a 400, as in Google
      this.sheetById(book, destination?.sheetId).pastes.push({
        from: source?.sheetId ?? 0,
        fromRows: [source?.startRowIndex ?? 0, source?.endRowIndex ?? 0],
        rows: [destination?.startRowIndex ?? 0, destination?.endRowIndex ?? 0],
        type: pasteType ?? 'PASTE_NORMAL',
      });
      return {};
    }
    if (req.mergeCells || req.unmergeCells) {
      const rg = (req.mergeCells ?? req.unmergeCells)?.range;
      const sh = this.sheetById(book, rg?.sheetId);
      const m = {
        r0: rg?.startRowIndex ?? 0,
        r1: rg?.endRowIndex ?? Number.MAX_SAFE_INTEGER,
        c0: rg?.startColumnIndex ?? 0,
        c1: rg?.endColumnIndex ?? Number.MAX_SAFE_INTEGER,
      };
      const meets = (o: typeof m) => o.r0 < m.r1 && m.r0 < o.r1 && o.c0 < m.c1 && m.c0 < o.c1;
      if (req.unmergeCells) {
        sh.merges = sh.merges.filter((o) => !meets(o));
        return {};
      }
      // Google refuses a merge that overlaps an existing one.
      if (sh.merges.some(meets))
        throw apiError(
          400,
          'You must select all cells in a merged range to merge or unmerge them.',
        );
      sh.merges.push(m);
      return {};
    }
    // Formatting-only requests: accepted, no visible state in the fake.
    const formatting = [
      'repeatCell',
      'updateBorders',
      'autoResizeDimensions',
      'updateSpreadsheetProperties',
      'setBasicFilter',
      'clearBasicFilter',
      'appendDimension',
    ] as const;
    for (const k of formatting) if (req[k]) return {};
    throw apiError(400, `Fake does not support request: ${Object.keys(req).join(',')}`);
  }
}

/** Helper for tests: A1 address of a 0-based cell. */
export function a1(row0: number, col0: number): string {
  return `${colLetter(col0)}${row0 + 1}`;
}
