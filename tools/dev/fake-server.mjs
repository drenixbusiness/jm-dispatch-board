// Starts the server with the in-memory fake Sheets (development and e2e only).
// Usage: node tools/dev/fake-server.mjs [port]
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const port = process.argv[2] ?? process.env.PORT ?? '3100';
const env = {
  ...process.env,
  JM_FAKE_SHEETS: '1',
  NODE_ENV: 'development',
  PORT: port,
  HOST: '127.0.0.1',
  APP_ORIGIN: `http://localhost:${port}`,
  DATA_DIR: process.env.DATA_DIR ?? mkdtempSync(join(tmpdir(), 'jmboard-fake-')),
  GOOGLE_SA_KEY_FILE: 'fake',
  SHEET_BOARD_ID: 'fake-board-000001',
  SHEET_USERS_ID: 'fake-users-000001',
  SHEET_LOGS_ID: 'fake-logs-0000001',
  SHEET_GROSS_ARCHIVE_ID: 'fake-archive-00001',
  SHEET_SAVE_BOARD_ID: 'fake-saveboard-0001',
  ADMIN_EMAIL: 'owner@example.com',
  JM_MUTATING_PER_MINUTE: process.env.JM_MUTATING_PER_MINUTE ?? '5000',
};
// JM_DIST=1 runs the production bundle (npm run build first) with the production heap limit.
const args =
  process.env.JM_DIST === '1' && existsSync('apps/server/dist/main.js')
    ? ['--max-old-space-size=256', 'apps/server/dist/main.js']
    : ['--import', 'tsx', 'apps/server/src/main.ts'];
const child = spawn(process.execPath, args, { env, stdio: 'inherit' });
const stop = () => child.kill('SIGTERM');
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
child.on('exit', (code) => process.exit(code ?? 0));
