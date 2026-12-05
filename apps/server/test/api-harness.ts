import type { FastifyInstance } from 'fastify';
import { HEADERS } from '../src/sheets/layout.js';
import { openDb } from '../src/db.js';
import { createContext } from '../src/boot.js';
import { buildApp } from '../src/http/app.js';
import type { AppContext } from '../src/http/context.js';
import { createOpsLog } from '../src/core/opslog.js';
import { FakeSheets } from '../src/sheets/fake.js';
import { hashPassword } from '../src/auth/passwords.js';
import type { CellValue } from '../src/sheets/client.js';
import pino from 'pino';
import { IDS, seedFake } from './harness.js';

export const ORIGIN = 'https://board.test';
export const PW = 'correct-horse-1';

const USERS: [string, string, string | null, boolean, boolean, string?, boolean?][] = [
  // username, role, dispatcher, active, must_change, dispatcher_ids (update), read_only
  ['admin', 'admin', null, true, false],
  ['ceo', 'ceo', null, true, false],
  ['magnus', 'dispatch', 'D1', true, false],
  ['frank', 'dispatch', 'D2', true, false],
  ['dave', 'update', null, true, false, 'D1,D2'],
  ['avaz', 'afterhours', null, true, false],
  ['newbie', 'update', null, true, true],
  ['gone', 'update', null, false, false],
  ['viewer', 'afterhours', null, true, false, '', true],
];

let cachedHash: string | null = null;

export interface Api {
  fake: FakeSheets;
  ctx: AppContext;
  app: FastifyInstance;
  clock: { now: number };
  logLines: string[];
  login(username: string, password?: string): Promise<{ cookie: string; csrf: string }>;
  call(
    method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
    url: string,
    opts?: {
      auth?: { cookie: string; csrf: string };
      body?: unknown;
      origin?: string | null;
      csrf?: string | null;
    },
  ): Promise<{ status: number; body: Record<string, unknown>; headers: Record<string, unknown> }>;
}

export async function makeApi(webRoot: string | null = null): Promise<Api> {
  const fake = new FakeSheets(Object.values(IDS).filter((v) => typeof v === 'string'));
  await seedFake(fake);
  cachedHash ??= await hashPassword(PW);
  const now = new Date().toISOString();
  const rows: CellValue[][] = USERS.map(([u, role, d, active, must, ids, ro], i) =>
    HEADERS.Users.map((h): CellValue => {
      const rec: Record<string, CellValue> = {
        user_id: `U${i + 1}`,
        username: u,
        display_name: u.toUpperCase(),
        password_hash: cachedHash as string,
        role,
        dispatcher_id: d ?? '',
        active: active ? 'TRUE' : 'FALSE',
        must_change_password: must ? 'TRUE' : 'FALSE',
        created_at: now,
        updated_at: now,
        dispatcher_ids: ids ?? '',
        read_only: ro ? 'TRUE' : 'FALSE',
      };
      return rec[h] ?? '';
    }),
  );
  await fake.spreadsheets.values.batchUpdate({
    spreadsheetId: IDS.users,
    requestBody: { valueInputOption: 'RAW', data: [{ range: "'Users'!A2", values: rows }] },
  });
  const clock = { now: Date.parse('2026-11-06T15:00:00Z') };
  fake.clock = () => clock.now;
  const db = openDb(':memory:');
  const logLines: string[] = [];
  const logger = pino({ level: 'info' }, { write: (s: string) => logLines.push(s) });
  const ctx = createContext({
    db,
    client: fake,
    ids: IDS,
    log: createOpsLog(logger, db),
    emails: { owner: 'owner@example.com', service: 'sa@example.iam.gserviceaccount.com' },
    now: () => new Date(clock.now),
    timeoutMs: 50,
    http: {
      appOrigin: ORIGIN,
      cookieName: 'jm_session',
      secureCookies: false,
      webRoot,
      maxStreams: 3,
      heartbeatMs: 50,
      logDir: null,
      mutatingPerMinute: 1000,
    },
  });
  await ctx.engine.readOnce();
  await ctx.engine.rebuildToday('test');
  const app = await buildApp(ctx);

  const call: Api['call'] = async (method, url, opts = {}) => {
    const headers: Record<string, string> = {};
    const origin = opts.origin === undefined ? ORIGIN : opts.origin;
    if (origin) headers.origin = origin;
    if (opts.auth) headers.cookie = opts.auth.cookie;
    const csrf = opts.csrf === undefined ? opts.auth?.csrf : opts.csrf;
    if (csrf) headers['x-csrf'] = csrf;
    const res = await app.inject({ method, url, headers, payload: opts.body as never });
    let body: Record<string, unknown> = {};
    try {
      body = res.json();
    } catch {
      body = { raw: res.body };
    }
    return { status: res.statusCode, body, headers: res.headers };
  };

  const login: Api['login'] = async (username, password = PW) => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { origin: ORIGIN },
      payload: { username, password },
    });
    if (res.statusCode !== 200) throw new Error(`login ${username}: ${res.statusCode} ${res.body}`);
    const c = res.cookies.find((x) => x.name === 'jm_session');
    return { cookie: `jm_session=${c?.value}`, csrf: (res.json() as { csrf: string }).csrf };
  };

  return { fake, ctx, app, clock, logLines, login, call };
}

let n = 0;
export function uuid(): string {
  n++;
  return `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
}
