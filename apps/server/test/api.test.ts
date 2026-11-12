import { describe, expect, it } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { makeApi, ORIGIN, PW, uuid, type Api } from './api-harness.js';
import { IDS } from './harness.js';
import { ERRORS } from '@jm/shared';

async function patch(
  api: Api,
  auth: { cookie: string; csrf: string },
  truck: string,
  changes: Record<string, unknown>,
  version?: number,
) {
  const row = api.ctx.state.rows.get(truck);
  return api.call('PATCH', `/api/trucks/${truck}/state`, {
    auth,
    body: { request_id: uuid(), expected_version: version ?? row?.version ?? 0, changes },
  });
}

const code = (r: { body: Record<string, unknown> }) =>
  (r.body.error as { code: string } | undefined)?.code;

describe('auth', () => {
  it('logs in, sets an httpOnly SameSite=Strict cookie, returns csrf; /me works', async () => {
    const api = await makeApi();
    const res = await api.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { origin: ORIGIN },
      payload: { username: 'Admin', password: PW },
    });
    expect(res.statusCode).toBe(200);
    const sc = String(res.headers['set-cookie']);
    expect(sc).toMatch(/HttpOnly/);
    expect(sc).toMatch(/SameSite=Strict/);
    expect(res.json().csrf).toBeTruthy();
    expect(res.json().user.password_hash).toBeUndefined();
    const auth = await api.login('admin');
    const me = await api.call('GET', '/api/auth/me', { auth });
    expect(me.body.user).toMatchObject({ username: 'admin', role: 'admin' });
    // The cookie holds a random token; only its hash is stored.
    const stored = api.ctx.db.prepare('SELECT token_hash FROM sessions').all() as {
      token_hash: string;
    }[];
    expect(stored.every((s) => !auth.cookie.includes(s.token_hash))).toBe(true);
  });

  it('AUTH-001 for a wrong password and for an unknown user (same message)', async () => {
    const api = await makeApi();
    const a = await api.call('POST', '/api/auth/login', {
      body: { username: 'admin', password: 'wrong-password' },
    });
    const b = await api.call('POST', '/api/auth/login', {
      body: { username: 'nobody', password: 'wrong-password' },
    });
    expect([a.status, code(a)]).toEqual([401, 'AUTH-001']);
    expect([b.status, code(b)]).toEqual([401, 'AUTH-001']);
    expect((a.body.error as { message: string }).message).toBe(
      (b.body.error as { message: string }).message,
    );
  });

  it('AUTH-002 after 5 failures in 15 minutes, released after 15 minutes', async () => {
    const api = await makeApi();
    for (let i = 0; i < 5; i++)
      await api.call('POST', '/api/auth/login', {
        body: { username: 'dave', password: 'nope-nope-nope' },
      });
    const locked = await api.call('POST', '/api/auth/login', {
      body: { username: 'dave', password: PW },
    });
    expect([locked.status, code(locked)]).toEqual([429, 'AUTH-002']);
    api.clock.now += 15 * 60_000 + 1000;
    const ok = await api.call('POST', '/api/auth/login', {
      body: { username: 'dave', password: PW },
    });
    expect(ok.status).toBe(200);
  });

  it('AUTH-003 without a session, after logout, and after 12 h idle', async () => {
    const api = await makeApi();
    expect(code(await api.call('GET', '/api/board'))).toBe('AUTH-003');
    const auth = await api.login('dave');
    await api.call('POST', '/api/auth/logout', { auth });
    expect(code(await api.call('GET', '/api/board', { auth }))).toBe('AUTH-003');
    const auth2 = await api.login('dave');
    api.clock.now += 12 * 3600_000 + 1000;
    expect(code(await api.call('GET', '/api/board', { auth: auth2 }))).toBe('AUTH-003');
  });

  it('AUTH-003 after the 7-day absolute lifetime even when active', async () => {
    const api = await makeApi();
    const auth = await api.login('dave');
    for (let i = 0; i < 16; i++) {
      api.clock.now += 11 * 3600_000;
      await api.call('GET', '/api/auth/me', { auth });
    }
    expect(code(await api.call('GET', '/api/auth/me', { auth }))).toBe('AUTH-003');
  });

  it('AUTH-004 for a disabled account', async () => {
    const api = await makeApi();
    const r = await api.call('POST', '/api/auth/login', {
      body: { username: 'gone', password: PW },
    });
    expect([r.status, code(r)]).toEqual([403, 'AUTH-004']);
  });

  it('AUTH-005 forced password change, then normal access', async () => {
    const api = await makeApi();
    const auth = await api.login('newbie');
    expect(code(await api.call('GET', '/api/board', { auth }))).toBe('AUTH-005');
    const short = await api.call('POST', '/api/auth/change-password', {
      auth,
      body: { current_password: PW, new_password: 'short' },
    });
    expect(code(short)).toBe('AUTH-005');
    const ok = await api.call('POST', '/api/auth/change-password', {
      auth,
      body: { current_password: PW, new_password: 'a-much-longer-pass' },
    });
    expect(ok.status).toBe(200);
    expect((await api.call('GET', '/api/board', { auth })).status).toBe(200);
    // Written to the Users sheet as a hash only
    const users = api.fake.peek(IDS.users, "'Users'!A1:J20");
    const row = users.find((r) => r[1] === 'newbie');
    expect(String(row?.[3])).toMatch(/^\$argon2id\$/);
    expect(row?.[7]).toBe('FALSE');
  });
});

describe('CSRF and origin', () => {
  it('rejects a mutating request without X-CSRF or with a foreign Origin', async () => {
    const api = await makeApi();
    const auth = await api.login('admin');
    const noCsrf = await api.call('PATCH', '/api/trucks/T001/state', {
      auth,
      csrf: null,
      body: { request_id: uuid(), expected_version: 0, changes: { status: 'READY' } },
    });
    expect([noCsrf.status, code(noCsrf)]).toEqual([403, 'PERM-003']);
    const evil = await api.call('PATCH', '/api/trucks/T001/state', {
      auth,
      origin: 'https://evil.example',
      body: { request_id: uuid(), expected_version: 0, changes: { status: 'READY' } },
    });
    expect(code(evil)).toBe('PERM-003');
    const noOrigin = await api.call('POST', '/api/auth/login', {
      origin: null,
      body: { username: 'admin', password: PW },
    });
    expect(code(noOrigin)).toBe('PERM-003');
  });
});

describe('board and PATCH', () => {
  it('GET /board from memory with counters, groups and sync status', async () => {
    const api = await makeApi();
    const auth = await api.login('magnus');
    api.fake.calls = [];
    const r = await api.call('GET', '/api/board', { auth });
    expect(r.status).toBe(200);
    expect((r.body.trucks as unknown[]).length).toBe(10);
    expect(r.body.counters).toMatchObject({ total: 8 });
    expect((r.body.groups as { main_disp: string }[])[0]?.main_disp).toBe('MAGNUS');
    expect(api.fake.calls).toHaveLength(0); // never waits for Google
    expect(r.headers['x-request-id']).toBeTruthy();
    expect(String(r.headers['content-security-policy'])).toContain("default-src 'self'");
    expect(r.headers['referrer-policy']).toBe('no-referrer');
  });

  it('200 + version bump + SSE event; idempotent request_id', async () => {
    const api = await makeApi();
    const auth = await api.login('magnus');
    const events: string[] = [];
    api.ctx.bus.subscribe((e) => events.push(e.type));
    const body = {
      request_id: uuid(),
      expected_version: 0,
      changes: { status: 'READY', notes: 'hi' },
    };
    const a = await api.call('PATCH', '/api/trucks/T001/state', { auth, body });
    const b = await api.call('PATCH', '/api/trucks/T001/state', { auth, body });
    expect(a.status).toBe(200);
    expect(a.body).toEqual(b.body);
    expect((a.body.row as { version: number }).version).toBe(1);
    expect(events.filter((e) => e === 'truck.updated')).toHaveLength(1);
    const n = api.ctx.db.prepare('SELECT COUNT(*) n FROM outbox').get() as { n: number };
    expect(n.n).toBe(2);
  });

  it('VER-001 409 returns the current row', async () => {
    const api = await makeApi();
    const auth = await api.login('dave');
    await patch(api, auth, 'T005', { status: 'READY' }, 0);
    const r = await patch(api, auth, 'T005', { status: 'HOME' }, 0);
    expect([r.status, code(r)]).toEqual([409, 'VER-001']);
    expect((r.body.error as { current: { status: string } }).current.status).toBe('READY');
  });

  it('VAL-001, VAL-002 (with N), VAL-003, VAL-004', async () => {
    const api = await makeApi();
    const auth = await api.login('admin');
    const v1 = await patch(api, auth, 'T001', { status: 'FLYING' });
    expect([v1.status, code(v1)]).toEqual([422, 'VAL-001']);
    const v2 = await patch(api, auth, 'T001', { load: 'x'.repeat(61) });
    expect([v2.status, code(v2)]).toEqual([422, 'VAL-002']);
    expect((v2.body.error as { message: string }).message).toBe(
      'Text is too long (max 60 characters).',
    );
    const v3 = await patch(api, auth, 'T001', { total: '12.345' });
    expect([v3.status, code(v3)]).toEqual([422, 'VAL-003']);
    const v4 = await api.call('PATCH', '/api/trucks/T999/state', {
      auth,
      body: { request_id: uuid(), expected_version: 0, changes: { status: 'READY' } },
    });
    expect([v4.status, code(v4)]).toEqual([404, 'VAL-004']);
  });

  it('WARN-001 is a 200 with a warning', async () => {
    const api = await makeApi();
    const auth = await api.login('admin');
    const r = await patch(api, auth, 'T001', { eta_raw: 'after lunch' });
    expect(r.status).toBe(200);
    expect(r.body.warnings).toEqual([{ code: 'WARN-001', message: ERRORS['WARN-001'].ui }]);
  });

  it('PERM-001 identity field, PERM-002 other group, PERM-003 admin route', async () => {
    const api = await makeApi();
    const auth = await api.login('magnus');
    const p1 = await patch(api, auth, 'T001', { driver: 'X' });
    expect([p1.status, code(p1)]).toEqual([403, 'PERM-001']);
    const p2 = await patch(api, auth, 'T005', { status: 'READY' });
    expect([p2.status, code(p2)]).toEqual([403, 'PERM-002']);
    const p2b = await patch(api, auth, 'T009', { notes: 'x' }); // UPCOMING
    expect(code(p2b)).toBe('PERM-002');
    const p3 = await api.call('GET', '/api/admin/users', { auth });
    expect([p3.status, code(p3)]).toEqual([403, 'PERM-003']);
    expect(code(await api.call('POST', '/api/admin/mode', { auth, body: { mode: 'SHEET' } }))).toBe(
      'PERM-003',
    );
    expect(code(await api.call('GET', '/api/admin/events', { auth }))).toBe('PERM-003');
  });

  it('MODE-001 423 in SHEET mode', async () => {
    const api = await makeApi();
    const admin = await api.login('admin');
    const m = await api.call('POST', '/api/admin/mode', { auth: admin, body: { mode: 'SHEET' } });
    expect(m.body.mode).toBe('SHEET');
    expect(api.fake.peek(IDS.board, "'Settings'!A2:B2")[0]).toEqual(['mode', 'SHEET']);
    const r = await patch(api, admin, 'T001', { status: 'READY' });
    expect([r.status, code(r)]).toEqual([423, 'MODE-001']);
    const today = api.fake.peekSheet(IDS.board, 'Today');
    expect(today?.protectedRanges.some((p) => p.warningOnly)).toBe(false);
    await api.call('POST', '/api/admin/mode', { auth: admin, body: { mode: 'NORMAL' } });
    expect((await patch(api, admin, 'T001', { status: 'READY' })).status).toBe(200);
    expect(api.fake.peekSheet(IDS.board, 'Today')?.protectedRanges.some((p) => p.warningOnly)).toBe(
      true,
    );
  });

  it('SYS-001 500 shows request_id; SYS-002 503 on SQLite errors', async () => {
    const api = await makeApi();
    const auth = await api.login('admin');
    api.ctx.service.patchTruck = () => {
      throw new Error('boom');
    };
    const r = await patch(api, auth, 'T001', { status: 'READY' });
    expect([r.status, code(r)]).toEqual([500, 'SYS-001']);
    const err = r.body.error as { message: string; request_id: string };
    expect(err.message).toContain(err.request_id);
    api.ctx.service.patchTruck = () => {
      throw Object.assign(new Error('disk I/O error'), { code: 'SQLITE_IOERR' });
    };
    const s = await patch(api, auth, 'T001', { status: 'READY' });
    expect([s.status, code(s)]).toEqual([503, 'SYS-002']);
  });

  it('/health needs no auth and has no secrets', async () => {
    const api = await makeApi();
    const r = await api.call('GET', '/health');
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ ok: true, mode: 'NORMAL' });
    expect(JSON.stringify(r.body)).not.toMatch(/sheet-0001|key|password/i);
  });
});

describe('gross', () => {
  it('every role can view and edit gross; last write wins; Events recorded', async () => {
    const api = await makeApi();
    for (const u of ['magnus', 'dave', 'avaz', 'admin', 'ceo']) {
      const auth = await api.login(u);
      const r = await api.call('PUT', '/api/gross/2026-11-04/T005', {
        auth,
        body: {
          request_id: uuid(),
          amount: '1,250.50',
          miles: 610,
          day_status: 'ENROUTE',
          load_ref: `LD-${u}`,
        },
      });
      expect(r.status).toBe(200);
    }
    const auth = await api.login('magnus');
    const wk = await api.call('GET', '/api/gross?week=2026-11-06', { auth });
    expect(wk.body.week).toBe('2026-11-02');
    const entries = wk.body.entries as { load_ref: string; amount: number }[];
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ load_ref: 'LD-ceo', amount: 1250.5 });
    expect((wk.body.stats as { rpm: number }).rpm).toBe(2.05);
    await api.ctx.engine.flushOnce();
    const gd = api.fake.peek(IDS.board, "'Gross_Daily'!A2:H");
    expect(gd).toHaveLength(1);
    expect(gd[0]?.[5]).toBe('LD-ceo');
    const bad = await api.call('PUT', '/api/gross/2026-11-04/T005', {
      auth,
      body: { request_id: uuid(), amount: 'abc' },
    });
    expect(code(bad)).toBe('VAL-003');
  });
});

describe('admin', () => {
  it('creates a user with a one-time password, resets and disables', async () => {
    const api = await makeApi();
    const auth = await api.login('admin');
    const c = await api.call('POST', '/api/admin/users', {
      auth,
      body: { username: 'theo', display_name: 'Theo', role: 'dispatch', dispatcher_id: 'D3' },
    });
    expect(c.status).toBe(201);
    const pw = c.body.temp_password as string;
    expect(pw).toHaveLength(14);
    const row = api.fake.peek(IDS.users, "'Users'!A1:J20").find((r) => r[1] === 'theo');
    expect(JSON.stringify(row)).not.toContain(pw);
    const theo = await api.login('theo', pw);
    expect(code(await api.call('GET', '/api/board', { auth: theo }))).toBe('AUTH-005');
    const id = (c.body.user as { user_id: string }).user_id;
    await api.call('PATCH', `/api/admin/users/${id}`, { auth, body: { active: false } });
    expect(code(await api.call('GET', '/api/auth/me', { auth: theo }))).toBe('AUTH-003');
    const again = await api.call('POST', '/api/auth/login', {
      body: { username: 'theo', password: pw },
    });
    expect(code(again)).toBe('AUTH-004');
  });

  it('adds a truck (written to Trucks), it appears on Today after the rebuild', async () => {
    const api = await makeApi();
    const auth = await api.login('admin');
    const r = await api.call('POST', '/api/ref/trucks', {
      auth,
      body: { unit: '#55 ', eq: 'V', dispatcher_id: 'D2' },
    });
    expect(r.status).toBe(201);
    expect(r.body.item).toMatchObject({ truck_id: 'T011', unit: '55' });
    expect(api.ctx.engine.needsRebuild).toBe(true);
    await api.ctx.engine.rebuildToday('test');
    expect(api.fake.peek(IDS.board, "'Today'!A1:A60").some((x) => x[0] === 'T011')).toBe(true);
    const arch = await api.call('PATCH', '/api/ref/trucks/T011', { auth, body: { active: false } });
    expect(arch.status).toBe(200);
    expect(api.ctx.state.rows.has('T011')).toBe(false);
  });

  it('admin sync/events views', async () => {
    const api = await makeApi();
    const auth = await api.login('ceo');
    await patch(api, auth, 'T001', { status: 'READY' });
    const s = await api.call('GET', '/api/admin/sync', { auth });
    expect(s.body).toMatchObject({ mode: 'NORMAL', ready: true });
    const e = await api.call('GET', '/api/admin/events', { auth });
    expect((e.body.items as { field_name: string }[])[0]?.field_name).toBe('status');
  });
});

describe('alerts', () => {
  it('details only for admin/ceo; ack by admin', async () => {
    const api = await makeApi();
    api.ctx.alerts.raise('SYNC-004', 'event xyz: bad value');
    const d = await api.login('magnus');
    const a = await api.call('GET', '/api/alerts', { auth: d });
    expect((a.body.items as { detail: unknown; level: string }[])[0]).toMatchObject({
      detail: null,
      level: 'critical',
    });
    const adm = await api.login('admin');
    const b = await api.call('GET', '/api/alerts', { auth: adm });
    const item = (b.body.items as { id: number; detail: string }[])[0];
    expect(item?.detail).toContain('xyz');
    expect(code(await api.call('POST', `/api/alerts/${item?.id}/ack`, { auth: d }))).toBe(
      'PERM-003',
    );
    expect((await api.call('POST', `/api/alerts/${item?.id}/ack`, { auth: adm })).body.ok).toBe(
      true,
    );
    expect(
      ((await api.call('GET', '/api/alerts', { auth: adm })).body.items as unknown[]).length,
    ).toBe(0);
  });
});

describe('SSE', () => {
  async function listen(api: Api) {
    await api.app.listen({ port: 0, host: '127.0.0.1' });
    return (api.app.server.address() as AddressInfo).port;
  }
  function open(
    port: number,
    cookie: string,
    lastId?: number,
  ): Promise<{ chunks: string[]; close: () => void }> {
    return new Promise((resolve) => {
      const chunks: string[] = [];
      const req = http.get(
        {
          host: '127.0.0.1',
          port,
          path: '/api/stream',
          headers: { cookie, ...(lastId !== undefined ? { 'last-event-id': String(lastId) } : {}) },
        },
        (res) => {
          res.setEncoding('utf8');
          res.on('data', (d: string) => chunks.push(d));
          setTimeout(() => resolve({ chunks, close: () => req.destroy() }), 150);
        },
      );
    });
  }

  it('replays missed events after Last-Event-ID, sends resync when too far behind, heartbeats', async () => {
    const api = await makeApi();
    const auth = await api.login('dave');
    const port = await listen(api);
    const start = api.ctx.bus.lastId;
    api.ctx.bus.publish('alert', { a: 1 });
    api.ctx.bus.publish('alert', { a: 2 });
    const s1 = await open(port, auth.cookie, start + 1);
    const text = s1.chunks.join('');
    expect(text).toContain(`id: ${start + 2}`);
    expect(text).not.toContain(`id: ${start + 1}\n`);
    expect(text).toContain(': ping');
    s1.close();
    for (let i = 0; i < 1100; i++) api.ctx.bus.publish('sync.status', { i });
    const s2 = await open(port, auth.cookie, start);
    expect(s2.chunks.join('')).toContain('event: resync');
    s2.close();
    await api.app.close();
  });

  it('needs a session and caps open streams', async () => {
    const api = await makeApi();
    const port = await listen(api);
    const anon = await new Promise<number>((r) =>
      http.get({ host: '127.0.0.1', port, path: '/api/stream' }, (res) => r(res.statusCode ?? 0)),
    );
    expect(anon).toBe(401);
    const auth = await api.login('dave');
    const streams = [
      await open(port, auth.cookie),
      await open(port, auth.cookie),
      await open(port, auth.cookie),
    ];
    const fourth = await new Promise<number>((r) =>
      http.get(
        { host: '127.0.0.1', port, path: '/api/stream', headers: { cookie: auth.cookie } },
        (res) => r(res.statusCode ?? 0),
      ),
    );
    expect(fourth).toBe(503);
    streams.forEach((s) => s.close());
    await api.app.close();
  });
});

describe('snapshots and logs', () => {
  it('takes the Yesterday snapshot at 00:00 Central and renders the Yesterday tab', async () => {
    const api = await makeApi();
    const { daily, engine } = api.ctx;
    expect(daily.checkDayChange()).toBeNull(); // first run only records the day
    const auth = await api.login('admin');
    await patch(api, auth, 'T001', { status: 'ENROUTE' });
    api.clock.now = Date.parse('2026-11-07T06:00:30Z'); // 00:00:30 CST on 7 Nov
    const snap = daily.checkDayChange();
    expect(snap).toMatchObject({ day: '2026-11-06', taken_late: false });
    expect(api.ctx.alerts.hasOpen('SYS-003')).toBe(false);
    await engine.flushOnce();
    expect(await daily.syncSnapshotToSheet()).toBe(true);
    expect(api.fake.peek(IDS.board, "'Yesterday'!C2")[0]?.[0]).toBe('11/06/2026');
    expect(
      api.fake
        .peek(IDS.board, "'Snapshots'!A2:C30")
        .some((r) => r[1] === 'T001' && r[2] === 'ENROUTE'),
    ).toBe(true);
    const y = await api.call('GET', '/api/yesterday', { auth: await api.login('dave') });
    expect(y.body.day).toBe('2026-11-06');
  });

  it('a snapshot after a restart past midnight is taken late (SYS-003), also on a DST day', async () => {
    const api = await makeApi();
    api.clock.now = Date.parse('2026-10-31T20:00:00Z');
    api.ctx.daily.checkDayChange();
    // Server was down over the fall-back night; comes back 1 Nov 2026 at 9:00 CST.
    api.clock.now = Date.parse('2026-11-01T15:00:00Z');
    const snap = api.ctx.daily.checkDayChange();
    expect(snap).toMatchObject({ day: '2026-10-31', taken_late: true });
    expect(api.ctx.alerts.hasOpen('SYS-003')).toBe(true);
  });

  it('logs WARN/ERROR to the Logs sheet in Uzbek with Central and Tashkent time, no secrets', async () => {
    const api = await makeApi();
    await api.call('POST', '/api/auth/login', {
      body: { username: 'admin', password: 'my-secret-guess' },
    });
    const n = await api.ctx.daily.uploadLogs();
    expect(n).toBeGreaterThan(0);
    const tabs = api.fake.tabTitles(IDS.logs);
    const tab = tabs.find((t) => t.startsWith('Logs_')) as string;
    const rows = api.fake.peek(IDS.logs, `'${tab}'!A1:I50`);
    const row = rows.find((r) => r[3] === 'AUTH-001');
    expect(row?.[7]).toMatch(/amaldan keyin/);
    expect(String(row?.[1])).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
    const all = JSON.stringify(rows) + api.logLines.join('');
    expect(all).not.toContain('my-secret-guess');
    expect(all).not.toContain('argon2id');
  });
});
