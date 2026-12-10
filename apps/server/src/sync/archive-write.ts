/**
 * Writing a finished week into the Gross archive spreadsheet, in the dispatch team's own template
 * (the one archive-read.ts reads back):
 *
 *   tab        "30-Nov - 06-Dec", added after the last tab
 *   rows 1-3   "See Gross Archive", the header (the seven dates in D2:J2) and the company
 *   a group    its name in B; then its drivers, at least five slots so the group's summary fits
 *   a driver   three rows: name (B), truck # (C), the day amounts (D..J), the checkbox (K),
 *              Total (L), Plan Reach = Total - plan (M), the week (N); then miles or the day
 *              status ("home", "Shop"), with the week's miles in N; then the loads, RPM in N
 *   C@lc       trucks in the group (C) and active trucks per day (D..J): a day with a load, as the
 *              team's own formula counts them
 *   summary    O..P beside the group's first 15 rows: Gross, trucks, active trucks, miles, gross
 *              per active truck, RPM and the day statuses
 *   bottom     Total drivers; daily gross, active trucks, miles, RPM, gross per active truck
 *
 * Totals are formulas, as in the team's tabs. Formats (colors, merges, the checkbox, conditional
 * colors) come from the newest weekly tab of that spreadsheet: the new tab is a copy of it,
 * cleared below row 3 and rebuilt with that tab's own row formats.
 */
import type { DayStatus } from '@jm/shared';
import type { Schema$CellData, Schema$Request } from '../sheets/client.js';
import { isDriverRow, isGroupRow } from './archive-read.js';

export type ArchiveCell = string | number | boolean | { f: string } | null;

export interface ArchiveDriverWeek {
  driver: string;
  unit: string;
  /** Seven days, Monday first. */
  amounts: (number | null)[];
  /** Miles, or the team's word for the day status. */
  miles: (number | string | null)[];
  loads: string[];
}

export interface ArchiveGroupWeek {
  name: string;
  drivers: ArchiveDriverWeek[];
}

export interface ArchiveLayout {
  /** 0-based rows. `slots` are the first rows of the driver blocks. */
  groups: { title: number; first: number; last: number; calc: number; slots: number[] }[];
  bottom: number;
  /** First row after the tab's content. */
  end: number;
}

/** Content starts on row 4; rows 1-3 are the header. */
export const FIRST_ROW = 3;
/** Driver slots per group at least (the team keeps empty slots; the summary needs 15 rows). */
export const MIN_SLOTS = 5;
const WIDTH = 16; // A..P
const DAY_COLS = ['D', 'E', 'F', 'G', 'H', 'I', 'J'] as const;

/** The team's words for the board's day statuses (archive-read maps them back). */
export const ARCHIVE_STATUS_WORD: Record<DayStatus, string> = {
  ENROUTE: 'enroute',
  HOME: 'home',
  SHOP: 'Shop',
  REST: 'Rest',
  VACATION: 'Vacation',
  STUCK: 'Stuck',
  NO_LOAD: 'No loads',
  LOAD_ISSUE: 'Load issue',
};

/** Day statuses counted in each group's summary, label and the word COUNTIF looks for. */
const SUMMARY_COUNTS: [string, string][] = [
  ['No loads', 'No loads'],
  ['home', 'Home'],
  ['Shop', 'Shop'],
  ['Stuck', 'Stuck'],
  ['Load issue', 'Load issue'],
  ['Enroute', 'enroute'],
  ['Vacation', 'Vacation'],
  ['Rest', 'Rest'],
];

const at = (col: string, r0: number) => `${col}${r0 + 1}`;
const fx = (f: string) => ({ f });
const list = (cells: string[]) => (cells.length ? cells.join(',') : '0');

/** Google Sheets date serial of a YYYY-MM-DD day (days since 1899-12-30). */
export function sheetSerial(day: string): number {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(1899, 11, 30)) / 86_400_000);
}

/**
 * The tab's rows from row 4 on (values and formulas), and where everything is.
 * `plan` is the weekly plan (Plan Reach = Total - plan).
 */
export function buildArchiveRows(
  groups: ArchiveGroupWeek[],
  plan: number,
): { rows: ArchiveCell[][]; layout: ArchiveLayout } {
  const rows: ArchiveCell[][] = [];
  const blank = () => Array<ArchiveCell>(WIDTH).fill(null);
  const row = (r0: number) => {
    while (rows.length <= r0 - FIRST_ROW) rows.push(blank());
    return rows[r0 - FIRST_ROW] as ArchiveCell[];
  };
  const layout: ArchiveLayout = { groups: [], bottom: 0, end: 0 };
  let r = FIRST_ROW;
  for (const g of groups) {
    const title = r;
    row(title)[1] = g.name;
    r++;
    const first = r;
    const slots: number[] = [];
    const n = Math.max(MIN_SLOTS, g.drivers.length);
    for (let i = 0; i < n; i++) {
      const d = g.drivers[i];
      const a = r;
      const m = r + 1;
      const l = r + 2;
      slots.push(a);
      const amount = row(a);
      const miles = row(m);
      const loads = row(l);
      if (d) {
        amount[1] = d.driver || null;
        amount[2] = d.unit || null;
        DAY_COLS.forEach((_, j) => {
          amount[3 + j] = d.amounts[j] ?? null;
          miles[3 + j] = d.miles[j] ?? null;
          loads[3 + j] = d.loads[j] || null;
        });
      }
      amount[10] = false;
      amount[11] = fx(`=SUM(${at('D', a)}:${at('K', a)})`);
      amount[12] = fx(`=${at('L', a)}-${plan}`);
      amount[13] = fx(`=SUM(${at('D', a)}:${at('J', a)})`);
      miles[13] = fx(`=SUM(${at('D', m)}:${at('J', m)})`);
      loads[13] = fx(`=IF(OR(${at('N', a)}=0, ${at('N', m)}=0),"-",${at('N', a)}/${at('N', m)})`);
      r += 3;
    }
    const last = r - 1;
    const calc = r;
    const c = row(calc);
    c[1] = 'C@lc';
    c[2] = fx(`=COUNTA(${at('C', first)}:${at('C', last)})`);
    DAY_COLS.forEach((col, j) => {
      const rg = `${at(col, first)}:${at(col, last)}`;
      // Every third row from the first loads row: a day with a load is an active truck.
      c[3 + j] = fx(
        `=SUMPRODUCT((MOD(ROW(${rg})-ROW(${at(col, first - 1)}),3)=0)*(${rg}<>"Home")*(${rg}<>"Shop")*(${rg}<>"")+(${rg}="Tonu")+(${rg}="No loads"))`,
      );
    });
    // The group's summary beside its first rows (O..P).
    const P = (k: number) => at('P', first + k);
    const days = `${at('D', first)}:${at('J', last)}`;
    const summary: [string, ArchiveCell][] = [
      ['Total', null],
      ['Gross', fx(`=SUM(${at('L', first)}:${at('L', last)})`)],
      ['Total trks', fx(`=${at('C', calc)}`)],
      ['Avg active trks', fx(`=AVERAGE(${at('D', calc)}:${at('J', calc)})`)],
      ['Total miles', fx(`=SUM(${list(slots.map((s) => at('N', s + 1)))})`)],
      ['Gross per active trks', fx(`=IF(OR(${P(1)}=0, ${P(3)}=0),"-",${P(1)}/${P(3)})`)],
      ['RPM', fx(`=IF(OR(${P(1)}=0, ${P(4)}=0),"-",${P(1)}/${P(4)})`)],
      ...SUMMARY_COUNTS.map(([label, word]): [string, ArchiveCell] => [
        label,
        fx(`=COUNTIF(${days}, "${word}")`),
      ]),
    ];
    summary.forEach(([label, value], k) => {
      const s = row(first + k);
      s[14] = label;
      s[15] = value;
    });
    layout.groups.push({ title, first, last, calc, slots });
    r++;
  }

  const b = r;
  const amounts = layout.groups.flatMap((g) => g.slots);
  const names = layout.groups.map((g) => `${at('B', g.first)}:${at('B', g.last)}`);
  const calcs = layout.groups.map((g) => g.calc);
  const [gross, active, miles, rpm, avg] = [b, b + 1, b + 2, b + 3, b + 4].map(row) as [
    ArchiveCell[],
    ArchiveCell[],
    ArchiveCell[],
    ArchiveCell[],
    ArchiveCell[],
  ];
  gross[1] = 'Total drivers';
  gross[2] = 'Daily gross ';
  active[1] = fx(`=COUNTA(${list(names)})`);
  active[2] = 'Daily actv trks';
  miles[2] = 'Daily miles';
  rpm[2] = 'Daily RPM';
  avg[2] = 'Daily avg rate\n for 1 trk';
  DAY_COLS.forEach((col, j) => {
    gross[3 + j] = fx(`=SUM(${list(amounts.map((s) => at(col, s)))})`);
    active[3 + j] = fx(`=SUM(${list(calcs.map((s) => at(col, s)))})`);
    miles[3 + j] = fx(`=SUM(${list(amounts.map((s) => at(col, s + 1)))})`);
    rpm[3 + j] = fx(
      `=IF(OR(${at(col, b)}=0, ${at(col, b + 2)}=0),"-",${at(col, b)}/${at(col, b + 2)})`,
    );
    avg[3 + j] = fx(
      `=IF(OR(${at(col, b)}=0, ${at(col, b + 1)}=0),"-",${at(col, b)}/${at(col, b + 1)})`,
    );
  });
  gross[10] = 'Weekly gross';
  gross[11] = fx(`=SUM(${at('D', b)}:${at('J', b)})`);
  active[10] = 'Weekly avg \nactive trks';
  active[11] = fx(`=AVERAGE(${at('D', b + 1)}:${at('J', b + 1)})`);
  miles[10] = 'Weekly miles';
  miles[11] = fx(`=SUM(${at('D', b + 2)}:${at('J', b + 2)})`);
  rpm[10] = 'Weekly RPM';
  rpm[11] = fx(`=IF(OR(${at('L', b)}=0, ${at('L', b + 2)}=0),"-",${at('L', b)}/${at('L', b + 2)})`);
  avg[10] = 'Avg weekly \ngross of 1 active trk';
  avg[11] = fx(`=IF(OR(${at('L', b)}=0, ${at('L', b + 1)}=0),"-",${at('L', b)}/${at('L', b + 1)})`);
  layout.bottom = b;
  layout.end = b + 5;
  return { rows, layout };
}

/** Rows of a weekly tab whose formats the new tab takes (0-based), found from its values. */
export interface ArchiveTemplateRows {
  group: number;
  /** First row of a driver block (three rows); the group's summary starts here too. */
  driver: number;
  calc: number;
  bottom: number;
}

/** A driver's first row by its name and the checkbox in K (when Total is not computed yet). */
function hasCheckbox(row: readonly unknown[]): boolean {
  const b = String(row[1] ?? '').trim();
  return !!b && !/^c@lc$/i.test(b) && /^(true|false)$/i.test(String(row[10] ?? '').trim());
}

/** Where a weekly tab has a group title, a driver block, a C@lc row and the totals; or null. */
export function findTemplateRows(
  grid: readonly (readonly unknown[])[],
): ArchiveTemplateRows | null {
  const groups: number[] = [];
  let driver = -1;
  let bottom = -1;
  for (let r = 2; r < grid.length; r++) {
    const row = grid[r] ?? [];
    if (/^\s*total drivers\s*$/i.test(String(row[1] ?? ''))) {
      bottom = r;
      break;
    }
    if (isGroupRow(row)) groups.push(r);
    else if (driver < 0 && groups.length > 0 && (isDriverRow(row) || hasCheckbox(row))) driver = r;
  }
  const group = groups[0] ?? -1;
  const next = groups[1];
  const calc = next !== undefined && next < bottom ? next - 1 : bottom - 1;
  if (group < 0 || driver <= group || bottom < 0 || calc < driver + 3) return null;
  // The summary block (15 rows from the driver row) must lie inside the first group.
  if (driver + 15 > calc) return null;
  return { group, driver, calc, bottom };
}

function cellData(v: ArchiveCell): Schema$CellData {
  if (v === null || v === '') return {};
  if (typeof v === 'object') return { userEnteredValue: { formulaValue: v.f } };
  if (typeof v === 'number') return { userEnteredValue: { numberValue: v } };
  if (typeof v === 'boolean') return { userEnteredValue: { boolValue: v } };
  return { userEnteredValue: { stringValue: v } };
}

type Rule = NonNullable<NonNullable<Schema$Request['addConditionalFormatRule']>['rule']>;

/**
 * A rule as Sheets returns it, fit to send back: Sheets gives a color twice (`backgroundColor`
 * and `backgroundColorStyle`); only the *Style form is kept.
 */
export function sendable<T>(v: T): T {
  if (Array.isArray(v)) return v.map(sendable) as T;
  if (v && typeof v === 'object') {
    const o: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) if (!(`${k}Style` in v)) o[k] = sendable(x);
    return o as T;
  }
  return v;
}

export interface ArchiveTabPlan {
  /** sheetId of the tab written. */
  target: number;
  /** A new tab: a copy of the template tab (or a plain tab without one). */
  create?: { title: string; index: number };
  /** Rows the tab has before the write (a copy: the template's). */
  rowCount: number;
  /** Columns the tab has (26 when not known). */
  colCount?: number;
  template: { sheetId: number; rows: ArchiveTemplateRows } | null;
  /** The written tab's conditional format rules (a copy: the template's), in order. */
  rules: Rule[];
  week: string;
  /** The seven days of the week. */
  days: string[];
  rows: ArchiveCell[][];
  layout: ArchiveLayout;
}

/** One batchUpdate (all or nothing) that creates or rewrites a weekly tab. */
export function archiveTabRequests(p: ArchiveTabPlan): Schema$Request[] {
  const req: Schema$Request[] = [];
  const t = p.target;
  const tpl = p.template;
  if (p.create && tpl) {
    req.push({
      duplicateSheet: {
        sourceSheetId: tpl.sheetId,
        insertSheetIndex: p.create.index,
        newSheetId: t,
        newSheetName: p.create.title,
      },
    });
  } else if (p.create) {
    req.push({
      addSheet: {
        properties: {
          sheetId: t,
          title: p.create.title,
          index: p.create.index,
          gridProperties: { frozenRowCount: 2 },
        },
      },
    });
  }
  const end = Math.max(p.rowCount, p.layout.end);
  if (p.layout.end > p.rowCount)
    req.push({ appendDimension: { sheetId: t, dimension: 'ROWS', length: end - p.rowCount } });
  const cols = p.colCount ?? 26;
  if (cols < WIDTH)
    req.push({ appendDimension: { sheetId: t, dimension: 'COLUMNS', length: WIDTH - cols } });
  const area = {
    sheetId: t,
    startRowIndex: FIRST_ROW,
    endRowIndex: end,
    startColumnIndex: 0,
    endColumnIndex: Math.max(cols, WIDTH),
  };
  req.push({ unmergeCells: { range: area } });
  req.push({ updateCells: { range: area, fields: '*' } }); // values, formats, checkboxes
  const L = p.layout;
  if (tpl) {
    const paste = (from: number, to: number, n: number, c0: number, c1: number, toN = n) =>
      req.push({
        copyPaste: {
          source: {
            sheetId: tpl.sheetId,
            startRowIndex: from,
            endRowIndex: from + n,
            startColumnIndex: c0,
            endColumnIndex: c1,
          },
          destination: {
            sheetId: t,
            startRowIndex: to,
            endRowIndex: to + toN,
            startColumnIndex: c0,
            endColumnIndex: c1,
          },
          pasteType: 'PASTE_FORMAT',
          pasteOrientation: 'NORMAL',
        },
      });
    const T = tpl.rows;
    for (const g of L.groups) {
      paste(T.group, g.title, 1, 0, WIDTH);
      // The driver block repeats over every slot of the group.
      paste(T.driver, g.first, 3, 0, 14, g.last - g.first + 1);
      paste(T.calc, g.calc, 1, 0, 14);
      paste(T.driver, g.first, 15, 14, WIDTH);
    }
    paste(T.bottom, L.bottom, 5, 0, 14);
    req.push({ unmergeCells: { range: area } }); // a format paste may bring merges along
  }
  for (const g of L.groups) {
    for (const s of g.slots) {
      for (const [c0, c1] of [
        [1, 3],
        [10, 13],
      ] as const)
        req.push({
          mergeCells: {
            range: {
              sheetId: t,
              startRowIndex: s,
              endRowIndex: s + 3,
              startColumnIndex: c0,
              endColumnIndex: c1,
            },
            mergeType: 'MERGE_COLUMNS',
          },
        });
    }
    req.push({
      mergeCells: {
        range: {
          sheetId: t,
          startRowIndex: g.first,
          endRowIndex: g.first + 1,
          startColumnIndex: 14,
          endColumnIndex: WIDTH,
        },
        mergeType: 'MERGE_ALL',
      },
    });
    req.push({
      setDataValidation: {
        range: {
          sheetId: t,
          startRowIndex: g.first,
          endRowIndex: g.last + 1,
          startColumnIndex: 10,
          endColumnIndex: 11,
        },
        rule: { condition: { type: 'BOOLEAN' }, strict: true },
      },
    });
  }
  // Conditional colors (group titles, Plan Reach below / above zero) cover the new rows.
  for (let i = p.rules.length - 1; i >= 0; i--) {
    const rule = p.rules[i] as Rule;
    const ranges = (rule.ranges ?? [])
      .filter((rg) => (rg.startRowIndex ?? 0) < L.end)
      .map((rg) => ({
        ...rg,
        sheetId: t,
        ...(typeof rg.endRowIndex === 'number' && rg.endRowIndex > FIRST_ROW
          ? { endRowIndex: L.end }
          : {}),
      }));
    req.push(
      ranges.length
        ? {
            updateConditionalFormatRule: {
              sheetId: t,
              index: i,
              rule: { ...sendable(rule), ranges },
            },
          }
        : { deleteConditionalFormatRule: { sheetId: t, index: i } },
    );
  }
  if (!tpl) {
    // A plain tab: the header the team's tabs have.
    req.push({
      updateCells: {
        start: { sheetId: t, rowIndex: 0, columnIndex: 0 },
        rows: [
          { values: [{}, cellData('See Gross Archive')] },
          {
            values: [
              {},
              cellData('Driver Name'),
              cellData('Truck #'),
              ...p.days.map(() => ({})),
              {},
              cellData('Total'),
              cellData('Plan Reach'),
            ],
          },
          { values: [{}, cellData('Joshua Meuzelaar LLC')] },
        ],
        fields: 'userEnteredValue',
      },
    });
  }
  req.push({
    updateCells: {
      start: { sheetId: t, rowIndex: 1, columnIndex: 3 },
      rows: [{ values: p.days.map((d) => cellData(sheetSerial(d))) }],
      fields: 'userEnteredValue',
    },
  });
  req.push({
    updateCells: {
      start: { sheetId: t, rowIndex: FIRST_ROW, columnIndex: 0 },
      rows: p.rows.map((r) => ({ values: r.map(cellData) })),
      fields: 'userEnteredValue',
    },
  });
  return req;
}
