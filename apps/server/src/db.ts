/**
 * Local SQLite (better-sqlite3): outbox, synced_state, last-known state, sessions, alerts.
 * WAL mode, synchronous=FULL for the outbox guarantee ("durable first").
 * If the file is lost, the Google Sheet is the full truth and the state is rebuilt from it.
 */
import Database from 'better-sqlite3';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export type DB = Database.Database;

const MIGRATIONS: string[] = [
  // v1
  `
  CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);

  CREATE TABLE trucks_state (
    truck_id TEXT PRIMARY KEY,
    row_json TEXT NOT NULL,
    version INTEGER NOT NULL
  );

  CREATE TABLE outbox (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    event_id TEXT NOT NULL UNIQUE,
    request_id TEXT NOT NULL,
    entity_type TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    field_name TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    attempts INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    written_at TEXT,
    last_error TEXT
  );
  CREATE INDEX outbox_status ON outbox(status, id);
  CREATE INDEX outbox_entity ON outbox(entity_id, field_name, status);

  CREATE TABLE synced_state (
    entity_id TEXT NOT NULL,
    field_name TEXT NOT NULL,
    value TEXT NOT NULL,
    PRIMARY KEY (entity_id, field_name)
  );

  CREATE TABLE requests (
    request_id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    status_code INTEGER NOT NULL,
    body_json TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    csrf TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    last_seen_at INTEGER NOT NULL,
    revoked INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX sessions_user ON sessions(user_id);

  CREATE TABLE logins (user_id TEXT PRIMARY KEY, last_login_at TEXT NOT NULL);

  CREATE TABLE alerts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    code TEXT NOT NULL,
    level TEXT NOT NULL,
    message TEXT NOT NULL,
    detail TEXT,
    dedupe_key TEXT,
    created_at TEXT NOT NULL,
    acked_at TEXT,
    acked_by TEXT
  );
  CREATE INDEX alerts_open ON alerts(acked_at, id);

  CREATE TABLE gross_daily (
    work_day TEXT NOT NULL,
    truck_id TEXT NOT NULL,
    amount REAL,
    miles INTEGER,
    day_status TEXT,
    load_ref TEXT NOT NULL DEFAULT '',
    updated_by TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (work_day, truck_id)
  );

  CREATE TABLE snapshots (
    snap_day TEXT PRIMARY KEY,
    taken_at TEXT NOT NULL,
    taken_late INTEGER NOT NULL,
    rows_json TEXT NOT NULL,
    groups_json TEXT NOT NULL
  );

  CREATE TABLE log_buffer (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tab TEXT NOT NULL,
    row_json TEXT NOT NULL
  );
  `,
  // 2: gross history keeps the dispatcher and driver of the time; weekly archive tabs.
  `
  ALTER TABLE gross_daily ADD COLUMN dispatcher_id TEXT;
  ALTER TABLE gross_daily ADD COLUMN driver TEXT NOT NULL DEFAULT '';
  CREATE INDEX gross_daily_truck ON gross_daily(truck_id, work_day);
  CREATE TABLE gross_archive (
    week TEXT PRIMARY KEY,
    tab_title TEXT NOT NULL,
    archived_at TEXT,
    dirty INTEGER NOT NULL DEFAULT 1
  );
  `,
  // 3: the weeks read from the Gross archive spreadsheet (a read-only copy, replaced at each read).
  `
  CREATE TABLE archive_weeks (
    week TEXT PRIMARY KEY,
    tab TEXT NOT NULL,
    plan REAL NOT NULL,
    drivers INTEGER NOT NULL,
    amount REAL NOT NULL
  );
  CREATE TABLE archive_entries (
    week TEXT NOT NULL,
    work_day TEXT NOT NULL,
    grp TEXT NOT NULL,
    driver TEXT NOT NULL,
    unit TEXT NOT NULL,
    amount REAL,
    miles REAL,
    day_status TEXT,
    note TEXT NOT NULL DEFAULT '',
    load_ref TEXT NOT NULL DEFAULT ''
  );
  CREATE INDEX archive_entries_day ON archive_entries(work_day);
  `,
  // 4: load details recorded with each daily Gross entry. Existing mileage stays as a total.
  `
  ALTER TABLE gross_daily ADD COLUMN trailer_id TEXT NOT NULL DEFAULT '';
  ALTER TABLE gross_daily ADD COLUMN deadhead_miles INTEGER;
  ALTER TABLE gross_daily ADD COLUMN loaded_miles INTEGER;
  ALTER TABLE gross_daily ADD COLUMN pickup_date TEXT;
  ALTER TABLE gross_daily ADD COLUMN delivery_date TEXT;
  `,
  // 5: a truck moved to another dispatcher in the middle of a week: from which day. Each Gross
  // day belongs to the group the truck was in on that day.
  `
  CREATE TABLE truck_moves (
    truck_id TEXT NOT NULL,
    day TEXT NOT NULL,
    from_id TEXT,
    to_id TEXT,
    at TEXT NOT NULL,
    by TEXT NOT NULL,
    PRIMARY KEY (truck_id, day)
  );
  `,
  // 6: Save board rows (booked rate vs driver's rate per load), and one tab per dispatcher group
  // in the Save board spreadsheet. `dirty` counts changes not yet written to the tab.
  `
  CREATE TABLE save_entries (
    id TEXT PRIMARY KEY,
    dispatcher_id TEXT NOT NULL,
    load_id TEXT NOT NULL,
    driver TEXT NOT NULL,
    day TEXT NOT NULL,
    booked_rate REAL NOT NULL,
    driver_rate REAL NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_by TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX save_entries_group ON save_entries(dispatcher_id, deleted);
  CREATE TABLE save_tabs (
    dispatcher_id TEXT PRIMARY KEY,
    sheet_id INTEGER,
    title TEXT,
    rows_written INTEGER NOT NULL DEFAULT 0,
    dirty INTEGER NOT NULL DEFAULT 1,
    synced_at TEXT
  );
  `,
  // 7: rows brought from the dispatch team's old Save Board keep a key, so a second import
  // adds only new rows.
  `
  ALTER TABLE save_entries ADD COLUMN import_key TEXT;
  CREATE UNIQUE INDEX save_entries_import ON save_entries(import_key) WHERE import_key IS NOT NULL;
  `,
];

export function openDb(file: string): DB {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = FULL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  migrate(db);
  return db;
}

function migrate(db: DB): void {
  const current = db.pragma('user_version', { simple: true }) as number;
  for (let v = current; v < MIGRATIONS.length; v++) {
    db.transaction(() => {
      db.exec(MIGRATIONS[v] as string);
      db.pragma(`user_version = ${v + 1}`);
    })();
  }
}

export function getMeta(db: DB, key: string): string | null {
  const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(key) as
    { value: string } | undefined;
  return row?.value ?? null;
}

export function setMeta(db: DB, key: string, value: string): void {
  db.prepare(
    'INSERT INTO meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  ).run(key, value);
}

/** Online backup to a file (used by deploy/backup.sh through the CLI and by tests). */
export async function backupTo(db: DB, file: string): Promise<void> {
  await db.backup(file);
}
