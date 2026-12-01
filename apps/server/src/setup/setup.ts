/**
 * setup-sheets core: turns the Board, Users and Logs spreadsheets into the expected structure.
 * Idempotent: existing tabs and data are kept; only missing tabs/headers/seeds are added.
 * Formatting, conditional formatting, validation and protections are re-applied each run
 * (our own protections are recognized by the "jm-board:" description prefix).
 */
import { businessDay, STATUS_COLORS, STATUSES } from '@jm/shared';
import type { CellValue, Schema$Request, SheetsClient } from '../sheets/client.js';
import {
  BOARD_TAB_ORDER,
  colLetter,
  HEADERS,
  logsTabName,
  q,
  TABS,
  TECHNICAL_TABS,
  TODAY_COLS,
  TODAY_FIRST_DATA_ROW,
  TODAY_HEADER_LABELS,
  TODAY_HEADER_ROW,
  TODAY_MAX_ROW,
  TODAY_WIDTH,
} from '../sheets/layout.js';
import { SEED_DISPATCHERS, SEED_SHIFTS, SEED_STATUSES, seedSettings } from './seed.js';

export interface SetupOptions {
  dryRun: boolean;
  reset: boolean;
  ownerEmail: string;
  serviceEmail: string;
  now?: Date;
}

export type Out = (line: string) => void;

const PROT = 'jm-board:';

export function hexToColor(hex: string): { red: number; green: number; blue: number } {
  const h = hex.replace('#', '').slice(0, 6);
  return {
    red: parseInt(h.slice(0, 2), 16) / 255,
    green: parseInt(h.slice(2, 4), 16) / 255,
    blue: parseInt(h.slice(4, 6), 16) / 255,
  };
}

const GRAY = hexToColor('#9AA0A6');

function strCells(row: CellValue[]) {
  return {
    values: row.map((v) =>
      typeof v === 'number'
        ? { userEnteredValue: { numberValue: v } }
        : { userEnteredValue: { stringValue: String(v) } },
    ),
  };
}

const SEEDS: Partial<Record<string, (now: string) => CellValue[][]>> = {
  [TABS.statuses]: () => SEED_STATUSES,
  [TABS.dispatchers]: () => SEED_DISPATCHERS,
  [TABS.shifts]: () => SEED_SHIFTS,
  [TABS.settings]: (now) => seedSettings(now),
};

interface SheetMeta {
  sheetId: number;
  title: string;
  protectedRanges: { protectedRangeId: number; description?: string }[];
  cfCount: number;
  columnCount: number;
}

async function meta(client: SheetsClient, id: string): Promise<Map<string, SheetMeta>> {
  const res = await client.spreadsheets.get({ spreadsheetId: id });
  const m = new Map<string, SheetMeta>();
  for (const s of res.data.sheets ?? []) {
    const p = s.properties;
    if (!p?.title || p.sheetId === undefined || p.sheetId === null) continue;
    m.set(p.title, {
      sheetId: p.sheetId,
      title: p.title,
      protectedRanges: (s.protectedRanges ?? []).map((r) => ({
        protectedRangeId: r.protectedRangeId as number,
        description: r.description ?? undefined,
      })),
      cfCount: (s.conditionalFormats ?? []).length,
      columnCount: p.gridProperties?.columnCount ?? 0,
    });
  }
  return m;
}

function describe(req: Schema$Request): string {
  const k = Object.keys(req)[0] ?? '?';
  const v = (req as Record<string, unknown>)[k] as Record<string, unknown>;
  if (k === 'addSheet') return `add tab "${(v.properties as { title: string }).title}"`;
  if (k === 'addProtectedRange')
    return `protect: ${(v.protectedRange as { description: string }).description}`;
  if (k === 'deleteProtectedRange') return `remove old protection #${v.protectedRangeId}`;
  return k;
}

async function run(
  client: SheetsClient,
  id: string,
  requests: Schema$Request[],
  opts: SetupOptions,
  out: Out,
  label: string,
): Promise<void> {
  if (requests.length === 0) return;
  if (opts.dryRun) {
    out(`[dry-run] ${label}: ${requests.length} request(s)`);
    for (const r of requests) out(`  - ${describe(r)}`);
    return;
  }
  // A sheet copied from an old board can carry tens of thousands of conditional-format rules;
  // Google refuses one batch that large, so send it in order, in chunks.
  const CHUNK = 2000;
  for (let i = 0; i < requests.length; i += CHUNK) {
    await client.spreadsheets.batchUpdate({
      spreadsheetId: id,
      requestBody: { requests: requests.slice(i, i + CHUNK) },
    });
    if (requests.length > CHUNK)
      out(`${label}: ${Math.min(i + CHUNK, requests.length)}/${requests.length}`);
  }
  out(`${label}: applied ${requests.length} request(s)`);
}

/** Create the Board spreadsheet structure. */
export async function setupBoard(
  client: SheetsClient,
  boardId: string,
  opts: SetupOptions,
  out: Out,
): Promise<void> {
  const nowIso = (opts.now ?? new Date()).toISOString();
  let tabs = await meta(client, boardId);

  if (opts.reset) {
    const reqs: Schema$Request[] = [];
    const tmp = '__jm_reset__';
    if (!tabs.has(tmp)) reqs.push({ addSheet: { properties: { title: tmp } } });
    for (const t of tabs.values())
      if (t.title !== tmp) reqs.push({ deleteSheet: { sheetId: t.sheetId } });
    await run(client, boardId, reqs, opts, out, 'reset: delete all tabs');
    if (!opts.dryRun) tabs = await meta(client, boardId);
  }

  // 1. Tabs, in order
  const add: Schema$Request[] = [];
  BOARD_TAB_ORDER.forEach((title, index) => {
    if (tabs.has(title)) return;
    const technical = (TECHNICAL_TABS as readonly string[]).includes(title);
    add.push({
      addSheet: {
        properties: {
          title,
          index,
          hidden: technical,
          tabColor: technical ? GRAY : undefined,
          gridProperties: {
            frozenRowCount: title === TABS.today || title === TABS.yesterday ? TODAY_HEADER_ROW : 1,
            frozenColumnCount: title === TABS.today || title === TABS.yesterday ? 3 : 0,
          },
        },
      },
    });
  });
  await run(client, boardId, add, opts, out, 'tabs');
  if (opts.dryRun && add.length > 0) {
    out('[dry-run] (tabs not created: the remaining steps are shown for existing tabs only)');
  }
  tabs = await meta(client, boardId);
  const tmp = tabs.get('__jm_reset__');
  if (tmp && !opts.dryRun && tabs.size > 1) {
    await client.spreadsheets.batchUpdate({
      spreadsheetId: boardId,
      requestBody: { requests: [{ deleteSheet: { sheetId: tmp.sheetId } }] },
    });
    tabs.delete('__jm_reset__');
  }

  // 2. Headers and seeds (only where the tab is empty)
  const technical = [...TECHNICAL_TABS] as string[];
  const present = technical.filter((t) => tabs.has(t));
  const heads = present.length
    ? await client.spreadsheets.values.batchGet({
        spreadsheetId: boardId,
        ranges: present.map((t) => `${q(t)}!A1:Z2`),
        valueRenderOption: 'FORMULA',
      })
    : { data: { valueRanges: [] } };
  const content: Schema$Request[] = [];
  present.forEach((t, i) => {
    const values = (heads.data.valueRanges?.[i]?.values ?? []) as CellValue[][];
    const header = HEADERS[t as keyof typeof HEADERS] as readonly string[];
    const sheetId = (tabs.get(t) as SheetMeta).sheetId;
    const existing = (values[0] ?? []).map(String);
    if (existing.length === 0) {
      const seed = SEEDS[t]?.(nowIso) ?? [];
      content.push({
        updateCells: {
          start: { sheetId, rowIndex: 0, columnIndex: 0 },
          rows: [strCells([...header]), ...seed.map(strCells)],
          fields: 'userEnteredValue',
        },
      });
      out(`${t}: header${seed.length ? ` + ${seed.length} seed row(s)` : ''}`);
    } else if (isOlderHeader(existing, header)) {
      // Columns added in a later release: append them to the header, data is kept.
      const add = header.slice(existing.length);
      content.push({
        updateCells: {
          start: { sheetId, rowIndex: 0, columnIndex: existing.length },
          rows: [strCells([...add])],
          fields: 'userEnteredValue',
        },
      });
      out(`${t}: header extended with ${add.join(', ')}`);
    } else if (existing.slice(0, header.length).join('|') !== header.join('|')) {
      out(
        `WARNING ${t}: header differs from the expected one; left unchanged. Expected: ${header.join(', ')}`,
      );
    } else {
      out(`${t}: header ok, existing data kept`);
    }
  });

  const today = tabs.get(TABS.today);
  const yesterday = tabs.get(TABS.yesterday);
  const validation = tabs.get(TABS.validation);

  // A Today/Yesterday copied from an older sheet may be narrower than the board's A..R layout.
  for (const sh of [today, yesterday]) {
    if (sh && sh.columnCount > 0 && sh.columnCount < TODAY_WIDTH) {
      content.push({
        appendDimension: {
          sheetId: sh.sheetId,
          dimension: 'COLUMNS',
          length: TODAY_WIDTH - sh.columnCount,
        },
      });
      out(`${sh.title}: ${TODAY_WIDTH - sh.columnCount} column(s) added (board layout is A..R)`);
    }
  }

  // Today header row (the rest of the layout is written by the server's rebuildToday()).
  if (today) {
    content.push({
      updateCells: {
        start: { sheetId: today.sheetId, rowIndex: TODAY_HEADER_ROW - 1, columnIndex: 0 },
        rows: [strCells(TODAY_HEADER_LABELS)],
        fields: 'userEnteredValue',
      },
    });
  }
  if (yesterday) {
    content.push({
      updateCells: {
        start: { sheetId: yesterday.sheetId, rowIndex: TODAY_HEADER_ROW - 1, columnIndex: 0 },
        rows: [strCells(TODAY_HEADER_LABELS.slice(0, TODAY_COLS.dispatch + 1))],
        fields: 'userEnteredValue',
      },
    });
  }
  // validation: generated lists (statuses, dispatchers, months)
  if (validation) {
    const months = [
      'January',
      'February',
      'March',
      'April',
      'May',
      'June',
      'July',
      'August',
      'September',
      'October',
      'November',
      'December',
    ];
    const rows: CellValue[][] = [['statuses', 'dispatchers', 'months', 'day_statuses']];
    const dayStatuses = [
      'ENROUTE',
      'HOME',
      'SHOP',
      'REST',
      'VACATION',
      'STUCK',
      'NO_LOAD',
      'LOAD_ISSUE',
    ];
    for (let i = 0; i < 17; i++) {
      rows.push([
        STATUSES[i]?.code ?? '',
        SEED_DISPATCHERS[i]?.[1] ?? '',
        months[i] ?? '',
        dayStatuses[i] ?? '',
      ]);
    }
    content.push({
      updateCells: {
        range: {
          sheetId: validation.sheetId,
          startRowIndex: 0,
          endRowIndex: 40,
          startColumnIndex: 0,
          endColumnIndex: 4,
        },
        rows: rows.map(strCells),
        fields: 'userEnteredValue',
      },
    });
  }
  await run(client, boardId, content, opts, out, 'headers, seeds, lists');

  // 3. Formatting, validation, conditional formatting
  const fmt: Schema$Request[] = [];
  const widths: [number, number][] = [
    [TODAY_COLS.driver, 200],
    [TODAY_COLS.unit, 60],
    [TODAY_COLS.eq, 70],
    [TODAY_COLS.phone, 120],
    [TODAY_COLS.status, 130],
    [TODAY_COLS.load, 120],
    [TODAY_COLS.eta_raw, 170],
    [TODAY_COLS.origin, 160],
    [TODAY_COLS.destination, 160],
    [TODAY_COLS.total, 95],
    [TODAY_COLS.plan_reach, 95],
    [TODAY_COLS.notes, 260],
    [TODAY_COLS.dispatch, 70],
  ];
  for (const sh of [today, yesterday]) {
    if (!sh) continue;
    for (const col of [
      TODAY_COLS.truck_id,
      TODAY_COLS.version,
      TODAY_COLS.updated_by,
      TODAY_COLS.updated_at_utc,
    ]) {
      fmt.push({
        updateDimensionProperties: {
          range: { sheetId: sh.sheetId, dimension: 'COLUMNS', startIndex: col, endIndex: col + 1 },
          properties: { hiddenByUser: true },
          fields: 'hiddenByUser',
        },
      });
    }
    for (const [col, px] of widths) {
      fmt.push({
        updateDimensionProperties: {
          range: { sheetId: sh.sheetId, dimension: 'COLUMNS', startIndex: col, endIndex: col + 1 },
          properties: { pixelSize: px },
          fields: 'pixelSize',
        },
      });
    }
    fmt.push({
      repeatCell: {
        range: {
          sheetId: sh.sheetId,
          startRowIndex: TODAY_FIRST_DATA_ROW - 1,
          endRowIndex: TODAY_MAX_ROW,
          startColumnIndex: TODAY_COLS.total,
          endColumnIndex: TODAY_COLS.plan_reach + 1,
        },
        cell: { userEnteredFormat: { numberFormat: { type: 'CURRENCY', pattern: '"$"#,##0.00' } } },
        fields: 'userEnteredFormat.numberFormat',
      },
    });
    fmt.push({
      repeatCell: {
        range: {
          sheetId: sh.sheetId,
          startRowIndex: TODAY_HEADER_ROW - 1,
          endRowIndex: TODAY_HEADER_ROW,
          startColumnIndex: 0,
          endColumnIndex: TODAY_WIDTH,
        },
        cell: {
          userEnteredFormat: { textFormat: { bold: true }, backgroundColor: hexToColor('#E8EAED') },
        },
        fields: 'userEnteredFormat(textFormat,backgroundColor)',
      },
    });
    // Conditional formatting per status (light colors). Remove ours first.
    for (let i = sh.cfCount - 1; i >= 0; i--)
      fmt.push({ deleteConditionalFormatRule: { sheetId: sh.sheetId, index: i } });
    for (const s of STATUSES) {
      const c = STATUS_COLORS[s.code];
      if (!c) continue;
      fmt.push({
        addConditionalFormatRule: {
          index: 0,
          rule: {
            ranges: [
              {
                sheetId: sh.sheetId,
                startRowIndex: TODAY_FIRST_DATA_ROW - 1,
                endRowIndex: TODAY_MAX_ROW,
                startColumnIndex: TODAY_COLS.status,
                endColumnIndex: TODAY_COLS.status + 1,
              },
            ],
            booleanRule: {
              condition: { type: 'TEXT_EQ', values: [{ userEnteredValue: s.code }] },
              format: {
                backgroundColor: hexToColor(c.light.bg),
                textFormat: { foregroundColor: hexToColor(c.light.fg), bold: true },
              },
            },
          },
        },
      });
    }
  }
  if (today) {
    fmt.push({
      setDataValidation: {
        range: {
          sheetId: today.sheetId,
          startRowIndex: TODAY_FIRST_DATA_ROW - 1,
          endRowIndex: TODAY_MAX_ROW,
          startColumnIndex: TODAY_COLS.status,
          endColumnIndex: TODAY_COLS.status + 1,
        },
        rule: {
          condition: {
            type: 'ONE_OF_RANGE',
            values: [{ userEnteredValue: `=${q(TABS.validation)}!$A$2:$A$40` }],
          },
          strict: true,
          showCustomUi: true,
        },
      },
    });
  }
  const gd = tabs.get(TABS.grossDaily);
  if (gd) {
    fmt.push({
      repeatCell: {
        range: { sheetId: gd.sheetId, startRowIndex: 1, startColumnIndex: 2, endColumnIndex: 3 },
        cell: { userEnteredFormat: { numberFormat: { type: 'CURRENCY', pattern: '"$"#,##0.00' } } },
        fields: 'userEnteredFormat.numberFormat',
      },
    });
  }
  await run(client, boardId, fmt, opts, out, 'formatting');

  // 4. Protections (brief 5.6)
  await applyProtections(client, boardId, tabs, opts, out, { sheetMode: false });
}

/** Protections. In SHEET mode the warning-only protection of Today's working columns is removed. */
export async function applyProtections(
  client: SheetsClient,
  boardId: string,
  tabs: Map<string, SheetMeta> | null,
  opts: Pick<SetupOptions, 'dryRun' | 'ownerEmail' | 'serviceEmail'> & { reset?: boolean },
  out: Out,
  mode: { sheetMode: boolean },
): Promise<void> {
  const t = tabs ?? (await meta(client, boardId));
  const editors = { users: [opts.serviceEmail, opts.ownerEmail].filter(Boolean) };
  const reqs: Schema$Request[] = [];
  for (const sh of t.values()) {
    for (const p of sh.protectedRanges) {
      if (p.description?.startsWith(PROT))
        reqs.push({ deleteProtectedRange: { protectedRangeId: p.protectedRangeId } });
    }
  }
  const hard = (sheetId: number, description: string, range: Record<string, number> = {}) =>
    reqs.push({
      addProtectedRange: {
        protectedRange: {
          range: { sheetId, ...range },
          description: `${PROT} ${description}`,
          warningOnly: false,
          editors,
        },
      },
    });
  for (const title of [TABS.yesterday, TABS.gross, TABS.validation, ...TECHNICAL_TABS]) {
    const sh = t.get(title);
    if (sh) hard(sh.sheetId, `${title} (read-only)`);
  }
  const today = t.get(TABS.today);
  if (today) {
    const cols = (from: number, to: number) => ({ startColumnIndex: from, endColumnIndex: to + 1 });
    hard(today.sheetId, 'Today top block, counters, header', {
      startRowIndex: 0,
      endRowIndex: TODAY_HEADER_ROW,
    });
    hard(today.sheetId, 'Today truck_id', cols(TODAY_COLS.truck_id, TODAY_COLS.truck_id));
    hard(today.sheetId, 'Today Driver, Unit, EQ, Phone', cols(TODAY_COLS.driver, TODAY_COLS.phone));
    hard(today.sheetId, 'Today Plan Reach', cols(TODAY_COLS.plan_reach, TODAY_COLS.plan_reach));
    hard(today.sheetId, 'Today Dispatch', cols(TODAY_COLS.dispatch, TODAY_COLS.dispatch));
    hard(
      today.sheetId,
      'Today version, updated_by, updated_at',
      cols(TODAY_COLS.version, TODAY_COLS.updated_at_utc),
    );
    if (!mode.sheetMode) {
      for (const [a, b] of [
        [TODAY_COLS.status, TODAY_COLS.total],
        [TODAY_COLS.notes, TODAY_COLS.notes],
      ] as const) {
        reqs.push({
          addProtectedRange: {
            protectedRange: {
              range: {
                sheetId: today.sheetId,
                startRowIndex: TODAY_FIRST_DATA_ROW - 1,
                ...cols(a, b),
              },
              description: `${PROT} Today working columns (warning: use the board)`,
              warningOnly: true,
            },
          },
        });
      }
    }
  }
  await run(client, boardId, reqs, { ...opts, reset: false, now: undefined }, out, 'protections');
}

/** The sheet has the header of an earlier release: a strict prefix of the current one. */
export function isOlderHeader(existing: readonly string[], header: readonly string[]): boolean {
  const e = [...existing];
  while (e.length > 0 && String(e[e.length - 1]).trim() === '') e.pop();
  return (
    e.length > 0 && e.length < header.length && e.every((h, i) => String(h).trim() === header[i])
  );
}

/**
 * Gross history spreadsheet (optional): only checks that the service account can open it.
 * The board adds one tab per finished week and never changes the existing tabs.
 */
export async function checkArchive(
  client: SheetsClient,
  archiveId: string,
  out: Out,
): Promise<void> {
  const tabs = await meta(client, archiveId);
  out(`Gross archive: reachable, ${tabs.size} existing tab(s) are left as they are`);
}

/** Users spreadsheet: the Users tab with its header. */
export async function setupUsers(
  client: SheetsClient,
  usersId: string,
  opts: SetupOptions,
  out: Out,
): Promise<void> {
  await setupSimple(client, usersId, TABS.users, [...HEADERS.Users], opts, out);
}

/** Logs spreadsheet: this month's Logs tab with its header. */
export async function setupLogs(
  client: SheetsClient,
  logsId: string,
  opts: SetupOptions,
  out: Out,
): Promise<void> {
  await setupSimple(
    client,
    logsId,
    logsTabName(businessDay(opts.now ?? new Date())),
    [...HEADERS.Logs],
    opts,
    out,
  );
}

export async function setupSimple(
  client: SheetsClient,
  id: string,
  title: string,
  header: string[],
  opts: Pick<SetupOptions, 'dryRun'>,
  out: Out,
): Promise<void> {
  const tabs = await meta(client, id);
  if (!tabs.has(title)) {
    if (opts.dryRun) {
      out(`[dry-run] add tab "${title}" with header`);
      return;
    }
    await client.spreadsheets.batchUpdate({
      spreadsheetId: id,
      requestBody: {
        requests: [{ addSheet: { properties: { title, gridProperties: { frozenRowCount: 1 } } } }],
      },
    });
  }
  const res = await client.spreadsheets.values.get({
    spreadsheetId: id,
    range: `${q(title)}!A1:Z1`,
  });
  const existing = ((res.data.values ?? [])[0] ?? []).map(String);
  if (existing.length > 0 && isOlderHeader(existing, header)) {
    const add = header.slice(existing.length);
    if (opts.dryRun) {
      out(`[dry-run] ${title}: add header columns ${add.join(', ')}`);
      return;
    }
    await client.spreadsheets.values.batchUpdate({
      spreadsheetId: id,
      requestBody: {
        valueInputOption: 'RAW',
        data: [{ range: `${q(title)}!${colLetter(existing.length)}1`, values: [add] }],
      },
    });
    out(`${title}: header extended with ${add.join(', ')}`);
    return;
  }
  if ((res.data.values ?? []).length === 0) {
    if (opts.dryRun) {
      out(`[dry-run] ${title}: write header`);
      return;
    }
    await client.spreadsheets.values.batchUpdate({
      spreadsheetId: id,
      requestBody: {
        valueInputOption: 'RAW',
        data: [{ range: `${q(title)}!A1`, values: [header] }],
      },
    });
    out(`${title}: header written`);
  } else {
    out(`${title}: header ok`);
  }
}
