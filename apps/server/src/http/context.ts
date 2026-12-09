import type { UserRecord } from '@jm/shared';
import type { DB } from '../db.js';
import type { Alerts } from '../core/alerts.js';
import type { EventBus } from '../core/bus.js';
import type { OpsLog } from '../core/opslog.js';
import type { BoardService } from '../core/service.js';
import type { AdminService } from '../core/admin.js';
import type { BoardState } from '../core/state.js';
import type { Sessions, Session } from '../auth/sessions.js';
import type { Lockout } from '../auth/lockout.js';
import type { SyncEngine } from '../sync/engine.js';
import type { DailyJobs } from '../sync/daily.js';
import type { Metrics } from '../core/metrics.js';
import type { Insights } from '../core/insights.js';
import type { Datatruck } from '../core/datatruck.js';
import type { SaveBoard } from '../core/saveboard.js';

export interface HttpConfig {
  appOrigin: string;
  cookieName: string;
  secureCookies: boolean;
  /** Built SPA (apps/web/dist). Optional in tests. */
  webRoot: string | null;
  maxStreams: number;
  heartbeatMs: number;
  logDir: string | null;
  /** Requests per minute per session on mutating routes. */
  mutatingPerMinute: number;
}

export interface AppContext {
  cfg: HttpConfig;
  db: DB;
  state: BoardState;
  bus: EventBus;
  alerts: Alerts;
  log: OpsLog;
  engine: SyncEngine;
  service: BoardService;
  admin: AdminService;
  sessions: Sessions;
  lockout: Lockout;
  daily: DailyJobs;
  metrics: Metrics;
  insights: Insights;
  save: SaveBoard;
  datatruck?: Datatruck;
  /** The server clock (a fixed clock in tests). */
  now: () => Date;
  startedAt: number;
  /** Set during graceful shutdown: refuse writes. */
  shuttingDown: boolean;
}

declare module 'fastify' {
  interface FastifyRequest {
    user?: UserRecord;
    session?: Session;
    sessionToken?: string;
    /** Error code sent with the response (for metrics). */
    errorCode?: string;
  }
}
