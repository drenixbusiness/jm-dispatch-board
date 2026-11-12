/**
 * Development/e2e only: an in-memory fake Board seeded with 55 trucks (+3 upcoming) and test users.
 * Never used in production (main.ts refuses JM_FAKE_SHEETS with NODE_ENV=production).
 */
import type { Config } from '../config.js';
import { hashPassword } from '../auth/passwords.js';
import { FakeSheets } from '../sheets/fake.js';
import { HEADERS, TODAY_FIRST_DATA_ROW } from '../sheets/layout.js';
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

export async function createSeededFake(
  cfg: Pick<Config, 'SHEET_BOARD_ID' | 'SHEET_USERS_ID' | 'SHEET_LOGS_ID'>,
): Promise<FakeSheets> {
  const fake = new FakeSheets([cfg.SHEET_BOARD_ID, cfg.SHEET_USERS_ID, cfg.SHEET_LOGS_ID]);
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
    row[0] = id;
    row[5] = status;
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
  fake.calls = [];
  return fake;
}
