/**
 * Operational log. Every line carries request_id, actor, action and code when there is one.
 * Full logs go to local files (pino). WARN/ERROR, startup/shutdown and mode changes are also
 * queued (SQLite log_buffer) for the Logs Google Sheet uploader, with a clear Uzbek message
 * that says what went wrong and after which action.
 * Never log passwords, hashes, cookies, auth headers or keys: pino redaction + callers.
 */
import pino from 'pino';
import { ERRORS, logTimes, type ErrorCode } from '@jm/shared';
import type { DB } from '../db.js';
import { logsTabName } from '../sheets/layout.js';
import { businessDay } from '@jm/shared';

export const REDACT_PATHS = [
  'password',
  'new_password',
  'current_password',
  'password_hash',
  '*.password',
  '*.new_password',
  '*.current_password',
  '*.password_hash',
  'req.headers.cookie',
  'req.headers.authorization',
  'req.headers["x-csrf"]',
  'res.headers["set-cookie"]',
  'headers.cookie',
  'cookie',
  'token',
  'csrf',
  'private_key',
  '*.private_key',
];

export interface LogExtra {
  actor?: string;
  request_id?: string;
  detail?: unknown;
  /** Force upload to the Logs sheet (startup, shutdown, mode change). */
  upload?: boolean;
}

export type Level = 'info' | 'warn' | 'error';

export interface OpsLog {
  pino: pino.Logger;
  info(action: string, message_uz: string, extra?: LogExtra): void;
  warn(code: ErrorCode | null, action: string, message_uz: string, extra?: LogExtra): void;
  error(code: ErrorCode | null, action: string, message_uz: string, extra?: LogExtra): void;
}

const MAX_DETAIL = 1500;

function detailText(d: unknown): string {
  if (d === undefined || d === null) return '';
  let s: string;
  if (d instanceof Error) s = `${d.name}: ${d.message}`;
  else if (typeof d === 'string') s = d;
  else {
    try {
      s = JSON.stringify(d);
    } catch {
      s = String(d);
    }
  }
  return s.length > MAX_DETAIL ? s.slice(0, MAX_DETAIL) + '…' : s;
}

export function createOpsLog(logger: pino.Logger, db: DB | null): OpsLog {
  const queue = (level: Level, code: string, action: string, msg: string, extra: LogExtra) => {
    if (!db) return;
    const now = new Date();
    const t = logTimes(now);
    const row = [
      t.central,
      t.tashkent,
      level.toUpperCase(),
      code,
      extra.actor ?? '',
      action,
      extra.request_id ?? '',
      msg,
      detailText(extra.detail),
    ];
    try {
      db.prepare('INSERT INTO log_buffer(tab, row_json) VALUES(?, ?)').run(
        logsTabName(businessDay(now)),
        JSON.stringify(row),
      );
      // Keep the buffer bounded if Google is down for a long time.
      db.prepare(
        'DELETE FROM log_buffer WHERE id <= (SELECT MAX(id) FROM log_buffer) - 5000',
      ).run();
    } catch {
      // logging must never break the app
    }
  };

  const write = (
    level: Level,
    code: ErrorCode | null,
    action: string,
    msg: string,
    extra: LogExtra = {},
  ) => {
    const fields = {
      code: code ?? undefined,
      action,
      actor: extra.actor,
      request_id: extra.request_id,
      detail: extra.detail instanceof Error ? detailText(extra.detail) : extra.detail,
      uz: msg,
      code_uz: code ? ERRORS[code].uz : undefined,
    };
    logger[level](fields, msg);
    if (level !== 'info' || extra.upload) queue(level, code ?? '', action, msg, extra);
  };

  return {
    pino: logger,
    info: (action, msg, extra) => write('info', null, action, msg, extra),
    warn: (code, action, msg, extra) => write('warn', code, action, msg, extra),
    error: (code, action, msg, extra) => write('error', code, action, msg, extra),
  };
}

/** A logger that prints nothing (tests). */
export function silentOpsLog(db: DB | null = null): OpsLog {
  return createOpsLog(pino({ level: 'silent' }), db);
}
