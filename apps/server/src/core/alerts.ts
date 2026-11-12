/**
 * Alerts persist in SQLite and are shown after login until acknowledged.
 * Critical ones (SYNC-002, SYNC-004, SYS-002) show as a red banner.
 * Only admin/ceo see `detail`.
 */
import { CRITICAL_ALERTS, ERRORS, type AlertItem, type ErrorCode } from '@jm/shared';
import type { DB } from '../db.js';
import type { EventBus } from './bus.js';

interface AlertRow {
  id: number;
  code: string;
  level: 'critical' | 'normal';
  message: string;
  detail: string | null;
  created_at: string;
  acked_at: string | null;
}

export class Alerts {
  constructor(
    private readonly db: DB,
    private readonly bus: EventBus,
  ) {}

  /**
   * Raise an alert. If an unacknowledged alert with the same dedupe key exists, nothing new
   * is created (so a flapping condition does not flood the list).
   */
  raise(code: ErrorCode, detail: string | null = null, dedupeKey: string = code): AlertItem | null {
    const open = this.db
      .prepare('SELECT id FROM alerts WHERE dedupe_key = ? AND acked_at IS NULL')
      .get(dedupeKey) as { id: number } | undefined;
    if (open) return null;
    const level = CRITICAL_ALERTS.includes(code) ? 'critical' : 'normal';
    const now = new Date().toISOString();
    const res = this.db
      .prepare(
        'INSERT INTO alerts(code, level, message, detail, dedupe_key, created_at) VALUES(?,?,?,?,?,?)',
      )
      .run(code, level, ERRORS[code].ui, detail, dedupeKey, now);
    const item: AlertItem = {
      id: Number(res.lastInsertRowid),
      code,
      level,
      message: ERRORS[code].ui,
      detail,
      created_at: now,
      acked_at: null,
    };
    this.bus.publish('alert', { ...item, detail: null });
    return item;
  }

  /** Auto-resolve: ack open alerts of a code when the condition clears (e.g. Sheets back). */
  resolve(code: ErrorCode, by = 'system'): void {
    const res = this.db
      .prepare('UPDATE alerts SET acked_at = ?, acked_by = ? WHERE code = ? AND acked_at IS NULL')
      .run(new Date().toISOString(), by, code);
    if (res.changes > 0) this.bus.publish('alert', { resolved: code });
  }

  ack(id: number, by: string): boolean {
    const res = this.db
      .prepare('UPDATE alerts SET acked_at = ?, acked_by = ? WHERE id = ? AND acked_at IS NULL')
      .run(new Date().toISOString(), by, id);
    if (res.changes > 0) this.bus.publish('alert', { acked: id });
    return res.changes > 0;
  }

  list(opts: { includeAcked?: boolean; withDetail: boolean; limit?: number }): AlertItem[] {
    const rows = this.db
      .prepare(
        `SELECT id, code, level, message, detail, created_at, acked_at FROM alerts
         ${opts.includeAcked ? '' : 'WHERE acked_at IS NULL'} ORDER BY id DESC LIMIT ?`,
      )
      .all(opts.limit ?? 100) as AlertRow[];
    return rows.map((r) => ({ ...r, detail: opts.withDetail ? r.detail : null }));
  }

  hasOpen(code: ErrorCode): boolean {
    return !!this.db.prepare('SELECT 1 FROM alerts WHERE code = ? AND acked_at IS NULL').get(code);
  }
}
