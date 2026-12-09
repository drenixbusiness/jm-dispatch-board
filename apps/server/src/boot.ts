/**
 * Builds the application context and starts the background loops.
 * Shared by main.ts and the tests.
 */
import { addDays, businessDay } from '@jm/shared';
import type { DB } from './db.js';
import { Alerts } from './core/alerts.js';
import { AdminService, loadTruckMoves } from './core/admin.js';
import { EventBus } from './core/bus.js';
import type { OpsLog } from './core/opslog.js';
import { BoardService } from './core/service.js';
import { BoardState } from './core/state.js';
import { instrumentSheets, Metrics } from './core/metrics.js';
import { Insights } from './core/insights.js';
import { SaveBoard } from './core/saveboard.js';
import { Lockout } from './auth/lockout.js';
import { Sessions } from './auth/sessions.js';
import type { AppContext, HttpConfig } from './http/context.js';
import type { SheetsClient } from './sheets/client.js';
import { WriteBudget } from './sync/budget.js';
import { DailyJobs } from './sync/daily.js';
import { SyncEngine, type SheetIds } from './sync/engine.js';
import { pruneOutbox } from './sync/outbox.js';
import { SheetOps } from './sync/sheetops.js';

export interface BootOptions {
  db: DB;
  client: SheetsClient;
  ids: SheetIds;
  http: HttpConfig;
  log: OpsLog;
  emails: { owner: string; service: string };
  now?: () => Date;
  timeoutMs?: number;
}

export function createContext(o: BootOptions): AppContext {
  const now = o.now ?? (() => new Date());
  const metrics = new Metrics();
  const client = instrumentSheets(o.client, metrics);
  const state = new BoardState();
  state.moves = loadTruckMoves(o.db);
  const bus = new EventBus(1000);
  const alerts = new Alerts(o.db, bus);
  const budget = new WriteBudget(30, 60_000, () => now().getTime());
  const engine = new SyncEngine({
    db: o.db,
    client,
    ids: o.ids,
    state,
    bus,
    alerts,
    log: o.log,
    budget,
    now,
    timeoutMs: o.timeoutMs ?? 30_000,
  });
  const sessions = new Sessions(o.db, () => now().getTime());
  const ops = new SheetOps(engine, client, o.timeoutMs ?? 30_000);
  const admin = new AdminService({
    db: o.db,
    engine,
    ops,
    sessions,
    log: o.log,
    emails: o.emails,
    now,
  });
  const service = new BoardService(o.db, state, bus, now);
  const daily = new DailyJobs(engine, now);
  return {
    cfg: o.http,
    db: o.db,
    state,
    bus,
    alerts,
    log: o.log,
    engine,
    service,
    admin,
    sessions,
    lockout: new Lockout(() => now().getTime()),
    daily,
    metrics,
    insights: new Insights(o.db, state, now),
    save: new SaveBoard({
      db: o.db,
      engine,
      now,
      timeoutMs: o.timeoutMs ?? 30_000,
      serviceEmail: o.emails.service,
    }),
    now,
    startedAt: Date.now(),
    shuttingDown: false,
  };
}

/** Start reader/writer loops and periodic jobs. Returns a stop function. */
export function startBackground(ctx: AppContext): () => void {
  const { engine, daily } = ctx;
  let lastSyncState = '';
  engine.onAfterRead = async () => {
    await engine.restoreGrossIfEmpty();
    daily.checkDayChange();
    await daily.syncSnapshotToSheet();
    await daily.rotateEventsIfNeeded();
    await daily.readArchiveIfDue(); // Gross archive into history, every 15 minutes (read-only)
  };
  engine.start();

  const timers: NodeJS.Timeout[] = [];
  const every = (ms: number, fn: () => Promise<unknown> | unknown) => {
    const t = setInterval(() => {
      Promise.resolve()
        .then(fn)
        .catch((err) =>
          ctx.log.error('SYS-001', 'background', 'Fon vazifasida kutilmagan xato', { detail: err }),
        );
    }, ms);
    t.unref();
    timers.push(t);
  };

  // Day change check every 20 s (snapshot at 00:00 Central).
  every(20_000, async () => {
    if (!engine.ready) return;
    if (daily.checkDayChange()) {
      await daily.syncSnapshotToSheet();
      await daily.rotateEventsIfNeeded();
    }
  });
  // Gross tab render (debounced inside), logs upload, sync status push.
  every(30_000, async () => {
    await daily.renderGrossIfDirty((a, b) => ctx.service.grossRange(a, b));
    await daily.archiveGrossWeeks((a, b) => ctx.service.grossRange(a, b));
    await daily.uploadLogs();
    await ctx.save.syncSheet(); // Save board: each changed dispatcher tab rewritten
    engine.checkDelay();
    const s = JSON.stringify(engine.syncStatus());
    if (s !== lastSyncState) lastSyncState = s;
  });
  // Housekeeping hourly.
  every(3600_000, () => {
    ctx.sessions.cleanup();
    pruneOutbox(ctx.db, new Date(Date.now() - 45 * 86400_000).toISOString());
    ctx.db
      .prepare('DELETE FROM requests WHERE created_at < ?')
      .run(new Date(Date.now() - 2 * 86400_000).toISOString());
    const keep = addDays(businessDay(), -60);
    ctx.db.prepare('DELETE FROM snapshots WHERE snap_day < ?').run(keep);
  });

  return () => timers.forEach((t) => clearInterval(t));
}
