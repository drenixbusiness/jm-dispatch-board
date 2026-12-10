/**
 * JM Board server entry point.
 * Startup: config (fail fast) -> logs -> SQLite -> last-known state -> HTTP -> Sheets loops.
 * SIGTERM: stop accepting writes, flush the outbox (max 10 s), upload logs, close SQLite.
 */
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import pino from 'pino';
import { archiveWriteOn, ConfigError, describeConfig, loadConfig } from './config.js';
import { openDb } from './db.js';
import { createOpsLog, REDACT_PATHS } from './core/opslog.js';
import { Datatruck } from './core/datatruck.js';
import { createRealClient, type SheetsClient } from './sheets/client.js';
import { buildApp } from './http/app.js';
import { createContext, startBackground } from './boot.js';
import type { FakeSheets } from './sheets/fake.js';

async function main(): Promise<void> {
  const fakeMode = process.env.JM_FAKE_SHEETS === '1';
  if (fakeMode && process.env.NODE_ENV === 'production') {
    console.error(
      'JM_FAKE_SHEETS cannot be used with NODE_ENV=production. | Productionda soxta Sheets ishlatib bo`lmaydi.',
    );
    process.exit(1);
  }
  let cfg;
  try {
    cfg = loadConfig(process.env, { checkKeyFile: !fakeMode });
  } catch (err) {
    console.error(err instanceof ConfigError ? err.message : err);
    process.exit(1);
  }

  const logDir = join(cfg.DATA_DIR, 'logs');
  const transport = pino.transport({
    targets: [
      {
        target: 'pino-roll',
        options: {
          file: join(logDir, 'jm-board'),
          frequency: 'daily',
          size: '20m',
          mkdir: true,
          limit: { count: 14 },
        },
        level: 'info',
      },
      ...(cfg.NODE_ENV !== 'production'
        ? [{ target: 'pino/file', options: { destination: 1 }, level: 'info' }]
        : []),
    ],
  });
  const logger = pino(
    {
      level: 'info',
      redact: { paths: REDACT_PATHS, censor: '[redacted]' },
      timestamp: pino.stdTimeFunctions.isoTime,
      base: { app: 'jm-board' },
    },
    transport,
  );

  let db;
  try {
    db = openDb(join(cfg.DATA_DIR, 'jm-board.db'));
  } catch (err) {
    logger.fatal(
      { code: 'SYS-002', err: String(err) },
      'SQLite ochilmadi (SYS-002): disk yoki fayl huquqlarini tekshiring.',
    );
    console.error('SYS-002: cannot open SQLite database', err);
    process.exit(1);
  }
  const log = createOpsLog(logger, db);

  let client: SheetsClient;
  let serviceEmail = '';
  if (fakeMode) {
    const { createSeededFake } = await import('./dev/fakeSeed.js');
    client = await createSeededFake(cfg, { grossHistoryWeeks: 10 });
    serviceEmail = 'fake@fake.iam.gserviceaccount.com';
  } else {
    client = await createRealClient(cfg.GOOGLE_SA_KEY_FILE);
    serviceEmail = (
      JSON.parse(readFileSync(cfg.GOOGLE_SA_KEY_FILE, 'utf8')) as { client_email: string }
    ).client_email;
  }

  const here = dirname(fileURLToPath(import.meta.url));
  const webRoot = process.env.JM_WEB_ROOT ?? resolve(here, '../../web/dist');
  const ctx = createContext({
    db,
    client,
    ids: {
      board: cfg.SHEET_BOARD_ID,
      users: cfg.SHEET_USERS_ID,
      logs: cfg.SHEET_LOGS_ID,
      archive: cfg.SHEET_GROSS_ARCHIVE_ID,
      archiveWrite: archiveWriteOn(cfg),
      save: cfg.SHEET_SAVE_BOARD_ID,
    },
    log,
    emails: { owner: cfg.ADMIN_EMAIL, service: serviceEmail },
    http: {
      appOrigin: cfg.APP_ORIGIN,
      cookieName: cfg.SESSION_COOKIE_NAME,
      secureCookies: cfg.NODE_ENV === 'production',
      webRoot,
      maxStreams: 50,
      heartbeatMs: 25_000,
      logDir,
      mutatingPerMinute: Number(process.env.JM_MUTATING_PER_MINUTE ?? 240),
    },
  });
  if (!fakeMode && cfg.DATATRUCK_COMPANY && cfg.DATATRUCK_API_TOKEN)
    ctx.datatruck = new Datatruck(
      cfg.DATATRUCK_COMPANY,
      cfg.DATATRUCK_API_TOKEN,
      cfg.DATATRUCK_LOAD_PATH || undefined,
    );
  const localRows = ctx.engine.loadLocalState();
  log.info(
    'startup',
    `Server ishga tushmoqda. Sozlamalar: ${JSON.stringify(describeConfig(cfg))}. Rejim: ${ctx.state.mode}. SQLite dagi oxirgi holat: ${localRows} ta mashina.${fakeMode ? ' SOXTA SHEETS (test).' : ''}`,
    { upload: true },
  );

  const app = await buildApp(ctx);
  if (fakeMode) {
    const { registerTestRoutes } = await import('./dev/testRoutes.js');
    registerTestRoutes(app, ctx, client as FakeSheets);
  }
  const host = process.env.HOST ?? '127.0.0.1';
  await app.listen({ port: cfg.PORT, host });
  const stopBg = startBackground(ctx);

  // First read outcome is logged by the engine ("sync.first_read"); also log a failure here.
  setTimeout(() => {
    if (!ctx.engine.ready) {
      log.error(
        'SYNC-002',
        'startup',
        "Ishga tushgandan keyin 30 soniya ichida Sheetni o'qib bo'lmadi: board oxirgi saqlangan holat bilan ishlayapti, writer o'chiq.",
        {
          upload: true,
        },
      );
    }
  }, 30_000).unref();

  let stopping = false;
  const shutdown = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    ctx.shuttingDown = true;
    log.info(
      'shutdown',
      `${signal} olindi: yangi o'zgarishlar qabul qilinmaydi, outbox Sheetga yozilmoqda (ko'pi bilan 10 soniya).`,
      {
        upload: true,
      },
    );
    stopBg();
    try {
      await app.close();
    } catch {
      // ignore
    }
    await ctx.engine.stop(10_000);
    await ctx.daily.uploadLogs().catch(() => 0);
    const pending = ctx.engine.syncStatus().pending;
    logger.info(
      { action: 'shutdown', pending },
      `To'xtatildi. Yozilmagan o'zgarishlar: ${pending} (keyingi ishga tushishda yoziladi).`,
    );
    db.close();
    logger.flush();
    setTimeout(() => process.exit(0), 300).unref();
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('unhandledRejection', (err) =>
    log.error('SYS-001', 'process', 'Ushlanmagan promise xatosi', { detail: err }),
  );
}

void main();
