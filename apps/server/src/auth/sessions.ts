/**
 * Opaque session tokens. The cookie holds a random token; SQLite stores only its SHA-256.
 * Idle timeout 12 h, absolute lifetime 7 days, revocable.
 */
import { createHash, randomBytes } from 'node:crypto';
import type { DB } from '../db.js';

export const IDLE_MS = 12 * 3600_000;
export const ABSOLUTE_MS = 7 * 24 * 3600_000;

export interface Session {
  token_hash: string;
  user_id: string;
  csrf: string;
  created_at: number;
  last_seen_at: number;
}

const sha = (t: string) => createHash('sha256').update(t).digest('hex');

export class Sessions {
  constructor(
    private readonly db: DB,
    private readonly now: () => number = Date.now,
  ) {}

  create(userId: string): { token: string; csrf: string } {
    const token = randomBytes(32).toString('base64url');
    const csrf = randomBytes(24).toString('base64url');
    const t = this.now();
    this.db
      .prepare(
        'INSERT INTO sessions(token_hash, user_id, csrf, created_at, last_seen_at) VALUES(?,?,?,?,?)',
      )
      .run(sha(token), userId, csrf, t, t);
    return { token, csrf };
  }

  /** Validate and touch. Returns null if unknown, revoked, idle too long or too old. */
  get(token: string | undefined): Session | null {
    if (!token || token.length > 100) return null;
    const s = this.db
      .prepare(
        'SELECT token_hash, user_id, csrf, created_at, last_seen_at FROM sessions WHERE token_hash = ? AND revoked = 0',
      )
      .get(sha(token)) as Session | undefined;
    if (!s) return null;
    const t = this.now();
    if (t - s.last_seen_at > IDLE_MS || t - s.created_at > ABSOLUTE_MS) {
      this.revokeHash(s.token_hash);
      return null;
    }
    // Touch at most once a minute (fewer writes).
    if (t - s.last_seen_at > 60_000) {
      this.db
        .prepare('UPDATE sessions SET last_seen_at = ? WHERE token_hash = ?')
        .run(t, s.token_hash);
      s.last_seen_at = t;
    }
    return s;
  }

  revoke(token: string): void {
    this.revokeHash(sha(token));
  }

  private revokeHash(h: string): void {
    this.db.prepare('UPDATE sessions SET revoked = 1 WHERE token_hash = ?').run(h);
  }

  revokeAllForUser(userId: string, exceptToken?: string): number {
    const except = exceptToken ? sha(exceptToken) : '';
    return this.db
      .prepare(
        'UPDATE sessions SET revoked = 1 WHERE user_id = ? AND token_hash != ? AND revoked = 0',
      )
      .run(userId, except).changes;
  }

  cleanup(): number {
    const t = this.now();
    return this.db
      .prepare('DELETE FROM sessions WHERE revoked = 1 OR last_seen_at < ? OR created_at < ?')
      .run(t - IDLE_MS, t - ABSOLUTE_MS).changes;
  }
}
