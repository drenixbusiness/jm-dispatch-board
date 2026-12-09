import type { Role } from '@jm/shared';
/**
 * Test harness: fake Sheets set up like the real Board, SQLite, state, engine.
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb, type DB } from '../src/db.js';
import { Alerts } from '../src/core/alerts.js';
import { EventBus } from '../src/core/bus.js';
import { silentOpsLog } from '../src/core/opslog.js';
import { BoardService } from '../src/core/service.js';
import { BoardState } from '../src/core/state.js';
import { FakeSheets } from '../src/sheets/fake.js';
import type { CellValue } from '../src/sheets/client.js';
import { setupBoard, setupLogs, setupUsers } from '../src/setup/setup.js';
import { WriteBudget } from '../src/sync/budget.js';
import { SyncEngine } from '../src/sync/engine.js';

export const IDS = {
  board: 'board-sheet-0001',
  users: 'users-sheet-0001',
  logs: 'logs-sheet-00001',
  archive: 'archive-sheet-001',
  /** The weekly archive writer is tested here; in production it is off until turned on. */
  archiveWrite: true,
  save: 'save-sheet-00001',
};

/** 10 trucks: D1 x4, D2 x3, D3 x1, 2 upcoming. */
export const TRUCKS: CellValue[][] = [
  ['T001', '01', 'V', 'D1', 1, 'TRUE'],
  ['T002', '04', 'R', 'D1', 2, 'TRUE'],
  ['T003', '7748', 'V', 'D1', 3, 'TRUE'],
  ['T004', '1212', 'V', 'D1', 4, 'TRUE'],
  ['T005', '01', 'R', 'D2', 1, 'TRUE'],
  ['T006', '22', 'V', 'D2', 2, 'TRUE'],
  ['T007', '23', 'F', 'D2', 3, 'TRUE'],
  ['T008', '7748', 'V', 'D3', 1, 'TRUE'],
  ['T009', '900', 'V', '', 1, 'TRUE'],
  ['T010', '901', 'V', '', 2, 'TRUE'],
];

export const DRIVERS: CellValue[][] = TRUCKS.map((t, i) => [
  `DR${String(i + 1).padStart(3, '0')}`,
  `Driver ${i + 1}`,
  `630270${String(6400 + i)}`,
  t[0] as string,
  'TRUE',
]).concat([['DR099', 'Team Mate', '', 'T003', 'TRUE']]);

export function tmpDbFile(): string {
  return join(mkdtempSync(join(tmpdir(), 'jmboard-')), 'board.db');
}

export interface Harness {
  fake: FakeSheets;
  db: DB;
  state: BoardState;
  bus: EventBus;
  alerts: Alerts;
  engine: SyncEngine;
  service: BoardService;
  budget: WriteBudget;
  clock: { now: number };
  advance(ms: number): void;
}

export async function seedFake(
  fake: FakeSheets,
  trucks = TRUCKS,
  drivers = DRIVERS,
): Promise<void> {
  const opts = {
    dryRun: false,
    reset: false,
    ownerEmail: 'owner@example.com',
    serviceEmail: 'sa@example.iam.gserviceaccount.com',
  };
  const quiet = () => undefined;
  await setupBoard(fake, IDS.board, opts, quiet);
  await setupUsers(fake, IDS.users, opts, quiet);
  await setupLogs(fake, IDS.logs, opts, quiet);
  await fake.spreadsheets.values.batchUpdate({
    spreadsheetId: IDS.board,
    requestBody: {
      valueInputOption: 'RAW',
      data: [
        { range: "'Trucks'!A2", values: trucks },
        { range: "'Drivers'!A2", values: drivers },
      ],
    },
  });
}

export function makeEngine(
  fake: FakeSheets,
  db: DB,
  clock: { now: number },
  opts: { budgetMax?: number } = {},
): Omit<Harness, 'fake' | 'clock' | 'advance'> {
  const state = new BoardState();
  const bus = new EventBus();
  const alerts = new Alerts(db, bus);
  const budget = new WriteBudget(opts.budgetMax ?? 30, 60_000, () => clock.now);
  const now = () => new Date(clock.now);
  const engine = new SyncEngine({
    db,
    client: fake,
    ids: IDS,
    state,
    bus,
    alerts,
    log: silentOpsLog(db),
    budget,
    now,
    timeoutMs: 40,
    random: () => 0,
  });
  const service = new BoardService(db, state, bus, now);
  return { db, state, bus, alerts, engine, service, budget };
}

export async function makeHarness(
  opts: { dbFile?: string; budgetMax?: number } = {},
): Promise<Harness> {
  const fake = new FakeSheets(Object.values(IDS).filter((v) => typeof v === 'string'));
  await seedFake(fake);
  fake.calls = [];
  const clock = { now: Date.parse('2026-11-06T15:00:00Z') };
  fake.clock = () => clock.now;
  const db = openDb(opts.dbFile ?? ':memory:');
  const parts = makeEngine(fake, db, clock, opts);
  const ok = await parts.engine.readOnce();
  if (!ok) throw new Error('first read failed');
  await parts.engine.rebuildToday('test setup');
  return {
    fake,
    clock,
    advance: (ms: number) => {
      clock.now += ms;
    },
    ...parts,
  };
}

export interface TestActor {
  user_id: string;
  username: string;
  role: Role;
  dispatcher_id: string | null;
}
export const ADMIN: TestActor = {
  user_id: 'U1',
  username: 'admin',
  role: 'admin',
  dispatcher_id: null,
};
export const DISP1: TestActor = {
  user_id: 'U2',
  username: 'magnus',
  role: 'dispatch',
  dispatcher_id: 'D1',
};

let n = 0;
export function rid(): string {
  n++;
  return `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
}

/** Today row (1-based) of a truck in the fake (key column O); -1 if it is not there. */
export function rowOf(h: Harness, truckId: string): number {
  const col = h.fake.peek(IDS.board, "'Today'!O1:O400");
  const i = col.findIndex((r) => r[0] === truckId);
  return i < 0 ? -1 : i + 1;
}

export function todayCell(h: Harness, truckId: string, colLetter: string): CellValue | undefined {
  const r = rowOf(h, truckId);
  return h.fake.peek(IDS.board, `'Today'!${colLetter}${r}`)[0]?.[0];
}

export function eventsRows(h: Harness): CellValue[][] {
  return h.fake.peek(IDS.board, "'Events'!A2:L");
}
