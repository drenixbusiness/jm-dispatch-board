/**
 * The look of the Today and Yesterday tabs, copied from the dispatch team's original sheet
 * ("JM LLC Dispatch board"): a teal block with the company and the counters (rows 1-11), a dark
 * title row (12), a gray merged row per dispatcher, white truck rows, the status colors of the
 * original dropdown, its column widths and row heights, and a filter on the title row.
 *
 * Pure: builds Sheets API requests, never calls Google. `staticLayout` resets a tab and applies
 * everything that does not depend on the trucks; `rowLayout` formats the truck and dispatcher
 * rows of one grid and runs with every rebuild (dispatcher rows move when trucks change).
 *
 * When the Board has the hidden "Today style" tab (a copy of the original Today, made by
 * `tools/import-style`), both paste the look from it with Google's own copy: fonts, borders and
 * the dropdowns with their colors, which the API can neither read nor write. Without it (tests,
 * a new install) they build the same look by hand, with the status colors as conditional formats.
 */
import { MAX_LOAD_DAYS, STATUSES } from '@jm/shared';
import type { CellValue, Schema$CellData, Schema$Request } from './client.js';
import {
  q,
  colLetter,
  TABS,
  TODAY_COLS,
  TODAY_FIRST_DATA_ROW,
  TODAY_HEADER_LABELS,
  TODAY_HEADER_ROW,
  TODAY_MAX_ROW,
  TODAY_WIDTH,
} from './layout.js';

/**
 * A formula the board itself writes (counters, Plan Reach). Every other text is written as plain
 * text, so a note typed as "=HYPERLINK(...)" never becomes a formula in the Sheet.
 */
export interface Formula {
  formula: string;
}
export const fx = (formula: string): Formula => ({ formula });
export type GridCell = CellValue | Formula | null;

export function toCellData(v: GridCell | undefined): Schema$CellData {
  if (v === null || v === undefined || v === '') return {};
  if (typeof v === 'object') return { userEnteredValue: { formulaValue: v.formula } };
  if (typeof v === 'number') return { userEnteredValue: { numberValue: v } };
  if (typeof v === 'boolean') return { userEnteredValue: { boolValue: v } };
  return { userEnteredValue: { stringValue: v } };
}

type Color = { red: number; green: number; blue: number };
export function rgb(hex: string): Color {
  const v = hex.replace('#', '');
  return {
    red: parseInt(v.slice(0, 2), 16) / 255,
    green: parseInt(v.slice(2, 4), 16) / 255,
    blue: parseInt(v.slice(4, 6), 16) / 255,
  };
}

/** Colors of the original sheet. */
export const SHEET_COLORS = {
  teal: '#008373',
  title: '#00483f',
  group: '#efefef',
  total: '#efefef',
  white: '#ffffff',
  divider: '#b7b7b7',
};

/** Column widths of the original sheet, A..N (O..R are hidden). */
export const TODAY_COL_WIDTHS = [20, 268, 65, 70, 264, 209, 200, 253, 218, 200, 79, 185, 337, 221];

/**
 * Status colors of the original sheet's dropdown, measured from its PDF export (Google's API
 * cannot read or set dropdown colors, so the board uses conditional formatting with the same
 * values). RE-UPDATE and UPCOMING have no color there either.
 */
export const SHEET_STATUS_COLORS: Record<string, { bg: string; fg: string }> = {
  'LOAD ISSUE': { bg: '#753800', fg: '#ffc8aa' },
  RESERVED: { bg: '#d4edbc', fg: '#000000' },
  READY: { bg: '#000000', fg: '#ffffff' },
  'HOLD FOR LOAD': { bg: '#215a6c', fg: '#c6dbe1' },
  COVERED: { bg: '#ffe666', fg: '#000000' },
  DISPATCHED: { bg: '#e09a52', fg: '#ffffff' },
  'AT THE PU': { bg: '#11734b', fg: '#ffffff' },
  ENROUTE: { bg: '#0a53a8', fg: '#ffffff' },
  'AT THE DEL': { bg: '#7dcdff', fg: '#0a53a8' },
  'NO ANSWER': { bg: '#cf8037', fg: '#ffffff' },
  STOP: { bg: '#6d0000', fg: '#ffffff' },
  REST: { bg: '#ffcfc9', fg: '#b10202' },
  'TRUCK ISSUE': { bg: '#f36654', fg: '#ffffff' },
  SHOP: { bg: '#b9ad1b', fg: '#ffffff' },
  HOME: { bg: '#b10202', fg: '#ffffff' },
};

const C = TODAY_COLS;
const LAST_VISIBLE = C.dispatch; // N
const HEAD_ROWS = TODAY_HEADER_ROW - 1; // rows 1-11
const MONEY = { type: 'CURRENCY', pattern: '[$$]#,##0.00' };
const TEXT = { type: 'TEXT' };
const solid = (hex: string) => ({ style: 'SOLID', color: rgb(hex) });

interface Rng {
  sheetId: number;
  startRowIndex?: number;
  endRowIndex?: number;
  startColumnIndex?: number;
  endColumnIndex?: number;
}
const range = (sheetId: number, r0: number, r1: number, c0: number, c1: number): Rng => ({
  sheetId,
  startRowIndex: r0,
  endRowIndex: r1,
  startColumnIndex: c0,
  endColumnIndex: c1,
});

/** One text format, Roboto 10 black unless told otherwise. */
function font(o: { family?: string; size?: number; bold?: boolean; color?: string } = {}) {
  return {
    fontFamily: o.family ?? 'Roboto',
    fontSize: o.size ?? 10,
    bold: o.bold ?? false,
    italic: false,
    foregroundColor: rgb(o.color ?? '#000000'),
  };
}

function repeat(
  rg: Rng,
  format: Record<string, unknown>,
  fields = 'userEnteredFormat',
): Schema$Request {
  return { repeatCell: { range: rg, cell: { userEnteredFormat: format }, fields } };
}

/** The teal block: white bold text and borders in the block's own color (no grid lines). */
const block = (
  o: { size?: number; family?: string; h?: string; v?: string; number?: object } = {},
) => ({
  backgroundColor: rgb(SHEET_COLORS.teal),
  textFormat: font({ family: o.family, size: o.size, bold: true, color: '#ffffff' }),
  horizontalAlignment: o.h ?? 'CENTER',
  verticalAlignment: o.v ?? 'MIDDLE',
  wrapStrategy: 'OVERFLOW_CELL',
  ...(o.number ? { numberFormat: o.number } : {}),
  borders: {
    top: solid(SHEET_COLORS.teal),
    bottom: solid(SHEET_COLORS.teal),
    left: solid(SHEET_COLORS.teal),
    right: solid(SHEET_COLORS.teal),
  },
});

/** Format of each visible column on a truck row (as in the original sheet). */
function truckCell(col: number): Record<string, unknown> {
  const base = (o: {
    family?: string;
    bold?: boolean;
    bg?: string;
    wrap?: boolean;
    number?: object;
  }) => ({
    backgroundColor: rgb(o.bg ?? SHEET_COLORS.white),
    textFormat: font({ family: o.family, bold: o.bold }),
    horizontalAlignment: 'CENTER',
    verticalAlignment: 'MIDDLE',
    wrapStrategy: o.wrap ? 'WRAP' : 'CLIP',
    ...(o.number ? { numberFormat: o.number } : {}),
  });
  switch (col) {
    case C.driver:
      return base({ bold: true, wrap: true, number: TEXT });
    case C.unit:
      return base({ number: TEXT });
    case C.eq:
      return base({ family: 'Arial', number: TEXT });
    case C.phone:
      return base({ family: 'Arial', number: TEXT });
    case C.status:
      return base({});
    case C.load:
      return base({ number: TEXT });
    case C.eta_raw:
      return base({});
    case C.origin:
    case C.destination:
      return base({ family: 'Arial', bold: true });
    case C.total:
      return base({ family: 'Arial', bg: SHEET_COLORS.total, number: MONEY });
    case C.plan_reach:
      return base({ family: 'Arial', number: MONEY });
    case C.notes:
      return base({ number: TEXT });
    case C.dispatch:
      return base({ bold: true, wrap: true, number: TEXT });
    default:
      return base({});
  }
}

const GROUP_FORMAT = {
  backgroundColor: rgb(SHEET_COLORS.group),
  textFormat: font({ size: 15, bold: true }),
  horizontalAlignment: 'CENTER',
  verticalAlignment: 'MIDDLE',
  wrapStrategy: 'WRAP',
};

/** Rows of the "Today style" tab (0-based): 1-12 the block and titles, 13 a dispatcher, 14 a truck. */
const STYLE_GROUP_ROW = 12;
const STYLE_TRUCK_ROW = 13;

/**
 * Paste the formats, then the dropdowns, of rows r0..r1 (A..N) of the style tab onto `dst`.
 * Two pastes: through the API a format paste carries no dropdown, while a dropdown paste keeps
 * the dropdown's colors (checked on the real Board).
 */
function pasteStyle(style: number, r0: number, r1: number, dst: Rng): Schema$Request[] {
  const source = range(style, r0, r1, 0, LAST_VISIBLE + 1);
  return (['PASTE_FORMAT', 'PASTE_DATA_VALIDATION'] as const).map((pasteType) => ({
    copyPaste: { source, destination: dst, pasteType, pasteOrientation: 'NORMAL' },
  }));
}

export interface TabInfo {
  sheetId: number;
  /** Conditional format rules now on the tab (all are removed). */
  cfCount: number;
  rowCount: number;
  columnCount: number;
}

/**
 * Everything that does not depend on the trucks. Resets the tab first (merges, formats, rules,
 * validation, filter), so a tab copied from another sheet or an earlier layout comes out clean.
 * Values are not touched. `style`: sheetId of the "Today style" tab, if the Board has one.
 */
export function staticLayout(
  tab: TabInfo,
  kind: 'today' | 'yesterday',
  style?: number,
): Schema$Request[] {
  const id = tab.sheetId;
  const all = range(id, 0, TODAY_MAX_ROW, 0, TODAY_WIDTH);
  const r: Schema$Request[] = [];
  if (tab.rowCount < TODAY_MAX_ROW)
    r.push({
      appendDimension: { sheetId: id, dimension: 'ROWS', length: TODAY_MAX_ROW - tab.rowCount },
    });
  if (tab.columnCount < TODAY_WIDTH)
    r.push({
      appendDimension: {
        sheetId: id,
        dimension: 'COLUMNS',
        length: TODAY_WIDTH - tab.columnCount,
      },
    });
  r.push({ clearBasicFilter: { sheetId: id } });
  r.push({ unmergeCells: { range: all } });
  for (let i = tab.cfCount - 1; i >= 0; i--)
    r.push({ deleteConditionalFormatRule: { sheetId: id, index: i } });
  r.push({ setDataValidation: { range: all } }); // no rule: removes every dropdown
  r.push({ repeatCell: { range: all, cell: {}, fields: 'userEnteredFormat' } });
  r.push({
    updateSheetProperties: {
      properties: {
        sheetId: id,
        gridProperties: { frozenRowCount: 0, frozenColumnCount: 0, hideGridlines: false },
      },
      fields:
        'gridProperties.frozenRowCount,gridProperties.frozenColumnCount,gridProperties.hideGridlines',
    },
  });

  // Columns: the original widths; O..R hidden.
  TODAY_COL_WIDTHS.forEach((px, col) =>
    r.push({
      updateDimensionProperties: {
        range: { sheetId: id, dimension: 'COLUMNS', startIndex: col, endIndex: col + 1 },
        properties: { pixelSize: px, hiddenByUser: false },
        fields: 'pixelSize,hiddenByUser',
      },
    }),
  );
  r.push({
    updateDimensionProperties: {
      range: { sheetId: id, dimension: 'COLUMNS', startIndex: C.truck_id, endIndex: C.trailer_id },
      properties: { hiddenByUser: true },
      fields: 'hiddenByUser',
    },
  });
  // Rows: 21 px in the block (35 for the company line), 30 for titles, 35 for trucks.
  const rows = (from: number, to: number, px: number) =>
    r.push({
      updateDimensionProperties: {
        range: { sheetId: id, dimension: 'ROWS', startIndex: from, endIndex: to },
        properties: { pixelSize: px, hiddenByUser: false },
        fields: 'pixelSize,hiddenByUser',
      },
    });
  rows(0, HEAD_ROWS, 21);
  rows(1, 2, 35);
  rows(HEAD_ROWS, TODAY_HEADER_ROW, 30);
  rows(TODAY_HEADER_ROW, TODAY_MAX_ROW, 35);

  const loadColumns = range(id, HEAD_ROWS, TODAY_HEADER_ROW, C.trailer_id, TODAY_WIDTH);
  const loadRows = range(id, TODAY_HEADER_ROW, TODAY_MAX_ROW, C.trailer_id, TODAY_WIDTH);
  r.push(
    {
      updateDimensionProperties: {
        range: {
          sheetId: id,
          dimension: 'COLUMNS',
          startIndex: C.trailer_id,
          endIndex: TODAY_WIDTH,
        },
        properties: { pixelSize: 135, hiddenByUser: false },
        fields: 'pixelSize,hiddenByUser',
      },
    },
    repeat(range(id, 0, HEAD_ROWS, C.trailer_id, TODAY_WIDTH), block()),
    repeat(loadColumns, {
      ...block(),
      backgroundColor: rgb(SHEET_COLORS.title),
      borders: {},
    }),
    repeat(loadRows, { ...truckCell(C.load), numberFormat: TEXT }),
    repeat(range(id, TODAY_HEADER_ROW, TODAY_MAX_ROW, C.deadhead_miles, C.pickup_date), {
      ...truckCell(C.load),
      numberFormat: { type: 'NUMBER', pattern: '0' },
    }),
  );
  const pickup = `$${colLetter(C.pickup_date)}${TODAY_FIRST_DATA_ROW}`;
  const delivery = `$${colLetter(C.delivery_date)}${TODAY_FIRST_DATA_ROW}`;
  r.push({
    addConditionalFormatRule: {
      index: 0,
      rule: {
        ranges: [
          range(id, TODAY_HEADER_ROW, TODAY_MAX_ROW, C.trailer_id, C.trailer_id + 1),
          range(id, TODAY_HEADER_ROW, TODAY_MAX_ROW, C.pickup_date, TODAY_WIDTH),
        ],
        booleanRule: {
          condition: {
            type: 'CUSTOM_FORMULA',
            values: [
              {
                userEnteredValue: `=IFERROR(DATEVALUE(${delivery})-DATEVALUE(${pickup})>${MAX_LOAD_DAYS},FALSE)`,
              },
            ],
          },
          format: {
            backgroundColor: rgb('#fce8e6'),
            textFormat: { foregroundColor: rgb('#a50e0e'), bold: true },
          },
        },
      },
    },
  });

  if (style !== undefined) {
    // The original's own look: its rows 1-12 as they are, its truck row on every row below
    // (with the Status and Dispatch dropdowns and their colors). Yesterday gets the same.
    const all14 = (r0: number, r1: number) => range(id, r0, r1, 0, LAST_VISIBLE + 1);
    r.push(...pasteStyle(style, 0, TODAY_HEADER_ROW, all14(0, TODAY_HEADER_ROW)));
    r.push(
      ...pasteStyle(
        style,
        STYLE_TRUCK_ROW,
        STYLE_TRUCK_ROW + 1,
        all14(TODAY_HEADER_ROW, TODAY_MAX_ROW),
      ),
    );
    r.push(basicFilter(id));
    return r;
  }

  // Teal block (rows 1-11, A..N), then the cells that differ.
  r.push(repeat(range(id, 0, HEAD_ROWS, 0, LAST_VISIBLE + 1), block()));
  const at = (row1: number, col: number, rows1 = 1, cols = 1) =>
    range(id, row1 - 1, row1 - 1 + rows1, col, col + cols);
  r.push(repeat(at(2, C.driver), block({ family: 'Arial', size: 13, h: 'LEFT', v: 'BOTTOM' })));
  r.push(repeat(at(4, C.driver, 5), block({ family: 'Arial', h: 'LEFT', v: 'BOTTOM' })));
  r.push(repeat(at(10, C.driver), block({ h: 'LEFT' })));
  r.push(repeat(at(2, C.phone, 8), block({ size: 12, h: 'RIGHT' })));
  r.push(
    repeat(
      at(2, C.status),
      block({ size: 12, h: 'LEFT', number: { type: 'DATE', pattern: 'dd"/"mm"/"yyyy' } }),
    ),
  );
  r.push(repeat(at(3, C.status, 7), block({ size: 12, h: 'LEFT' })));
  r.push(repeat(at(3, C.load, 2, 2), block({ size: 12 })));

  // Title row (12): teal strip, then dark cells with double dividers.
  r.push(repeat(at(TODAY_HEADER_ROW, 0), block()));
  r.push(
    repeat(range(id, HEAD_ROWS, TODAY_HEADER_ROW, C.driver, LAST_VISIBLE + 1), {
      backgroundColor: rgb(SHEET_COLORS.title),
      textFormat: font({ bold: true, color: '#ffffff' }),
      horizontalAlignment: 'CENTER',
      verticalAlignment: 'MIDDLE',
      wrapStrategy: 'CLIP',
      numberFormat: TEXT,
    }),
  );
  r.push({
    updateBorders: {
      range: range(id, HEAD_ROWS, TODAY_HEADER_ROW, C.driver, LAST_VISIBLE + 1),
      innerVertical: { style: 'DOUBLE', color: rgb(SHEET_COLORS.divider) },
    },
  });

  // Truck area: teal strip in A, the original format per column in B..N.
  r.push(
    repeat(range(id, TODAY_HEADER_ROW, TODAY_MAX_ROW, 0, 1), {
      ...block(),
      borders: { top: solid(SHEET_COLORS.teal), bottom: solid(SHEET_COLORS.teal) },
    }),
  );
  r.push(...truckColumns(id, TODAY_HEADER_ROW, TODAY_MAX_ROW));

  // Status colors (the original dropdown's), on the Status column of the truck rows.
  for (const [code, c] of Object.entries(SHEET_STATUS_COLORS)) {
    r.push({
      addConditionalFormatRule: {
        index: 0,
        rule: {
          ranges: [range(id, TODAY_HEADER_ROW, TODAY_MAX_ROW, C.status, C.status + 1)],
          booleanRule: {
            condition: { type: 'TEXT_EQ', values: [{ userEnteredValue: code }] },
            format: { backgroundColor: rgb(c.bg), textFormat: { foregroundColor: rgb(c.fg) } },
          },
        },
      },
    });
  }
  // Status dropdown on Today (Yesterday is a read-only copy).
  if (kind === 'today') r.push(statusValidation(id));
  r.push(basicFilter(id));
  return r;
}

function truckColumns(id: number, r0: number, r1: number): Schema$Request[] {
  const out: Schema$Request[] = [];
  for (let col = C.driver; col <= LAST_VISIBLE; col++)
    out.push(repeat(range(id, r0, r1, col, col + 1), truckCell(col)));
  return out;
}

/**
 * The status list of the validation tab, from A1 as in the original sheet (its dropdown reads
 * validation!A1:A20, and so does a dropdown pasted from the "Today style" tab).
 */
export function statusList(validationId: number): Schema$Request {
  return {
    updateCells: {
      range: range(validationId, 0, 40, 0, 1),
      rows: STATUSES.map((s) => ({ values: [toCellData(s.code)] })),
      fields: 'userEnteredValue',
    },
  };
}

/** Status dropdown made by the API (no colors: those come from conditional formats then). */
export function statusValidation(id: number): Schema$Request {
  return {
    setDataValidation: {
      range: range(id, TODAY_HEADER_ROW, TODAY_MAX_ROW, C.status, C.status + 1),
      rule: {
        condition: {
          type: 'ONE_OF_RANGE',
          values: [{ userEnteredValue: `=${q(TABS.validation)}!$A$1:$A$20` }],
        },
        strict: true,
        showCustomUi: true,
      },
    },
  };
}

/** Filter buttons on the title row, including keys and load details so they sort together. */
function basicFilter(id: number): Schema$Request {
  return {
    setBasicFilter: {
      filter: { range: range(id, HEAD_ROWS, TODAY_MAX_ROW, C.driver, TODAY_WIDTH) },
    },
  };
}

/** Dispatcher and UPCOMING rows: no key, a title in B. */
export function isGroupRow(row: readonly GridCell[], index0: number): boolean {
  if (index0 < TODAY_FIRST_DATA_ROW - 1) return false;
  const key = row[C.truck_id];
  const b = row[C.driver];
  return (
    (key === null || key === undefined || key === '') && typeof b === 'string' && b.trim() !== ''
  );
}

/**
 * Formats for the rows of one grid: every truck row gets the truck look back (a row may have
 * been a dispatcher row before), then each dispatcher row is merged across B..N and styled.
 * The filter is taken off and put back around the merges. `style`: as in staticLayout.
 */
export function rowLayout(
  sheetId: number,
  grid: readonly (readonly GridCell[])[],
  style?: number,
): Schema$Request[] {
  const r: Schema$Request[] = [{ clearBasicFilter: { sheetId } }];
  r.push({
    unmergeCells: {
      range: range(sheetId, TODAY_HEADER_ROW, TODAY_MAX_ROW, C.driver, LAST_VISIBLE + 1),
    },
  });
  const trucks = range(sheetId, TODAY_HEADER_ROW, TODAY_MAX_ROW, 0, LAST_VISIBLE + 1);
  if (style !== undefined)
    r.push(...pasteStyle(style, STYLE_TRUCK_ROW, STYLE_TRUCK_ROW + 1, trucks));
  else r.push(...truckColumns(sheetId, TODAY_HEADER_ROW, TODAY_MAX_ROW));
  grid.forEach((row, i) => {
    if (!isGroupRow(row, i)) return;
    const rg = range(sheetId, i, i + 1, C.driver, LAST_VISIBLE + 1);
    if (style !== undefined)
      r.push(
        ...pasteStyle(
          style,
          STYLE_GROUP_ROW,
          STYLE_GROUP_ROW + 1,
          range(sheetId, i, i + 1, 0, LAST_VISIBLE + 1),
        ),
      );
    r.push({ mergeCells: { range: rg, mergeType: 'MERGE_ALL' } });
    if (style === undefined) r.push(repeat(rg, GROUP_FORMAT));
  });
  r.push(basicFilter(sheetId));
  return r;
}

/** "DAVE, Oqiljon" -> "DAVE/Oqiljon", as the original sheet writes the teams. */
const team = (s: string) =>
  s
    .split(/\s*[,/]\s*/)
    .filter(Boolean)
    .join('/');

/** Text of a dispatcher row, spaced as in the original sheet. */
export function groupTitle(g: { main_disp: string; main_upd: string; afterhours: string }): string {
  return `Main Disp:  ${g.main_disp}     Main Upd:  ${team(g.main_upd)}     Afterhours:  ${team(g.afterhours)}`;
}

export interface Company {
  name: string;
  mc: string;
  usdot: string;
  emails: string;
  phones: string;
  address: string;
}

/**
 * Values of rows 1-12 (teal block and titles). `day` is YYYY-MM-DD. Counters are formulas over
 * the tab's own Status column, so they stay right when people edit the Sheet.
 */
export function headerBlock(
  company: Company,
  day: string,
  opts: { activeFormula: string; note?: string },
): GridCell[][] {
  const blank = () => Array<GridCell>(TODAY_WIDTH).fill(null);
  const rows = Array.from({ length: TODAY_HEADER_ROW }, blank);
  const F = `$F$${TODAY_FIRST_DATA_ROW}:$F$${TODAY_MAX_ROW}`;
  // Text (company lines come from Settings) is always plain text; formulas are only ours.
  const set = (row1: number, col: number, v: string | Formula) => {
    (rows[row1 - 1] as GridCell[])[col] = v;
  };
  const emails = company.emails.split(/\s*,\s*/).filter(Boolean);
  const phones = company.phones.split(/\s*,\s*/).filter(Boolean);
  set(2, C.driver, company.name);
  set(4, C.driver, `MC ${company.mc}`);
  set(5, C.driver, `USDOT ${company.usdot}`);
  set(6, C.driver, `Email: Main: ${emails.join(' , ')}`);
  set(
    7,
    C.driver,
    `Ph:  Main: ${phones[0] ?? ''}${phones.length > 1 ? ` Extra: ${phones.slice(1).join(', ')}` : ''}`,
  );
  set(8, C.driver, company.address);
  if (opts.note) set(10, C.driver, opts.note);
  const [y, m, d] = day.split('-').map(Number);
  set(2, C.phone, 'Date:');
  set(2, C.status, fx(`=DATE(${y},${m},${d})`));
  const counters: [string, string][] = [
    ['Ready units:', `=COUNTIF(${F},"READY")`],
    ['Reserved units:', `=COUNTIF(${F},"RESERVED")`],
    ['Dispatched units:', `=COUNTIF(${F},"DISPATCHED")`],
    ['Enroute units:', `=COUNTIF(${F},"ENROUTE")`],
    ['Shop units:', `=COUNTIF(${F},"SHOP")`],
    ['Reupdate units:', `=COUNTIF(${F},"RE-UPDATE")`],
    ['Home units:', `=COUNTIF(${F},"HOME")`],
  ];
  counters.forEach(([label, f], i) => {
    set(3 + i, C.phone, label);
    set(3 + i, C.status, fx(f));
  });
  set(3, C.load, 'Active units:');
  set(3, C.eta_raw, fx(opts.activeFormula));
  set(4, C.load, 'Total units:');
  // As in the original: every truck row with a status (UPCOMING included).
  set(4, C.eta_raw, fx(`=COUNTA(${F})`));
  rows[TODAY_HEADER_ROW - 1] = TODAY_HEADER_LABELS.map((h) => h || null);
  return rows;
}

/**
 * "Active units" as the original sheet counts them: these seven statuses. (The board's own
 * dashboard counts by status group; this counter mirrors the original sheet.)
 */
export const ACTIVE_STATUSES = [
  'READY',
  'DISPATCHED',
  'ENROUTE',
  'AT THE PU',
  'AT THE DEL',
  'COVERED',
  'RESERVED',
] as const;
export const ACTIVE_FORMULA = `=${ACTIVE_STATUSES.map(
  (s) => `COUNTIF($F$${TODAY_FIRST_DATA_ROW}:$F$${TODAY_MAX_ROW},"${s}")`,
).join('+')}`;
