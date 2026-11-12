// Starts the server with the in-memory fake Sheets (development and e2e only).
// Usage: node tools/dev/fake-server.mjs [port]
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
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
  ADMIN_EMAIL: 'owner@example.com',
  JM_MUTATING_PER_MINUTE: '5000',
};
const child = spawn(process.execPath, ['--import', 'tsx', 'apps/server/src/main.ts'], {
  env,
  stdio: 'inherit',
});
const stop = () => child.kill('SIGTERM');
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
child.on('exit', (code) => process.exit(code ?? 0));
