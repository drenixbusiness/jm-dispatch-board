/**
 * SQLite outbox. A change is durable once its outbox row is committed.
 * Status: pending -> written | quarantined (400, admin alert) | superseded (Sheet won).
 */
import type { CellValue } from '../sheets/client.js';
import type { DB } from '../db.js';
import type { EventRow } from '@jm/shared';
import type { TodayCol } from '../sheets/layout.js';

export type CellWrite =
  | { kind: 'today'; truck_id: string; col: TodayCol; value: CellValue | null }
  | {
      kind: 'gross';
      work_day: string;
      truck_id: string;
      /** Full Gross_Daily row (A..H) as it should be after this change. */
      row: (CellValue | null)[];
    };

export interface OutboxPayload {
  event: EventRow;
  cells: CellWrite[];
}

export interface OutboxItem {
  id: number;
  event_id: string;
  entity_id: string;
  field_name: string;
  attempts: number;
  created_at: string;
  payload: OutboxPayload;
}

interface OutboxDbRow {
  id: number;
  event_id: string;
  entity_id: string;
  field_name: string;
  attempts: number;
  created_at: string;
  payload_json: string;
}

/** Call inside the caller's transaction. */
export function enqueue(db: DB, p: OutboxPayload): void {
  db.prepare(
    `INSERT INTO outbox(event_id, request_id, entity_type, entity_id, field_name, payload_json, created_at)
     VALUES(?,?,?,?,?,?,?)`,
  ).run(
    p.event.event_id,
    p.event.request_id,
    p.event.entity_type,
    p.event.entity_id,
    p.event.field_name,
    JSON.stringify(p),
    p.event.at_utc,
  );
}

export function pendingItems(db: DB, limit = 200): OutboxItem[] {
  const rows = db
    .prepare(
      `SELECT id, event_id, entity_id, field_name, attempts, created_at, payload_json
       FROM outbox WHERE status = 'pending' ORDER BY id LIMIT ?`,
    )
    .all(limit) as OutboxDbRow[];
  return rows.map((r) => ({
    id: r.id,
    event_id: r.event_id,
    entity_id: r.entity_id,
    field_name: r.field_name,
    attempts: r.attempts,
    created_at: r.created_at,
    payload: JSON.parse(r.payload_json) as OutboxPayload,
  }));
}

export function pendingCount(db: DB): number {
  return (
    db.prepare(`SELECT COUNT(*) n FROM outbox WHERE status = 'pending'`).get() as { n: number }
  ).n;
}

export function oldestPendingAt(db: DB): string | null {
  const r = db
    .prepare(`SELECT created_at FROM outbox WHERE status = 'pending' ORDER BY id LIMIT 1`)
    .get() as { created_at: string } | undefined;
  return r?.created_at ?? null;
}

export function markWritten(db: DB, ids: number[], at: string): void {
  const st = db.prepare(
    `UPDATE outbox SET status = 'written', written_at = ? WHERE id = ? AND status = 'pending'`,
  );
  db.transaction(() => ids.forEach((id) => st.run(at, id)))();
}

export function markQuarantined(db: DB, id: number, error: string): void {
  db.prepare(`UPDATE outbox SET status = 'quarantined', last_error = ? WHERE id = ?`).run(
    error,
    id,
  );
}

export function bumpAttempts(db: DB, ids: number[], error: string): void {
  const st = db.prepare(`UPDATE outbox SET attempts = attempts + 1, last_error = ? WHERE id = ?`);
  db.transaction(() => ids.forEach((id) => st.run(error, id)))();
}

/** Pending items that would write this Today cell (for Sheet-wins conflicts). */
export function pendingForCell(db: DB, truckId: string, field: string): number[] {
  return (
    db
      .prepare(
        `SELECT id FROM outbox WHERE status = 'pending' AND entity_type = 'truck' AND entity_id = ? AND field_name = ?`,
      )
      .all(truckId, field) as { id: number }[]
  ).map((r) => r.id);
}

export function markSuperseded(db: DB, ids: number[]): void {
  const st = db.prepare(
    `UPDATE outbox SET status = 'superseded' WHERE id = ? AND status = 'pending'`,
  );
  for (const id of ids) st.run(id);
}

export function getSynced(db: DB, entityId: string, field: string): string | null {
  const r = db
    .prepare('SELECT value FROM synced_state WHERE entity_id = ? AND field_name = ?')
    .get(entityId, field) as { value: string } | undefined;
  return r?.value ?? null;
}

export function setSynced(db: DB, entityId: string, field: string, value: string): void {
  db.prepare(
    `INSERT INTO synced_state(entity_id, field_name, value) VALUES(?,?,?)
     ON CONFLICT(entity_id, field_name) DO UPDATE SET value = excluded.value`,
  ).run(entityId, field, value);
}

/** Prune old written/superseded rows (keep 45 days locally for the admin Events view). */
export function pruneOutbox(db: DB, olderThanIso: string): number {
  return db
    .prepare(`DELETE FROM outbox WHERE status IN ('written','superseded') AND created_at < ?`)
    .run(olderThanIso).changes;
}
