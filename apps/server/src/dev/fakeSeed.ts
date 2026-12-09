/**
 * Development/e2e only: an in-memory fake Board seeded with 55 trucks (+3 upcoming) and test users.
 * Never used in production (main.ts refuses JM_FAKE_SHEETS with NODE_ENV=production).
 */
import { addDays, businessDay, mondayOf } from '@jm/shared';
import type { Config } from '../config.js';
import { hashPassword } from '../auth/passwords.js';
import { FakeSheets } from '../sheets/fake.js';
import { HEADERS, TODAY_COLS, TODAY_FIRST_DATA_ROW } from '../sheets/layout.js';
import { setupBoard, setupLogs, setupUsers } from '../setup/setup.js';
import type { CellValue } from '../sheets/client.js';
import { FAKE_PASSWORD, FAKE_USERS } from './fake-users.js';

/** Status mix of 6 Nov 2026 (55 trucks). */
const MIX: [string, number][] = [
  ['READY', 3],
  ['RESERVED', 3],
  ['DISPATCHED', 6],
  ['ENROUTE', 17],
  ['AT THE DEL', 1],
  ['COVERED', 1],
  ['SHOP', 5],
  ['HOME', 17],
  ['REST', 1],
  ['TRUCK ISSUE', 1],
];

const CITIES = [
  'Chicago, IL',
  'Dallas, TX',
  'Atlanta, GA',
  'Denver, CO',
  'Columbus, OH',
  'Memphis, TN',
  'Laredo, TX',
  'Joliet, IL',
];

const MONTHS = [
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
const usd = (n: number) =>
  `${n < 0 ? '-' : ''}$${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2 })}`;

/**
 * A weekly tab as the dispatch team writes it ("23-Nov - 29-Nov"): groups, three rows per driver
 * (amounts, miles or a status, loads), an empty slot, a group summary and the totals.
 */
function archiveSample(monday: string, seed: number): { title: string; grid: CellValue[][] } {
  const day = (i: number) => addDays(monday, i);
  const short = (d: string) =>
    `${d.slice(8)}-${(MONTHS[Number(d.slice(5, 7)) - 1] ?? '').slice(0, 3)}`;
  const grid: CellValue[][] = [
    ['', 'See Gross Archive'],
    [
      '',
      'Driver Name',
      'Truck #',
      ...[0, 1, 2, 3, 4, 5, 6].map(
        (i) => `${Number(day(i).slice(8))} ${MONTHS[Number(day(i).slice(5, 7)) - 1]}`,
      ),
      '',
      'Total',
      'Plan Reach',
    ],
    ['', 'Joshua Meuzelaar LLC'],
  ];
  // Board drivers (same names and units as the seed) and one who has left since.
  const groups: [string, [string, string][]][] = [
    [
      'Magnus',
      [
        ['Driver 1', '01'],
        ['Driver 8', '1212'],
        ['Driver 15', '#114'],
      ],
    ],
    [
      'Bob & George',
      [
        ['Driver 11', '110'],
        ['FORMER DRIVER', '#777'],
      ],
    ],
  ];
  let all = 0;
  for (const [g, list] of groups) {
    grid.push(['', g]);
    for (const [k, [name, unit]] of list.entries()) {
      const amounts = [0, 1, 2, 3, 4, 5, 6].map((i) =>
        (seed + k + i) % 3 === 0 ? 0 : 900 + ((seed * 7 + k * 13 + i * 31) % 12) * 150,
      );
      const total = amounts.reduce((s, a) => s + a, 0);
      all += total;
      grid.push([
        '',
        name,
        unit,
        ...amounts.map((a) => (a ? usd(a) : '')),
        'FALSE',
        usd(total),
        usd(total - 8000),
      ]);
      grid.push([
        '',
        '',
        '',
        ...amounts.map((a, i) =>
          a
            ? `${Math.round(a / 2.6)}.00`
            : i === 6
              ? 'new driver'
              : (['home', 'enroute', 'Shop'][i % 3] ?? ''),
        ),
      ]);
      grid.push(['', '', '', ...amounts.map((a, i) => (a ? `L${seed}${k}${i}` : ''))]);
    }
    grid.push(['', '', '', '', '', '', '', '', '', '', 'FALSE', '$0.00', '-$8,000.00']); // empty slot
    grid.push(['', ''], ['', '']);
    grid.push(['', 'C@lc', String(list.length)]);
  }
  grid.push(['', 'Total drivers', 'Daily gross ', usd(all)]);
  return { title: `${short(monday)} - ${short(day(6))}`, grid };
}

export async function createSeededFake(
  cfg: Pick<
    Config,
    | 'SHEET_BOARD_ID'
    | 'SHEET_USERS_ID'
    | 'SHEET_LOGS_ID'
    | 'SHEET_GROSS_ARCHIVE_ID'
    | 'SHEET_SAVE_BOARD_ID'
  >,
  opts2: { grossHistoryWeeks?: number; now?: Date } = {},
): Promise<FakeSheets> {
  const fake = new FakeSheets(
    [cfg.SHEET_BOARD_ID, cfg.SHEET_USERS_ID, cfg.SHEET_LOGS_ID, cfg.SHEET_GROSS_ARCHIVE_ID].filter(
      (x): x is string => !!x,
    ),
  );
  const opts = {
    dryRun: false,
    reset: false,
    ownerEmail: 'owner@example.com',
    serviceEmail: 'fake@fake.iam.gserviceaccount.com',
  };
  const quiet = () => undefined;
  await setupBoard(fake, cfg.SHEET_BOARD_ID, opts, quiet);
  await setupUsers(fake, cfg.SHEET_USERS_ID, opts, quiet);
  await setupLogs(fake, cfg.SHEET_LOGS_ID, opts, quiet);
  if (cfg.SHEET_SAVE_BOARD_ID) {
    // A new Google spreadsheet: one empty "Sheet1".
    fake.createSpreadsheet(cfg.SHEET_SAVE_BOARD_ID);
    await fake.spreadsheets.batchUpdate({
      spreadsheetId: cfg.SHEET_SAVE_BOARD_ID,
      requestBody: { requests: [{ addSheet: { properties: { title: 'Sheet1' } } }] },
    });
  }

  const statuses = MIX.flatMap(([s, n]) => Array.from({ length: n }, () => s));
  statuses.push('UPCOMING', 'UPCOMING', 'UPCOMING');
  const units = ['01', '04', '7748', '1212'];
  const trucks: CellValue[][] = [];
  const drivers: CellValue[][] = [];
  const today: CellValue[][] = [];
  statuses.forEach((status, i) => {
    const id = `T${String(i + 1).padStart(3, '0')}`;
    const upcoming = status === 'UPCOMING';
    const disp = upcoming ? '' : `D${(i % 7) + 1}`;
    const unit = i < 8 ? (units[i % 4] as string) : String(100 + i);
    trucks.push([id, unit, i % 3 === 0 ? 'R' : 'V', disp, Math.floor(i / 7) + 1, 'TRUE']);
    drivers.push([
      `DR${String(i + 1).padStart(3, '0')}`,
      `Driver ${i + 1}`,
      `630${String(2700000 + i * 37).padStart(7, '0')}`,
      id,
      'TRUE',
    ]);
    const row: CellValue[] = Array<CellValue>(18).fill('');
    row[TODAY_COLS.truck_id] = id;
    row[TODAY_COLS.status] = status;
    if (['DISPATCHED', 'ENROUTE', 'AT THE DEL', 'COVERED'].includes(status)) {
      row[6] = String(4400000 + i);
      row[7] = `${String(7 + (i % 20)).padStart(2, '0')} ${1 + (i % 11)} PM`;
      row[8] = CITIES[i % CITIES.length] as string;
      row[9] = CITIES[(i + 3) % CITIES.length] as string;
      row[10] = 1500 + i * 40;
    }
    today.push(row);
  });
  drivers.push(['DR099', 'Team Mate', '', 'T003', 'TRUE']);

  const hash = await hashPassword(FAKE_PASSWORD);
  const now = new Date().toISOString();
  const users: CellValue[][] = FAKE_USERS.map((u, i) =>
    HEADERS.Users.map((h): CellValue => {
      switch (h) {
        case 'user_id':
          return `U${String(i + 1).padStart(3, '0')}`;
        case 'password_hash':
          return hash;
        case 'active':
          return 'TRUE';
        case 'must_change_password':
          return u.must_change ? 'TRUE' : 'FALSE';
        case 'created_at':
        case 'updated_at':
          return now;
        case 'dispatcher_id':
          return u.dispatcher_id ?? '';
        case 'dispatcher_ids':
          return (u.dispatcher_ids ?? []).join(',');
        case 'read_only':
          return u.read_only ? 'TRUE' : 'FALSE';
        case 'username':
          return u.username;
        case 'display_name':
          return u.display_name;
        case 'role':
          return u.role;
        default:
          return '';
      }
    }),
  );

  await fake.spreadsheets.values.batchUpdate({
    spreadsheetId: cfg.SHEET_BOARD_ID,
    requestBody: {
      valueInputOption: 'RAW',
      data: [
        { range: "'Trucks'!A2", values: trucks },
        { range: "'Drivers'!A2", values: drivers },
        { range: `'Today'!A${TODAY_FIRST_DATA_ROW}`, values: today },
      ],
    },
  });
  await fake.spreadsheets.values.batchUpdate({
    spreadsheetId: cfg.SHEET_USERS_ID,
    requestBody: { valueInputOption: 'RAW', data: [{ range: "'Users'!A2", values: users }] },
  });
  // Past Gross weeks (as if the board had been running), restored into SQLite at startup.
  const weeks = opts2.grossHistoryWeeks ?? 0;
  if (weeks > 0) {
    const thisMonday = mondayOf(businessDay(opts2.now ?? new Date()));
    const gross: CellValue[][] = [];
    for (let w = weeks; w >= 1; w--) {
      const monday = addDays(thisMonday, -7 * w);
      statuses.forEach((status, i) => {
        if (status === 'UPCOMING') return;
        const id = `T${String(i + 1).padStart(3, '0')}`;
        // Deterministic spread: some trucks well above the 8000 plan, some below.
        const level = 0.55 + ((i * 37 + w * 11) % 60) / 100;
        for (let d = 0; d < 6; d++) {
          if ((i + d + w) % 7 === 0) continue; // a day off
          const amount = Math.round((8000 / 5.5) * level * (0.8 + ((i + d) % 5) / 10));
          gross.push([
            addDays(monday, d),
            id,
            amount,
            Math.round(amount / 2.4),
            'ENROUTE',
            `L${4400000 + i * 10 + d}`,
            'seed',
            new Date().toISOString(),
            `D${(i % 7) + 1}`,
            `Driver ${i + 1}`,
          ]);
        }
      });
    }
    await fake.spreadsheets.values.batchUpdate({
      spreadsheetId: cfg.SHEET_BOARD_ID,
      requestBody: {
        valueInputOption: 'RAW',
        data: [{ range: "'Gross_Daily'!A2", values: gross }],
      },
    });
  }
  // The owner's existing history spreadsheet already has tabs of its own; the board never
  // touches them.
  if (cfg.SHEET_GROSS_ARCHIVE_ID) {
    await fake.spreadsheets.batchUpdate({
      spreadsheetId: cfg.SHEET_GROSS_ARCHIVE_ID,
      requestBody: { requests: [{ addSheet: { properties: { title: '2024-2026 (old)' } } }] },
    });
    // Two weeks in the dispatch team's template, before the board's own weeks (read into history).
    const thisMonday = mondayOf(businessDay(opts2.now ?? new Date()));
    for (const back of [weeks + 2, weeks + 1]) {
      const monday = addDays(thisMonday, -7 * back);
      const { title, grid } = archiveSample(monday, back);
      await fake.spreadsheets.batchUpdate({
        spreadsheetId: cfg.SHEET_GROSS_ARCHIVE_ID,
        requestBody: { requests: [{ addSheet: { properties: { title } } }] },
      });
      await fake.spreadsheets.values.batchUpdate({
        spreadsheetId: cfg.SHEET_GROSS_ARCHIVE_ID,
        requestBody: { valueInputOption: 'RAW', data: [{ range: `'${title}'!A1`, values: grid }] },
      });
    }
  }
  fake.calls = [];
  return fake;
}
