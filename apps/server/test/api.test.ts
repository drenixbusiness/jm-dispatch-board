import { describe, expect, it, vi } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { getMeta, setMeta } from '../src/db.js';
import { Datatruck } from '../src/core/datatruck.js';
import { groupTitle } from '../src/core/saveboard.js';
import { makeApi, ORIGIN, PW, uuid, type Api } from './api-harness.js';
import { IDS } from './harness.js';
import {
  ERRORS,
  type DashboardResponse,
  type GrossHistoryResponse,
  type LoadsResponse,
  type MetricsResponse,
} from '@jm/shared';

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

describe('content security policy', () => {
  it('allows exactly the inline scripts of index.html, by hash', async () => {
    const { inlineScriptHashes } = await import('../src/http/app.js');
    const { createHash } = await import('node:crypto');
    const code = "try{document.documentElement.dataset.theme='dark'}catch(e){}";
    const html = `<head><script>${code}</script><script type="module" src="/a.js"></script></head>`;
    const sha = createHash('sha256').update(code).digest('base64');
    expect(inlineScriptHashes(html)).toEqual([`'sha256-${sha}'`]);
    expect(inlineScriptHashes('<p>no scripts</p>')).toEqual([]);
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
    expect((r.body.trucks as unknown[]).length).toBe(8);
    expect(r.body.counters).toMatchObject({ total: 8 });
    expect((r.body.groups as { main_disp: string }[])[0]?.main_disp).toBe('MAGNUS');
    expect(api.fake.calls).toHaveLength(0); // never waits for Google
    expect(r.headers['x-request-id']).toBeTruthy();
    expect(String(r.headers['content-security-policy'])).toContain("default-src 'self'");
    expect(r.headers['referrer-policy']).toBe('no-referrer');
  });

  it('shows assigned Upcoming and unassigned trucks only to Admin and CEO on Board and Yesterday', async () => {
    const api = await makeApi();
    const admin = await api.login('admin');
    expect((await patch(api, admin, 'T001', { status: 'UPCOMING' })).status).toBe(200);
    expect((await patch(api, admin, 'T009', { status: 'READY' })).status).toBe(200);
    api.ctx.daily.takeSnapshot('2026-11-05', false);

    for (const username of ['magnus', 'dave', 'avaz', 'admin', 'ceo']) {
      const auth = username === 'admin' ? admin : await api.login(username);
      const allowed = username === 'admin' || username === 'ceo';
      for (const path of ['/api/board', '/api/yesterday']) {
        const response = await api.call('GET', path, { auth });
        expect(response.status).toBe(200);
        const ids = (response.body.trucks as { truck_id: string }[]).map((r) => r.truck_id);
        expect(ids).toContain('T002');
        for (const id of ['T001', 'T009']) expect(ids.includes(id)).toBe(allowed);
      }
      if (!allowed)
        expect(code(await patch(api, auth, 'T001', { notes: 'hidden row' }))).toBe('PERM-002');
    }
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

  it('keeps a request reference separate from the user message on server errors', async () => {
    const api = await makeApi();
    const auth = await api.login('admin');
    api.ctx.service.patchTruck = () => {
      throw new Error('boom');
    };
    const r = await patch(api, auth, 'T001', { status: 'READY' });
    expect([r.status, code(r)]).toEqual([500, 'SYS-001']);
    const err = r.body.error as { message: string; request_id: string };
    expect(err.request_id).toBe(r.headers['x-request-id']);
    expect(err.message).toBe('Something went wrong. Try again shortly.');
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

describe('load details', () => {
  it('enforces a trailer, deadhead first, valid date order, and dispatcher ownership on Board', async () => {
    const api = await makeApi();
    const dispatcher = await api.login('magnus');
    expect(code(await patch(api, dispatcher, 'T005', { trailer_id: 'TR-X' }))).toBe('PERM-002');
    expect(code(await patch(api, await api.login('dave'), 'T001', { trailer_id: 'TR-X' }))).toBe(
      'PERM-001',
    );
    expect(code(await patch(api, dispatcher, 'T001', { load: 'LD-1' }))).toBe('VAL-005');
    expect(code(await patch(api, dispatcher, 'T001', { loaded_miles: 200 }))).toBe('VAL-006');
    expect(code(await patch(api, dispatcher, 'T001', { deadhead_miles: 0 }))).toBe('VAL-006');
    expect(code(await patch(api, dispatcher, 'T001', { deadhead_miles: -1 }))).toBe('VAL-008');
    expect(code(await patch(api, dispatcher, 'T001', { pickup_date: '2026-02-30' }))).toBe(
      'VAL-007',
    );
    expect(
      code(
        await patch(api, dispatcher, 'T001', {
          pickup_date: '2026-11-08',
          delivery_date: '2026-11-07',
        }),
      ),
    ).toBe('VAL-007');
    const changes = {
      load: 'LD-1',
      trailer_id: '0007',
      deadhead_miles: 10,
      loaded_miles: 190,
      pickup_date: '2026-10-30',
      delivery_date: '2026-11-07', // Eight calendar days, crossing DST.
    };
    const saved = await patch(api, dispatcher, 'T001', changes);
    expect(saved.status).toBe(200);
    expect(saved.body.row).toMatchObject(changes);
    expect(code(await patch(api, dispatcher, 'T001', { deadhead_miles: null }))).toBe('VAL-006');
    expect(code(await patch(api, dispatcher, 'T001', { load: 'LD-2' }))).toBe('VAL-005');
    expect(code(await patch(api, dispatcher, 'T001', { trailer_id: '' }))).toBe('VAL-005');
    await api.ctx.engine.flushOnce();
    const row = api.fake.peek(IDS.board, "'Today'!O13:W40").find((r) => r[0] === 'T001');
    expect(row?.slice(4)).toEqual(['0007', 10, 190, '2026-10-30', '2026-11-07']);
    await api.ctx.engine.readOnce();
    expect(api.ctx.state.rows.get('T001')).toMatchObject(changes);
  });
});

describe('CEO Loads and Datatruck', () => {
  it('combines all daily and archived Gross loads newest first, preserving the saved details', async () => {
    const api = await makeApi();
    const dispatcher = await api.login('magnus');
    const ceo = await api.login('ceo');
    const dates = { pickup_date: '2026-11-06', delivery_date: '2026-11-14' };
    expect(
      (await patch(api, dispatcher, 'T001', { load: 'BOARD-LD', trailer_id: 'TR-1', ...dates }))
        .status,
    ).toBe(200);
    for (const day of ['2026-11-06', '2026-10-30']) {
      expect(
        (
          await api.call('PUT', `/api/gross/${day}/T001`, {
            auth: ceo,
            body: {
              request_id: uuid(),
              load_ref: `GROSS-${day}`,
              trailer_id: 'TR-2',
              ...dates,
              amount: 1250,
              deadhead_miles: 20,
              loaded_miles: 400,
            },
          })
        ).status,
      ).toBe(200);
    }
    api.ctx.db
      .prepare("INSERT INTO archive_weeks VALUES ('2026-10-26','archive',8000,2,2200)")
      .run();
    const archived = api.ctx.db.prepare(
      `INSERT INTO archive_entries(week, work_day, grp, driver, unit, amount, miles, load_ref)
       VALUES ('2026-10-26', ?, ?, ?, ?, ?, 420, ?)`,
    );
    archived.run(
      '2026-10-30',
      'Magnus',
      'Archived driver',
      `# ${api.ctx.state.rows.get('T001')!.unit}`,
      1500,
      'GROSS-2026-10-30',
    );
    archived.run('2026-10-28', 'Former dispatcher', 'Legacy driver', '9999', 700, 'ARCHIVE-LD');
    for (const role of ['ceo', 'admin']) {
      const auth = await api.login(role);
      const res = await api.call('GET', '/api/loads', { auth });
      expect(res.status).toBe(200);
      expect(res.body.total).toBe(3);
      expect(res.body.items).toEqual([
        expect.objectContaining({
          truck_id: 'T001',
          load_id: 'GROSS-2026-11-06',
          work_day: '2026-11-06',
          trailer_id: 'TR-2',
          price: 1250,
          deadhead_miles: 20,
          loaded_miles: 400,
          ...dates,
        }),
        expect.objectContaining({
          load_id: 'GROSS-2026-10-30',
          price: 1500,
          driver: 'Archived driver',
          trailer_id: 'TR-2',
          loaded_miles: 400,
        }),
        expect.objectContaining({
          load_id: 'ARCHIVE-LD',
          price: 700,
          driver: 'Legacy driver',
          dispatcher: 'Former dispatcher',
        }),
      ]);
    }
    const filtered = await api.call(
      'GET',
      '/api/loads?from=2026-10-28&to=2026-10-30&dispatcher=Former+dispatcher&q=legacy',
      { auth: ceo },
    );
    expect(filtered.body.items).toEqual([
      expect.objectContaining({ load_id: 'ARCHIVE-LD', price: 700 }),
    ]);
    const late = await api.call('GET', '/api/loads?late=1', { auth: ceo });
    expect(late.body.total).toBe(2);
    const wrongRange = await api.call('GET', '/api/loads?from=2026-11-01&to=2026-10-01', {
      auth: ceo,
    });
    expect(code(wrongRange)).toBe('VAL-002');

    for (let i = 0; i < 51; i++)
      archived.run('2026-10-27', 'Magnus', 'Earlier driver', '99', 100, `EXTRA-${i}`);
    const first = (await api.call('GET', '/api/loads', { auth: ceo }))
      .body as unknown as LoadsResponse;
    const next = (await api.call('GET', '/api/loads?page=2', { auth: ceo }))
      .body as unknown as LoadsResponse;
    expect(first).toMatchObject({ page: 1, page_size: 50, total: 54 });
    expect(first.items).toHaveLength(50);
    expect(next).toMatchObject({ page: 2, total: 54 });
    expect(next.items).toHaveLength(4);
    expect(new Set([...first.items, ...next.items].map((row) => row.load_id)).size).toBe(54);
    for (const name of ['magnus', 'dave', 'avaz']) {
      expect(code(await api.call('GET', '/api/loads', { auth: await api.login(name) }))).toBe(
        'PERM-003',
      );
    }
  });

  it('opens an archive Load ID in the Datatruck web app, using the exact internal order ID', async () => {
    const api = await makeApi();
    const ceo = await api.login('ceo');
    const dispatcher = await api.login('magnus');
    api.ctx.db
      .prepare(
        `INSERT INTO archive_entries(week, work_day, grp, driver, unit, load_ref)
       VALUES ('2026-10-26', '2026-10-28', 'Magnus', 'Former Driver', '99', 'ARC/52')`,
      )
      .run();
    const request = vi.fn<typeof fetch>(async () =>
      Response.json({ count: 1, results: [{ id: 987, load_id: 'ARC/52' }] }),
    );
    api.ctx.datatruck = new Datatruck('test-workspace', 'test-token', undefined, request);
    const url = '/api/loads/datatruck?loadId=ARC%2F52';
    expect((await api.call('GET', url, { auth: dispatcher })).status).toBe(403);
    expect(
      (await api.call('GET', '/api/loads/datatruck?loadId=unknown', { auth: ceo })).status,
    ).toBe(404);
    expect(request).not.toHaveBeenCalled();
    const res = await api.call('GET', url, { auth: ceo });
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe('https://app.datatruck.io/load-management/load-detail/987');
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('only resolves a visible saved load to the correct Datatruck order', async () => {
    const api = await makeApi();
    const dispatcher = await api.login('magnus');
    const updater = await api.login('dave');
    const load = 'LD/12 & 3';
    expect((await patch(api, dispatcher, 'T001', { load, trailer_id: 'TR-1' })).status).toBe(200);
    expect(
      (
        await api.call('PUT', '/api/gross/2026-11-06/T001', {
          auth: dispatcher,
          body: { request_id: uuid(), load_ref: load, trailer_id: 'TR-2' },
        })
      ).status,
    ).toBe(200);
    const path = `/api/datatruck/open/T001?${new URLSearchParams({ loadId: load })}`;
    expect((await api.call('GET', path, { auth: dispatcher })).status).toBe(503);
    const response = (count: number, load_id = load) =>
      Response.json({ count, results: [{ id: 123, load_id }] });
    const request = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(async () => response(2))
      .mockImplementationOnce(async () => response(1, 'another-load'))
      .mockImplementationOnce(async () => new Response(null, { status: 429 }))
      .mockImplementation(async () => response(1));
    api.ctx.datatruck = new Datatruck(
      'test-workspace',
      'test-token',
      '/load/{orderId}?load={loadId}',
      request,
    );
    expect((await api.call('GET', '/api/auth/me', { auth: dispatcher })).body.datatruck_links).toBe(
      true,
    );
    expect((await api.call('GET', `${path}&day=2026-11-06`, { auth: updater })).status).toBe(403);
    expect(
      (await api.call('GET', '/api/datatruck/open/T001?loadId=old', { auth: dispatcher })).status,
    ).toBe(404);
    expect(request).not.toHaveBeenCalled();
    for (const status of [409, 404, 503]) {
      const reply = await api.call('GET', path, { auth: dispatcher });
      expect(reply.status).toBe(status);
      expect(reply.headers.location).toBeUndefined();
    }
    const result = await api.call('GET', path, { auth: dispatcher });
    expect(result.status).toBe(302);
    expect(result.headers.location).toBe(
      'https://test-workspace.datatruck.io/load/123?load=LD%2F12%20%26%203',
    );
    expect(result.headers['cache-control']).toBe('no-store');
    expect((await api.call('GET', `${path}&day=2026-11-06`, { auth: dispatcher })).status).toBe(
      302,
    );
    expect(request).toHaveBeenCalledTimes(4);
    const [url, options] = request.mock.calls[0] ?? [];
    const endpoint = new URL(String(url));
    expect(endpoint.origin + endpoint.pathname).toBe(
      'https://test-workspace.datatruck.io/api/v1/openapi/orders/',
    );
    expect(JSON.parse(endpoint.searchParams.get('filter') ?? '')).toEqual([
      { column: 'load_id', value: load, contains: 'is' },
    ]);
    expect(options).toMatchObject({
      headers: { authorization: 'Token test-token' },
      redirect: 'error',
    });
  });

  it('opens Load IDs typed with "#", "/" or two loads in one cell by their bare numbers', async () => {
    const api = await makeApi();
    const ceo = await api.login('ceo');
    const save = api.ctx.db.prepare(
      `INSERT INTO archive_entries(week, work_day, grp, driver, unit, load_ref)
       VALUES ('2026-10-26', '2026-10-28', 'Magnus', 'Driver', '99', ?)`,
    );
    for (const text of ['# 0927028', '5179830 // 5179834', '5150661 / 5170818']) save.run(text);
    // Datatruck keeps bare numbers; 5150661 and 5170818 are not there.
    const orders: Record<string, number> = { '0927028': 24204, '5179830': 24623, '5179834': 24624 };
    const request = vi.fn<typeof fetch>(async (url) => {
      const [f] = JSON.parse(new URL(String(url)).searchParams.get('filter') ?? '[]') as {
        value: string;
      }[];
      const id = f ? orders[f.value] : undefined;
      return Response.json(
        id ? { count: 1, results: [{ id, load_id: f?.value }] } : { count: 0, results: [] },
      );
    });
    api.ctx.datatruck = new Datatruck('test-workspace', 'test-token', undefined, request);
    const open = (q: Record<string, string>) =>
      api.call('GET', `/api/loads/datatruck?${new URLSearchParams(q)}`, { auth: ceo });
    const detail = 'https://app.datatruck.io/load-management/load-detail/';

    const hash = await open({ loadId: '# 0927028' });
    expect(hash.status).toBe(302);
    expect(hash.headers.location).toBe(`${detail}24204`);
    // two loads in one cell: each link names its load
    for (const [part, id] of [
      ['5179830', 24623],
      ['5179834', 24624],
    ] as const) {
      const r = await open({ loadId: '5179830 // 5179834', part });
      expect(r.headers.location).toBe(`${detail}${id}`);
    }
    // a part that is not in the saved text is refused without asking Datatruck
    const calls = request.mock.calls.length;
    expect((await open({ loadId: '5179830 // 5179834', part: '0927028' })).status).toBe(404);
    expect(request.mock.calls.length).toBe(calls);
    // not in Datatruck: the exact text, then each number, then 404
    const asked = () =>
      request.mock.calls.map(
        ([url]) =>
          (
            JSON.parse(new URL(String(url)).searchParams.get('filter') ?? '[]') as {
              value: string;
            }[]
          )[0]?.value,
      );
    const before = asked().length;
    const missing = await open({ loadId: '5150661 / 5170818' });
    expect(missing.status).toBe(404);
    expect(asked().slice(before)).toEqual(['5150661 / 5170818', '5150661', '5170818']);
  });
});

describe('gross', () => {
  const put = (
    api: Api,
    auth: { cookie: string; csrf: string },
    day: string,
    truck: string,
    body: Record<string, unknown>,
  ) =>
    api.call('PUT', `/api/gross/${day}/${truck}`, { auth, body: { request_id: uuid(), ...body } });

  it('preserves legacy total mileage and computes the total when a split is entered', async () => {
    const api = await makeApi();
    const dispatcher = await api.login('magnus');
    const day = '2026-11-06';
    api.ctx.db
      .prepare(
        'INSERT INTO gross_daily(work_day, truck_id, miles, load_ref, updated_by, updated_at) VALUES(?, ?, ?, ?, ?, ?)',
      )
      .run(day, 'T001', 300, 'OLD', 'sheet', '2026-11-06');
    const save = (body: Record<string, unknown>) => put(api, dispatcher, day, 'T001', body);
    expect((await save({ amount: 500 })).body).toMatchObject({
      miles: 300,
      loaded_miles: null,
      deadhead_miles: null,
    });
    expect(code(await save({ load_ref: 'NEW' }))).toBe('VAL-005');
    expect(code(await save({ loaded_miles: 240 }))).toBe('VAL-006');
    expect(code(await save({ deadhead_miles: 0, loaded_miles: 240 }))).toBe('VAL-006');
    expect(
      (await save({ load_ref: 'NEW', trailer_id: 'TR-A', deadhead_miles: 60, loaded_miles: 240 }))
        .body,
    ).toMatchObject({ miles: 300, loaded_miles: 240, deadhead_miles: 60, trailer_id: 'TR-A' });
    expect(code(await save({ deadhead_miles: null }))).toBe('VAL-006');
    expect((await save({ deadhead_miles: null, loaded_miles: null })).body).toMatchObject({
      miles: null,
    });
  });

  it('dispatch sees and edits own group (current week); updaters see no Gross; admin/ceo any; last write wins', async () => {
    const api = await makeApi(); // clock: Fri 2026-11-06, week of Mon 2026-11-02
    const body = {
      amount: '1,250.50',
      deadhead_miles: 10,
      loaded_miles: 600,
      day_status: 'ENROUTE',
      trailer_id: 'TR-5',
    };
    // T005 belongs to D2 (frank)
    const frank = await api.login('frank');
    expect(
      (await put(api, frank, '2026-11-04', 'T005', { ...body, load_ref: 'LD-frank' })).status,
    ).toBe(200);
    const magnus = await api.login('magnus');
    expect(code(await put(api, magnus, '2026-11-04', 'T005', body))).toBe('PERM-002');
    expect(code(await put(api, frank, '2026-10-28', 'T005', body))).toBe('PERM-005');
    for (const u of ['dave', 'avaz']) {
      expect(code(await put(api, await api.login(u), '2026-11-04', 'T005', body))).toBe('PERM-003');
    }
    for (const u of ['admin', 'ceo']) {
      const r = await put(api, await api.login(u), '2026-11-04', 'T005', {
        ...body,
        load_ref: `LD-${u}`,
      });
      expect(r.status).toBe(200);
    }
    // a past week is fine for admin/ceo
    expect(
      (await put(api, await api.login('ceo'), '2026-10-28', 'T005', { amount: 900 })).status,
    ).toBe(200);
    // admin and ceo look at every group; frank (D2) at his own group only
    type Wk = {
      week: string;
      entries: { load_ref: string; amount: number; dispatcher_id: string }[];
      trucks: { dispatcher_id: string | null }[];
      groups: { dispatcher_id: string | null }[];
      stats: { total_gross: number };
    };
    const week = async (u: string) =>
      (await api.call('GET', '/api/gross?week=2026-11-06', { auth: await api.login(u) }))
        .body as Wk;
    for (const u of ['admin', 'ceo', 'frank']) {
      const wk = await week(u);
      expect(wk.week).toBe('2026-11-02');
      expect(wk.entries).toHaveLength(1);
      expect(wk.entries[0]).toMatchObject({
        load_ref: 'LD-ceo',
        amount: 1250.5,
        dispatcher_id: 'D2',
      });
    }
    const own = await week('frank');
    expect(own.trucks.length).toBeGreaterThan(0);
    expect(own.trucks.every((t) => t.dispatcher_id === 'D2')).toBe(true);
    expect(own.groups.map((g) => g.dispatcher_id)).toEqual(['D2']);
    // magnus (D1) sees none of D2's Gross: no entries, no totals
    const other = await week('magnus');
    expect(other.entries).toHaveLength(0);
    expect(other.stats.total_gross).toBe(0);
    expect(other.trucks.every((t) => t.dispatcher_id === 'D1')).toBe(true);
    // updaters and afterhours (view-only too) see no Gross at all
    for (const u of ['dave', 'avaz', 'viewer']) {
      expect(
        code(await api.call('GET', '/api/gross?week=2026-11-06', { auth: await api.login(u) })),
      ).toBe('PERM-003');
    }
    // the board's Total (the week's Gross) is blanked the same way
    expect((await patch(api, await api.login('admin'), 'T005', { total: '777' })).status).toBe(200);
    const t005 = async (u: string) =>
      (
        (await api.call('GET', '/api/board', { auth: await api.login(u) })).body.trucks as {
          truck_id: string;
          total: number | null;
        }[]
      ).find((t) => t.truck_id === 'T005')?.total;
    expect(await t005('frank')).toBe(777);
    expect(await t005('admin')).toBe(777);
    expect(await t005('magnus')).toBeNull();
    expect(await t005('dave')).toBeNull();
    expect(await t005('avaz')).toBeNull();
    await api.ctx.engine.flushOnce();
    const gd = api.fake.peek(IDS.board, "'Gross_Daily'!A2:J");
    expect(gd).toHaveLength(2);
    const row = gd.find((r) => r[0] === '2026-11-04');
    expect(row?.[5]).toBe('LD-ceo');
    expect(row?.[8]).toBe('D2'); // dispatcher of the time
    expect(code(await put(api, frank, '2026-11-04', 'T005', { amount: 'abc' }))).toBe('VAL-003');
  });

  it('Plan reach starts at minus the weekly plan and rises with every amount', async () => {
    const api = await makeApi(); // week of Mon 2026-11-02, plan 8000
    const admin = await api.login('admin');
    const t005 = async () =>
      (
        (await api.call('GET', '/api/gross?week=2026-11-06', { auth: admin })).body.trucks as {
          truck_id: string;
          total: number;
          plan_reach: number | null;
        }[]
      ).find((t) => t.truck_id === 'T005');
    expect(await t005()).toMatchObject({ total: 0, plan_reach: -8000 });
    expect((await put(api, admin, '2026-11-04', 'T005', { amount: 1500 })).status).toBe(200);
    expect(await t005()).toMatchObject({ total: 1500, plan_reach: -6500 });
    expect((await put(api, admin, '2026-11-05', 'T005', { amount: 8000 })).status).toBe(200);
    expect(await t005()).toMatchObject({ total: 9500, plan_reach: 1500 });
  });

  it('history keeps the group of the time after a truck moves to another dispatcher', async () => {
    const api = await makeApi();
    const ceo = await api.login('ceo');
    expect(
      (
        await put(api, ceo, '2026-10-27', 'T005', {
          amount: 3000,
          deadhead_miles: 10,
          loaded_miles: 990,
        })
      ).status,
    ).toBe(200);
    const mv = await api.call('PATCH', '/api/ref/trucks/T005', {
      auth: ceo,
      body: { dispatcher_id: 'D1' },
    });
    expect(mv.status).toBe(200);
    await api.ctx.engine.rebuildToday('test');
    // past week: still D2; this week: the truck's new group D1 decides who may edit
    const h = await api.call(
      'GET',
      '/api/gross/history?from=2026-10-01&to=2026-11-30&group_by=dispatcher',
      { auth: ceo },
    );
    expect(h.status).toBe(200);
    expect((h.body.groups as { key: string; amount: number }[])[0]).toMatchObject({
      key: 'D2',
      amount: 3000,
    });
    // moved today (Fri) with no day chosen: Thursday stays Frank's, from Friday on Magnus's
    const frank = await api.login('frank');
    const magnus = await api.login('magnus');
    expect((await put(api, frank, '2026-11-05', 'T005', { amount: 1 })).status).toBe(200);
    expect(code(await put(api, magnus, '2026-11-05', 'T005', { amount: 1 }))).toBe('PERM-002');
    expect(code(await put(api, frank, '2026-11-06', 'T005', { amount: 1 }))).toBe('PERM-002');
    expect((await put(api, magnus, '2026-11-06', 'T005', { amount: 1 })).status).toBe(200);
  });
});

describe('roles: updater groups and view-only accounts', () => {
  it('an updater changes Status, ETA, Notes of assigned groups only', async () => {
    const api = await makeApi();
    const dave = await api.login('dave'); // D1, D2
    expect(
      (await patch(api, dave, 'T001', { status: 'ENROUTE', eta_raw: '06 5 PM', notes: 'ok' }))
        .status,
    ).toBe(200);
    expect(code(await patch(api, dave, 'T005', { load: 'L1' }))).toBe('PERM-001');
    expect(code(await patch(api, dave, 'T005', { total: '100' }))).toBe('PERM-001');
    expect(code(await patch(api, dave, 'T008', { notes: 'x' }))).toBe('PERM-002'); // D3
    expect(code(await patch(api, dave, 'T009', { notes: 'x' }))).toBe('PERM-002'); // UPCOMING
  });

  it('a view-only account can look and sign in, but not change anything', async () => {
    const api = await makeApi();
    const v = await api.login('viewer');
    expect((await api.call('GET', '/api/board', { auth: v })).status).toBe(200);
    expect(code(await patch(api, v, 'T001', { notes: 'x' }))).toBe('PERM-004');
    const g = await api.call('PUT', '/api/gross/2026-11-04/T001', {
      auth: v,
      body: { request_id: uuid(), amount: 1 },
    });
    expect(code(g)).toBe('PERM-004');
    expect((await api.call('POST', '/api/auth/logout', { auth: v })).status).toBe(200);
  });
});

describe('admin: users', () => {
  it('edits a user: rename, role, groups, restrict, block; deletes; guards', async () => {
    const api = await makeApi();
    const admin = await api.login('admin');
    const users = (await api.call('GET', '/api/admin/users', { auth: admin })).body.items as {
      user_id: string;
      username: string;
    }[];
    const id = (u: string) => users.find((x) => x.username === u)?.user_id as string;

    // rename + make an updater for D1/D3
    const r1 = await api.call('PATCH', `/api/admin/users/${id('avaz')}`, {
      auth: admin,
      body: {
        username: 'avazbek',
        display_name: 'Avazbek',
        role: 'update',
        dispatcher_ids: ['D1', 'D3'],
      },
    });
    expect(r1.status).toBe(200);
    expect(r1.body.user).toMatchObject({
      username: 'avazbek',
      role: 'update',
      dispatcher_ids: ['D1', 'D3'],
    });
    expect(api.ctx.state.users.has('avaz')).toBe(false);
    const row = api.fake.peek(IDS.users, "'Users'!A1:L20").find((r) => r[1] === 'avazbek');
    expect(row?.[10]).toBe('D1,D3');
    // unknown group
    const bad = await api.call('PATCH', `/api/admin/users/${id('avaz')}`, {
      auth: admin,
      body: { dispatcher_ids: ['D9'] },
    });
    expect(code(bad)).toBe('VAL-004');
    // taken username
    const taken = await api.call('PATCH', `/api/admin/users/${id('frank')}`, {
      auth: admin,
      body: { username: 'magnus' },
    });
    expect(code(taken)).toBe('VAL-002');

    // restrict -> PERM-004 on changes
    const magnus = await api.login('magnus');
    await api.call('PATCH', `/api/admin/users/${id('magnus')}`, {
      auth: admin,
      body: { read_only: true },
    });
    expect(code(await patch(api, magnus, 'T001', { notes: 'x' }))).toBe('PERM-004');
    await api.call('PATCH', `/api/admin/users/${id('magnus')}`, {
      auth: admin,
      body: { read_only: false },
    });
    expect((await patch(api, magnus, 'T001', { notes: 'y' })).status).toBe(200);

    // guards: not yourself, the last admin stays; admin is the top role (it changes a CEO and
    // makes CEOs), a CEO never touches an admin account nor makes admins
    expect(
      code(
        await api.call('PATCH', `/api/admin/users/${id('admin')}`, {
          auth: admin,
          body: { active: false },
        }),
      ),
    ).toBe('PERM-003');
    expect(code(await api.call('DELETE', `/api/admin/users/${id('admin')}`, { auth: admin }))).toBe(
      'PERM-003',
    );
    const ceo = await api.login('ceo');
    expect(
      (
        await api.call('PATCH', `/api/admin/users/${id('ceo')}`, {
          auth: admin,
          body: { display_name: 'Chief' },
        })
      ).status,
    ).toBe(200);
    for (const body of [{ reset_password: true }, { display_name: 'X' }, { active: false }]) {
      expect(
        code(await api.call('PATCH', `/api/admin/users/${id('admin')}`, { auth: ceo, body })),
      ).toBe('PERM-003');
    }
    expect(code(await api.call('DELETE', `/api/admin/users/${id('admin')}`, { auth: ceo }))).toBe(
      'PERM-003',
    );
    expect(
      code(
        await api.call('PATCH', `/api/admin/users/${id('frank')}`, {
          auth: ceo,
          body: { role: 'admin' },
        }),
      ),
    ).toBe('PERM-003');
    expect(
      code(
        await api.call('POST', '/api/admin/users', {
          auth: ceo,
          body: { username: 'boss2', display_name: 'Boss', role: 'admin' },
        }),
      ),
    ).toBe('PERM-003');
    // a CEO still manages everyone below admin
    expect(
      (
        await api.call('PATCH', `/api/admin/users/${id('magnus')}`, {
          auth: ceo,
          body: { display_name: 'Magnus D1' },
        })
      ).status,
    ).toBe(200);
    // an admin resets a CEO's password (the CEO's sessions end)
    const ceoReset = await api.call('PATCH', `/api/admin/users/${id('ceo')}`, {
      auth: admin,
      body: { reset_password: true },
    });
    expect(ceoReset.status).toBe(200);
    expect(typeof ceoReset.body.temp_password).toBe('string');
    expect(code(await api.call('GET', '/api/auth/me', { auth: ceo }))).toBe('AUTH-003');

    // delete: row cleared in the sheet, sessions end
    const frank = await api.login('frank');
    expect(
      (await api.call('DELETE', `/api/admin/users/${id('frank')}`, { auth: admin })).status,
    ).toBe(200);
    expect(code(await api.call('GET', '/api/auth/me', { auth: frank }))).toBe('AUTH-003');
    expect(api.fake.peek(IDS.users, "'Users'!A1:L20").some((r) => r[1] === 'frank')).toBe(false);
    await api.ctx.engine.readOnce(); // the 60 s users reload keeps it gone
    expect(api.ctx.state.users.has('frank')).toBe(false);
    // a dispatch user cannot manage users
    expect(code(await api.call('DELETE', `/api/admin/users/${id('dave')}`, { auth: magnus }))).toBe(
      'PERM-003',
    );
  });
});

describe('CEO insights and admin metrics', () => {
  it('drivers: CEO edits, removes and deletes; dispatchers and updaters edit their own only', async () => {
    const api = await makeApi();
    const [ceo, magnus, dave, avazbek] = await Promise.all(
      ['ceo', 'magnus', 'dave', 'avaz'].map((u) => api.login(u)),
    );
    type D = { driver_id: string; name: string; truck_id: string | null };
    type T = { truck_id: string; dispatcher_id: string | null };
    const list = async <X>(auth: typeof ceo, kind: string) =>
      ((await api.call('GET', `/api/ref/${kind}`, { auth })).body as { items: X[] }).items;
    const trucks = await list<T>(ceo, 'trucks');
    const drivers = await list<D>(ceo, 'drivers');
    const groupOf = (d: D) => trucks.find((t) => t.truck_id === d.truck_id)?.dispatcher_id;
    const inGroup = (g: string) => drivers.find((d) => groupOf(d) === g) as D;
    const own = inGroup('D1');
    const others = inGroup('D2');
    // a driver outside Dave's groups (D1-D3): another group or no group at all
    const far = drivers.find((d) => !['D1', 'D2', 'D3'].includes(groupOf(d) ?? '')) as D;
    expect(far).toBeDefined();

    // a dispatcher sees only the drivers of the own group
    const mine = await list<D>(magnus, 'drivers');
    expect(mine.length).toBeGreaterThan(0);
    expect(mine.every((d) => groupOf(d) === 'D1')).toBe(true);
    expect((await list<T>(magnus, 'trucks')).every((t) => t.dispatcher_id === 'D1')).toBe(true);
    // ... and fixes name and phone of an own driver
    const edit = (auth: typeof ceo, d: D, body: object) =>
      api.call('PATCH', `/api/ref/drivers/${d.driver_id}`, { auth, body });
    const ok = await edit(magnus, own, { name: 'Fixed Name', phone: '(630) 555-0101' });
    expect(ok.status).toBe(200);
    expect((ok.body as { item: D & { phone: string } }).item).toMatchObject({
      name: 'Fixed Name',
      phone: '6305550101',
    });
    expect(code(await edit(magnus, others, { name: 'X' }))).toBe('PERM-002');
    // moving, archiving or deleting stays with admin and CEO
    expect((await edit(magnus, own, { truck_id: null })).status).toBe(403);
    expect((await edit(magnus, own, { active: false })).status).toBe(403);
    const del = (auth: typeof ceo, d: D) =>
      api.call('DELETE', `/api/ref/drivers/${d.driver_id}`, { auth });
    expect(code(await del(magnus, own))).toBe('PERM-003');
    // an updater edits drivers of the assigned groups only; afterhours not at all
    expect((await edit(dave, others, { phone: '6305550102' })).status).toBe(200);
    expect(code(await edit(dave, far, { name: 'X' }))).toBe('PERM-002');
    expect(code(await edit(avazbek, own, { name: 'X' }))).toBe('PERM-003');
    expect(code(await api.call('GET', '/api/ref/drivers', { auth: avazbek }))).toBe('PERM-003');

    // the CEO takes a driver out of the group (off the truck) and deletes another for good
    expect((await edit(ceo, others, { truck_id: null })).status).toBe(200);
    expect(
      (await list<D>(ceo, 'drivers')).find((d) => d.driver_id === others.driver_id),
    ).toMatchObject({ truck_id: null });
    expect((await del(ceo, far)).status).toBe(204);
    expect((await list<D>(ceo, 'drivers')).some((d) => d.driver_id === far.driver_id)).toBe(false);
    expect(code(await del(ceo, far))).toBe('VAL-004');
  });

  it('a truck moved mid-week: old group keeps the days before, new group enters the rest', async () => {
    const api = await makeApi(); // Fri 2026-11-06; week 11-02 .. 11-08
    const [ceo, magnus, frank] = await Promise.all(
      ['ceo', 'magnus', 'frank'].map((u) => api.login(u)),
    );
    const put = (auth: typeof ceo, day: string, amount: number) =>
      api.call('PUT', `/api/gross/${day}/T001`, { auth, body: { request_id: uuid(), amount } });
    // T001 is Magnus's (D1): Mon, Tue and Wed entered before the move
    for (const day of ['2026-11-02', '2026-11-03', '2026-11-04'])
      expect((await put(magnus, day, 1000)).status).toBe(200);
    const move = (body: object) =>
      api.call('PATCH', '/api/ref/trucks/T001', {
        auth: ceo,
        body: { dispatcher_id: 'D2', ...body },
      });
    // the start day must be in this week and not after today
    expect(code(await move({ effective_day: '2026-10-30' }))).toBe('VAL-002');
    expect(code(await move({ effective_day: '2026-11-07' }))).toBe('VAL-002');
    // the driver works for Frank (D2) from Wednesday on
    expect((await move({ effective_day: '2026-11-04' })).status).toBe(200);

    type Week = {
      days: string[];
      trucks: {
        truck_id: string;
        dispatcher_id: string | null;
        days_owner: (string | null)[];
        total: number;
        others_total: number;
      }[];
      entries: { work_day: string; truck_id: string; dispatcher_id: string | null }[];
    };
    const week = async (auth: typeof ceo) =>
      (await api.call('GET', '/api/gross?week=2026-11-02', { auth })).body as Week;
    const split = ['D1', 'D1', 'D2', 'D2', 'D2', 'D2', 'D2'];
    // the CEO sees the truck in both groups, each with its own days
    const all = (await week(ceo)).trucks.filter((t) => t.truck_id === 'T001');
    expect(all.map((t) => t.dispatcher_id).sort()).toEqual(['D1', 'D2']);
    expect(all.every((t) => JSON.stringify(t.days_owner) === JSON.stringify(split))).toBe(true);
    expect(all.find((t) => t.dispatcher_id === 'D1')).toMatchObject({
      total: 2000,
      others_total: 1000,
    });
    expect(all.find((t) => t.dispatcher_id === 'D2')).toMatchObject({
      total: 1000,
      others_total: 2000,
    });
    // Magnus: the row for his two days; the entries of Frank's days are not his to see
    const m = await week(magnus);
    expect(m.trucks.filter((t) => t.truck_id === 'T001').map((t) => t.dispatcher_id)).toEqual([
      'D1',
    ]);
    // not Frank's Gross, not even as a sum
    expect(m.trucks.find((t) => t.truck_id === 'T001')).toMatchObject({
      total: 2000,
      others_total: 0,
    });
    // he still sees the name of the group the truck went to
    expect((m as Week & { group_names: Record<string, string> }).group_names.D2).toBeTruthy();
    expect(
      m.entries
        .filter((e) => e.truck_id === 'T001')
        .map((e) => e.work_day)
        .sort(),
    ).toEqual(['2026-11-02', '2026-11-03']);
    // Wednesday, entered before the move, now counts for Frank
    const f = await week(frank);
    expect(
      f.entries.find((e) => e.truck_id === 'T001' && e.work_day === '2026-11-04'),
    ).toMatchObject({
      dispatcher_id: 'D2',
    });
    // each enters only own days
    expect((await put(magnus, '2026-11-03', 1200)).status).toBe(200);
    expect(code(await put(magnus, '2026-11-05', 500))).toBe('PERM-002');
    expect(code(await put(frank, '2026-11-02', 500))).toBe('PERM-002');
    const thu = await put(frank, '2026-11-05', 900);
    expect(thu.status).toBe(200);
    expect((thu.body as { dispatcher_id: string }).dispatcher_id).toBe('D2');
    // Top dispatchers count each day for its own group
    const dash = (await api.call('GET', '/api/dashboard', { auth: ceo })).body as {
      by_dispatcher: { dispatcher_id: string; week: number }[];
    };
    const wk = (id: string) => dash.by_dispatcher.find((x) => x.dispatcher_id === id)?.week ?? 0;
    expect(wk('D1')).toBeGreaterThanOrEqual(2200);
    const before = wk('D2');
    expect(before).toBeGreaterThanOrEqual(1900);
    // the move survives a restart (it is in SQLite)
    const { loadTruckMoves } = await import('../src/core/admin.js');
    expect(loadTruckMoves(api.ctx.db).get('T001')).toEqual([
      { day: '2026-11-04', from_id: 'D1', to_id: 'D2' },
    ]);
  });

  it('Save board: own rows per dispatcher, all for the CEO, a tab per dispatcher in the sheet', async () => {
    const api = await makeApi();
    await api.fake.spreadsheets.batchUpdate({
      spreadsheetId: IDS.save,
      requestBody: { requests: [{ addSheet: { properties: { title: 'Sheet1' } } }] },
    });
    const [ceo, magnus, frank, dave] = await Promise.all(
      ['ceo', 'magnus', 'frank', 'dave'].map((u) => api.login(u)),
    );
    const add = (auth: typeof ceo, body: object) => api.call('POST', '/api/save', { auth, body });
    const row = {
      load_id: '6PH3205',
      driver: 'BRICENO HARRY',
      day: '2026-11-03',
      booked_rate: 1200,
      driver_rate: 1150,
      note: '',
    };
    // Magnus saved $50 on one load and added $68 on another
    const a = await add(magnus, row);
    expect(a.status).toBe(201);
    expect(a.body).toMatchObject({ dispatcher_id: 'D1', amount: 50, kind: 'Saved' });
    const b = await add(magnus, {
      ...row,
      load_id: '6SR7423',
      day: '2026-11-04',
      booked_rate: 1022,
      driver_rate: 1090,
      dispatcher_id: 'D2', // ignored: a dispatcher writes to own group
    });
    expect(b.body).toMatchObject({ dispatcher_id: 'D1', amount: -68, kind: 'Added' });
    // the same load twice in one group is refused
    expect(code(await add(magnus, { ...row, load_id: '6ph3205' }))).toBe('VAL-002');
    // Frank has his own row; the same load ID in another group is fine
    expect((await add(frank, { ...row, driver: 'SIMPSON SHAWN' })).status).toBe(201);
    // updaters have no Save board
    expect(code(await api.call('GET', '/api/save', { auth: dave }))).toBe('PERM-003');
    expect(code(await add(dave, row))).toBe('PERM-003');

    type View = { entries: { id: string; dispatcher_id: string; load_id: string }[] };
    const view = async (auth: typeof ceo) =>
      ((await api.call('GET', '/api/save', { auth })).body as View).entries;
    expect((await view(magnus)).map((e) => e.load_id).sort()).toEqual(['6PH3205', '6SR7423']);
    expect((await view(frank)).map((e) => e.dispatcher_id)).toEqual(['D2']);
    expect(await view(ceo)).toHaveLength(3);
    // Frank cannot change or delete Magnus's row; Magnus and the CEO can
    const id = (a.body as { id: string }).id;
    expect(
      code(await api.call('PATCH', `/api/save/${id}`, { auth: frank, body: { driver_rate: 1 } })),
    ).toBe('PERM-002');
    expect(code(await api.call('DELETE', `/api/save/${id}`, { auth: frank }))).toBe('PERM-002');
    const p = await api.call('PATCH', `/api/save/${id}`, {
      auth: magnus,
      body: { driver_rate: 1300, note: 'Driver asked for more' },
    });
    expect(p.body).toMatchObject({ amount: -100, kind: 'Added', note: 'Driver asked for more' });
    // a CEO adds for any group (the group must be given)
    expect(code(await add(ceo, { ...row, load_id: 'C1' }))).toBe('VAL-002');
    expect((await add(ceo, { ...row, load_id: 'C1', dispatcher_id: 'D1' })).status).toBe(201);

    // the sheet: one tab per dispatcher, the header of the team's board, Sheet1 gone
    expect(await api.ctx.save.syncSheet()).toBe(2);
    await api.ctx.save.syncSheet();
    const meta = await api.fake.spreadsheets.get({ spreadsheetId: IDS.save });
    const titles = (meta.data.sheets ?? []).map((s) => s.properties?.title);
    const d1 = groupTitle(api.ctx.state.dispatcher('D1')?.label ?? '');
    const d2 = groupTitle(api.ctx.state.dispatcher('D2')?.label ?? '');
    expect(titles.sort()).toEqual([d1, d2].sort());
    const tab = api.fake.peek(IDS.save, `'${d1}'!A1:I10`);
    expect(tab[0]).toEqual([
      'Load ID',
      'Driver Name',
      'Dispatcher',
      'Date',
      'Booked Rate',
      "Driver's rate",
      'Amount',
      'Save/Add',
      'Note',
    ]);
    expect(tab.slice(1).map((r) => [r[0], r[2], r[6], r[7]])).toEqual([
      ['6PH3205', d1, -100, 'Added'],
      ['6SR7423', d1, -68, 'Added'],
      ['C1', d1, 50, 'Saved'],
    ]);
    expect(tab[1]?.[3]).toBe(46329); // 11/03/2026 as a date
    expect(api.fake.peek(IDS.save, `'${d2}'!A2:H2`)[0]?.[1]).toBe('SIMPSON SHAWN');
    // a deleted row leaves the tab
    expect((await api.call('DELETE', `/api/save/${id}`, { auth: ceo })).status).toBe(204);
    expect(await api.ctx.save.syncSheet()).toBe(1);
    expect(
      api.fake
        .peek(IDS.save, `'${d1}'!A2:A10`)
        .map((r) => r[0])
        .filter(Boolean),
    ).toEqual(['6SR7423', 'C1']);
    expect(api.ctx.save.status()).toMatchObject({ connected: true, pending: 0, error: null });
  });

  it('Save board: the old board comes in per dispatcher, from a link or a CSV, only once', async () => {
    const api = await makeApi();
    const [ceo, magnus] = await Promise.all(['ceo', 'magnus'].map((u) => api.login(u)));
    const d1 = api.ctx.state.dispatcher('D1')?.label ?? '';
    const d2 = api.ctx.state.dispatcher('D2')?.label ?? '';
    const head = [
      'Load ID',
      'Driver Name',
      'Dispatcher',
      'Date',
      'Booked Rate',
      "Driver's rate",
      'Amount',
      'Save/Add',
      'Note',
    ];
    const old = [
      head,
      ['6PH3205', 'BRICENO HARRY', d1.toLowerCase(), '12/15/2025', '$1,200.00', '$1,150.00'],
      ['6SR7423', 'BRICENO HARRY', d1, '1/22/26', '$1,022.00', '$1,090.00', '-$68.00', 'Added'],
      ['6RP1392', 'SIMPSON SHAWN', d2, '08/4/ 2026', '$1,430.00', '$1,400.00', '', '', 'late'],
      ['', 'BRICENO HARRY', '', '12/202025', '$600.00', '$900.00'], // dispatcher from the driver
      ['X1', 'SOMEONE', 'Nobody', '12/01/2026', '$100.00', '$50.00'], // no such group
      ['', '', '', '', '$0.00', ''], // empty
      [],
    ];
    // a link: the service account cannot open it yet
    const OLD = 'old-board-000000000000001';
    const imp = (auth: typeof ceo, body: object) =>
      api.call('POST', '/api/save/import', { auth, body });
    expect(code(await imp(ceo, { spreadsheet: OLD }))).toBe('VAL-002');
    expect(code(await imp(magnus, { spreadsheet: OLD }))).toBe('PERM-003');
    expect(code(await imp(ceo, { spreadsheet: IDS.save }))).toBe('VAL-002');
    api.fake.createSpreadsheet(OLD);
    await api.fake.spreadsheets.batchUpdate({
      spreadsheetId: OLD,
      requestBody: { requests: [{ addSheet: { properties: { title: 'Save Board' } } }] },
    });
    await api.fake.spreadsheets.values.batchUpdate({
      spreadsheetId: OLD,
      requestBody: { valueInputOption: 'RAW', data: [{ range: "'Save Board'!A1", values: old }] },
    });
    // a dry run only reports
    type Report = {
      rows: number;
      imported: number;
      already: number;
      skipped: { row: number }[];
      by_dispatcher: { label: string; rows: number }[];
    };
    const link = `https://docs.google.com/spreadsheets/d/${OLD}/edit#gid=0`;
    const dry = (await imp(ceo, { spreadsheet: link })).body as Report;
    expect(dry).toMatchObject({ rows: 4, imported: 0, already: 0 });
    expect(dry.skipped.map((s) => s.row)).toEqual([6]); // row 7 (only $0.00) counts as empty
    expect(dry.by_dispatcher).toEqual([
      expect.objectContaining({ label: d1, rows: 3 }),
      expect.objectContaining({ label: d2, rows: 1 }),
    ]);
    expect(api.ctx.db.prepare('SELECT COUNT(*) n FROM save_entries').get()).toEqual({ n: 0 });
    const done = (await imp(ceo, { spreadsheet: link, dry_run: false })).body as Report;
    expect(done).toMatchObject({ rows: 4, imported: 4, already: 0 });

    // each dispatcher sees own rows; amounts as in the old board
    type View = { entries: { load_id: string; day: string; amount: number; note: string }[] };
    const mine = ((await api.call('GET', '/api/save', { auth: magnus })).body as View).entries;
    expect(mine.map((e) => [e.load_id, e.day, e.amount])).toEqual([
      ['6SR7423', '2026-01-22', -68],
      ['6PH3205', '2025-12-15', 50],
      ['', '', -300],
    ]);
    expect(mine[2]?.note).toContain('12/202025');
    // the same rows again, now as a CSV file: nothing new
    const csv = old
      .map((r) => r.map((c) => (/[",]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(','))
      .join('\r\n');
    const again = (await imp(ceo, { csv, dry_run: false })).body as Report;
    expect(again).toMatchObject({ rows: 4, imported: 0, already: 4 });
    // an imported row stays editable, and new rows still refuse a repeated load
    const row = api.ctx.db.prepare("SELECT id FROM save_entries WHERE load_id = ''").get() as {
      id: string;
    };
    expect(
      (await api.call('PATCH', `/api/save/${row.id}`, { auth: magnus, body: { note: 'ok' } }))
        .status,
    ).toBe(200);
    // the tabs are written
    expect(await api.ctx.save.syncSheet()).toBe(2);
    expect(api.fake.peek(IDS.save, `'${groupTitle(d2)}'!A2:I2`)[0]?.[0]).toBe('6RP1392');
  });

  it('Save board: rows already in a dispatcher tab of the sheet come into the board first', async () => {
    const api = await makeApi();
    const [ceo, magnus] = await Promise.all(['ceo', 'magnus'].map((u) => api.login(u)));
    const d1 = groupTitle(api.ctx.state.dispatcher('D1')?.label ?? '');
    const head = [
      'Load ID',
      'Driver Name',
      'Dispatcher',
      'Date',
      'Booked Rate',
      "Driver's rate",
      'Amount',
      'Save/Add',
      'Note',
    ];
    // the old board's rows, put into Magnus's tab before the board was connected
    await api.fake.spreadsheets.batchUpdate({
      spreadsheetId: IDS.save,
      requestBody: {
        requests: [
          { addSheet: { properties: { title: 'Sheet1' } } },
          { addSheet: { properties: { title: d1 } } },
        ],
      },
    });
    const tab = [
      head,
      ['6PH3205', 'BRICENO HARRY', 'Magnus', '12/15/2025', '$1,200.00', '$1,150.00', '$50.00'],
      ['6SR7423', 'BRICENO HARRY', 'Magnus', '01/22/2026', '$1,022.00', '$1,090.00', '-$68.00'],
      ['', 'BRICENO HARRY', 'Magnus', '12/202025', '$600.00', '$900.00', '-$300.00'],
    ];
    await api.fake.spreadsheets.values.batchUpdate({
      spreadsheetId: IDS.save,
      requestBody: { valueInputOption: 'RAW', data: [{ range: `'${d1}'!A1`, values: tab }] },
    });
    // a dispatcher adds a row in the app before the first sync: the tab's rows are kept
    const add = await api.call('POST', '/api/save', {
      auth: magnus,
      body: {
        load_id: 'NEW1',
        driver: 'BRICENO HARRY',
        day: '2026-11-03',
        booked_rate: 1000,
        driver_rate: 900,
      },
    });
    expect(add.status).toBe(201);
    type View = {
      entries: { load_id: string; amount: number }[];
      sheet: { error: string | null; hint: string | null };
    };
    const view = async (auth: typeof ceo) =>
      (await api.call('GET', '/api/save', { auth })).body as View;
    // the sheet is not shared with the service account yet: admin and CEO are told what to do
    api.fake.failNext(403, 1, 'any');
    await api.ctx.save.syncSheet();
    const blocked = await view(ceo);
    expect(blocked.entries.map((e) => e.load_id)).toEqual(['NEW1']);
    expect(blocked.sheet.hint).toMatch(/Share it with .+ as Editor/);
    expect((await view(magnus)).sheet).toMatchObject({ hint: null });
    expect(blocked.sheet.error).toMatch(/permission/);
    // shared: the next run brings the tab's rows in
    await api.ctx.save.syncSheet();
    expect((await view(ceo)).sheet).toMatchObject({ error: null, hint: null });
    const mine = (await view(magnus)).entries;
    expect(mine.map((e) => e.load_id).sort()).toEqual(['', '6PH3205', '6SR7423', 'NEW1']);
    expect(api.fake.peek(IDS.save, `'${d1}'!A2:G6`).map((r) => [r[0] ?? '', r[6]])).toEqual([
      ['6PH3205', 50],
      ['6SR7423', -68],
      ['', -300],
      ['NEW1', 100],
    ]);
    // once only: the board owns the tab now
    await api.ctx.save.syncSheet();
    expect(api.ctx.db.prepare('SELECT COUNT(*) n FROM save_entries').get()).toEqual({ n: 4 });
    // the same rows from the old board's CSV (dates written another way) are not added again
    const csv = [
      head.join(','),
      '6PH3205,BRICENO HARRY,Magnus,12/15/2025,"$1,200.00","$1,150.00"',
      '6SR7423,BRICENO HARRY,Magnus,1/22/26,"$1,022.00","$1,090.00"',
      ',BRICENO HARRY,Magnus,12/202025,$600.00,$900.00',
    ].join('\n');
    const again = await api.call('POST', '/api/save/import', {
      auth: ceo,
      body: { csv, dry_run: false },
    });
    expect(again.body).toMatchObject({ rows: 3, imported: 0, already: 3 });
  });

  it('team drivers: a second driver on a unit, back to solo; notes survive an older Drivers tab', async () => {
    const api = await makeApi();
    const ceo = await api.login('ceo');
    type D = { driver_id: string; name: string; truck_id: string | null; notes: string };
    const drivers = async () =>
      ((await api.call('GET', '/api/ref/drivers', { auth: ceo })).body as { items: D[] }).items;
    const onUnit = async (t: string) => (await drivers()).filter((d) => d.truck_id === t);
    // An older sheet: the Drivers tab has no "notes" column yet.
    api.fake.humanEdit(IDS.board, 'Drivers', 'F1', null);
    expect(api.fake.peek(IDS.board, "'Drivers'!1:1")[0]).not.toContain('notes');

    const solo = (await onUnit('T001'))[0] as D;
    // a new second driver on T001 makes a team
    const made = await api.call('POST', '/api/ref/drivers', {
      auth: ceo,
      body: {
        name: 'Second Driver',
        phone: '6305550199',
        notes: 'Team since Monday',
        truck_id: 'T001',
      },
    });
    expect(made.status).toBe(201);
    const mate = (made.body as { item: D }).item;
    expect((await onUnit('T001')).map((d) => d.driver_id).sort()).toEqual(
      [solo.driver_id, mate.driver_id].sort(),
    );
    // the header got its "notes" column, and the note is in the sheet under it
    const sheet = api.fake.peek(IDS.board, "'Drivers'!A:F");
    expect(sheet[0]).toContain('notes');
    expect(sheet.find((r) => r[0] === mate.driver_id)?.[5]).toBe('Team since Monday');
    // the board shows both names on the unit
    const board = (await api.call('GET', '/api/board', { auth: ceo })).body as {
      trucks: { truck_id: string; driver: string }[];
    };
    expect(board.trucks.find((t) => t.truck_id === 'T001')?.driver).toContain('Second Driver');

    // back to solo: the mate leaves the unit and waits without a truck
    expect(
      (
        await api.call('PATCH', `/api/ref/drivers/${mate.driver_id}`, {
          auth: ceo,
          body: { truck_id: null },
        })
      ).status,
    ).toBe(200);
    expect((await onUnit('T001')).map((d) => d.driver_id)).toEqual([solo.driver_id]);
    expect((await drivers()).find((d) => d.driver_id === mate.driver_id)).toMatchObject({
      truck_id: null,
      notes: 'Team since Monday',
    });
    // a dispatcher may keep the notes of an own driver up to date
    const magnus = await api.login('magnus');
    const note = await api.call('PATCH', `/api/ref/drivers/${solo.driver_id}`, {
      auth: magnus,
      body: { notes: 'Solo again' },
    });
    expect((note.body as { item: D }).item.notes).toBe('Solo again');
  });

  it('a new dispatcher gets a new group: added last, no duplicate names, usable at once', async () => {
    const api = await makeApi();
    const ceo = await api.login('ceo');
    const before = (await api.call('GET', '/api/ref/dispatchers', { auth: ceo })).body as {
      items: { sort_order: number }[];
    };
    const last = Math.max(...before.items.map((d) => d.sort_order));
    const made = await api.call('POST', '/api/ref/dispatchers', {
      auth: ceo,
      body: { name: ' alex ' },
    });
    expect(made.status).toBe(201);
    const group = (made.body as { item: { dispatcher_id: string } }).item;
    expect(group).toMatchObject({ name: 'ALEX', label: 'ALEX', sort_order: last + 1 });
    // the same name twice (any case) is refused, also as a rename of another group
    const again = await api.call('POST', '/api/ref/dispatchers', {
      auth: ceo,
      body: { name: 'Alex' },
    });
    expect([again.status, code(again)]).toEqual([422, 'VAL-002']);
    const rename = await api.call('PATCH', '/api/ref/dispatchers/D1', {
      auth: ceo,
      body: { label: 'alex' },
    });
    expect(code(rename)).toBe('VAL-002');
    // the dispatcher account can use the new group right away
    const user = await api.call('POST', '/api/admin/users', {
      auth: ceo,
      body: {
        username: 'alex',
        display_name: 'Alex',
        role: 'dispatch',
        dispatcher_id: group.dispatcher_id,
      },
    });
    expect(user.status).toBe(201);
  });

  it('Top dispatchers: gross per active truck, not the bigger total', async () => {
    const api = await makeApi(); // Fri 2026-11-06: Mon-Fri = 5 days so far
    const ceo = await api.login('ceo');
    const put = (day: string, truck: string, amount: number) =>
      api.call('PUT', `/api/gross/${day}/${truck}`, {
        auth: ceo,
        body: { request_id: uuid(), amount },
      });
    // D1 (T001): one truck ran all 5 days, $1,000 a day -> $5,000 total
    for (const day of ['2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05', '2026-11-06'])
      expect((await put(day, 'T001', 1000)).status).toBe(200);
    // D2 (T005): ran 2 days, $1,500 a day -> $3,000 total, but more per running truck
    for (const day of ['2026-11-02', '2026-11-03'])
      expect((await put(day, 'T005', 1500)).status).toBe(200);
    const d = (await api.call('GET', '/api/dashboard', { auth: ceo })).body as {
      by_dispatcher: {
        dispatcher_id: string;
        week: number;
        week_active_trucks: number;
        week_per_active_truck: number | null;
      }[];
    };
    const row = (id: string) => d.by_dispatcher.find((x) => x.dispatcher_id === id);
    expect(row('D1')).toMatchObject({
      week: 5000,
      week_active_trucks: 1,
      week_per_active_truck: 5000,
    });
    // 2 active truck-days over 5 days = 0.4 trucks on an average day; 3000 / 0.4 = 7500
    expect(row('D2')).toMatchObject({
      week: 3000,
      week_active_trucks: 0.4,
      week_per_active_truck: 7500,
    });
  });

  it('dashboard: fleet now, plan bands, top and bottom drivers; only admin/ceo', async () => {
    const api = await makeApi(); // Fri 2026-11-06
    const ceo = await api.login('ceo');
    // last week (Oct 26 - Nov 1): T001 above plan, T002 met, T005 below
    for (const [t, a] of [
      ['T001', 9000],
      ['T002', 8100],
      ['T005', 2000],
    ] as const) {
      await api.call('PUT', `/api/gross/2026-10-27/${t}`, {
        auth: ceo,
        body: { request_id: uuid(), amount: a, deadhead_miles: 10, loaded_miles: 990 },
      });
    }
    await api.call('PUT', '/api/gross/2026-11-03/T001', {
      auth: ceo,
      body: { request_id: uuid(), amount: 5000 },
    });
    const d = await api.call('GET', '/api/dashboard', { auth: ceo });
    expect(d.status).toBe(200);
    const b = d.body as unknown as DashboardResponse;
    expect(b.fleet.trucks).toBe(8);
    expect(b.fleet.upcoming).toBe(2);
    expect(b.last_week).toMatchObject({
      from: '2026-10-26',
      to: '2026-11-01',
      plan: 8000,
      above: 1,
      met: 1,
    });
    expect(b.last_week.below).toBe(6); // T005 + the trucks with no gross
    expect(b.last_week.top[0]).toMatchObject({ truck_id: 'T001', amount: 9000, result: 'above' });
    expect(b.last_week.bottom[0]?.amount).toBe(0);
    // this week to date: Mon-Fri = 5 days -> plan 5714.29
    expect(b.week.plan).toBe(5714.29);
    expect(b.week.top[0]).toMatchObject({ truck_id: 'T001', amount: 5000, result: 'below' });
    expect(b.month.label).toBe('November 2026');
    expect(b.month.total_amount).toBe(5000);
    expect(b.by_dispatcher.find((x) => x.dispatcher_id === 'D1')?.week).toBe(5000);
    for (const u of ['magnus', 'dave', 'avaz']) {
      expect(code(await api.call('GET', '/api/dashboard', { auth: await api.login(u) }))).toBe(
        'PERM-003',
      );
    }
  });

  it('gross history filters by dates, dispatcher, truck and text', async () => {
    const api = await makeApi();
    const ceo = await api.login('ceo');
    await api.call('PUT', '/api/gross/2026-10-20/T001', {
      auth: ceo,
      body: {
        request_id: uuid(),
        amount: 1000,
        deadhead_miles: 10,
        loaded_miles: 390,
        load_ref: 'ABC-1',
        trailer_id: 'TR-1',
      },
    });
    await api.call('PUT', '/api/gross/2026-10-21/T005', {
      auth: ceo,
      body: { request_id: uuid(), amount: 2000, deadhead_miles: 10, loaded_miles: 790 },
    });
    await api.call('PUT', '/api/gross/2026-11-02/T001', {
      auth: ceo,
      body: { request_id: uuid(), amount: 500 },
    });
    const get = async (qs: string) =>
      (await api.call('GET', `/api/gross/history?${qs}`, { auth: ceo }))
        .body as unknown as GrossHistoryResponse;
    const all = await get('from=2026-10-01&to=2026-11-30&group_by=week');
    expect(all.totals).toMatchObject({ amount: 3500, miles: 1200, trucks: 2 });
    expect(all.groups.map((g) => g.key)).toEqual(['2026-11-02', '2026-10-19']);
    expect((await get('from=2026-10-01&to=2026-10-31&group_by=month')).groups[0]).toMatchObject({
      label: 'October 2026',
      amount: 3000,
    });
    expect((await get('from=2026-10-01&to=2026-11-30&dispatcher_id=D2')).totals.amount).toBe(2000);
    expect((await get('from=2026-10-01&to=2026-11-30&truck_id=T001')).totals.amount).toBe(1500);
    expect((await get('from=2026-10-01&to=2026-11-30&q=abc')).entries).toHaveLength(1);
    const byTruck = await get('from=2026-10-01&to=2026-11-30&group_by=truck');
    expect(byTruck.groups[0]).toMatchObject({ key: 'T005', amount: 2000 });
    expect(
      code(
        await api.call('GET', '/api/gross/history?from=2026-11-30&to=2026-10-01', { auth: ceo }),
      ),
    ).toBe('VAL-002');
    expect(
      code(
        await api.call('GET', '/api/gross/history?from=2026-10-01&to=2026-10-31', {
          auth: await api.login('magnus'),
        }),
      ),
    ).toBe('PERM-003');
  });

  it('metrics: requests, latency, error codes, Sheets calls; admin only', async () => {
    const api = await makeApi();
    const admin = await api.login('admin');
    await api.call('GET', '/api/board', { auth: admin });
    await api.call('GET', '/api/admin/users', { auth: await api.login('magnus') }); // PERM-003
    const m = await api.call('GET', '/api/admin/metrics', { auth: admin });
    expect(m.status).toBe(200);
    const b = m.body as unknown as MetricsResponse;
    expect(b.http.requests).toBeGreaterThanOrEqual(4);
    expect(b.http.errors_4xx).toBeGreaterThanOrEqual(1);
    expect(b.http.by_code.find((c) => c.code === 'PERM-003')?.count).toBe(1);
    expect(b.http.by_route.some((r) => r.route === 'GET /api/board')).toBe(true);
    expect(b.sheets.calls).toBeGreaterThan(0);
    expect(b.sessions.active).toBeGreaterThanOrEqual(2);
    expect(b.process.rss_mb).toBeGreaterThan(0);
    expect(JSON.stringify(b)).not.toMatch(/argon2|jm_session=/);
    expect(
      code(await api.call('GET', '/api/admin/metrics', { auth: await api.login('ceo') })),
    ).toBe('PERM-003');
  });
});

describe('weekly gross archive', () => {
  /** A weekly tab as the team makes it: a group of five slots, another group, the totals. */
  async function teamTab(api: Api, title: string): Promise<number> {
    await api.fake.spreadsheets.batchUpdate({
      spreadsheetId: IDS.archive,
      requestBody: { requests: [{ addSheet: { properties: { title } } }] },
    });
    const slot = (name: string, unit: string, amount: string) => [
      ['', name, unit, amount, '', '', '', '', '', '', 'FALSE', amount || '$0.00', '-$8,000.00'],
      ['', '', '', '500.00', 'home'],
      ['', '', '', 'L-1'],
    ];
    const grid = [
      ['', 'See Gross Archive'],
      ['', 'Driver Name', 'Truck #', '26 October'],
      ['', 'Joshua Meuzelaar LLC'],
      ['', 'Magnus'],
      ...slot('OLD DRIVER', '1212', '$1,000.00'),
      ...slot('', '', ''),
      ...slot('', '', ''),
      ...slot('', '', ''),
      ...slot('', '', ''),
      ['', 'C@lc', '1', '1.00'],
      ['', 'Bob & George'],
      ...slot('', '', ''),
      ['', 'C@lc', '0', '0.00'],
      ['', 'Total drivers', 'Daily gross ', '$1,000.00'],
    ];
    await api.fake.spreadsheets.values.batchUpdate({
      spreadsheetId: IDS.archive,
      requestBody: { valueInputOption: 'RAW', data: [{ range: `'${title}'!A1`, values: grid }] },
    });
    const sheetId = api.fake.peekSheet(IDS.archive, title)?.sheetId ?? -1;
    // The team's colors: group titles, Plan Reach below zero.
    await api.fake.spreadsheets.batchUpdate({
      spreadsheetId: IDS.archive,
      requestBody: {
        requests: [
          {
            addConditionalFormatRule: {
              rule: {
                ranges: [
                  {
                    sheetId,
                    startRowIndex: 2,
                    endRowIndex: 26,
                    startColumnIndex: 0,
                    endColumnIndex: 16,
                  },
                ],
                booleanRule: {
                  condition: {
                    type: 'CUSTOM_FORMULA',
                    values: [{ userEnteredValue: '=($B3<>"")*($C3="")' }],
                  },
                },
              },
            },
          },
          {
            addConditionalFormatRule: {
              rule: {
                ranges: [
                  {
                    sheetId,
                    startRowIndex: 0,
                    endRowIndex: 26,
                    startColumnIndex: 12,
                    endColumnIndex: 13,
                  },
                ],
                booleanRule: {
                  condition: { type: 'NUMBER_LESS', values: [{ userEnteredValue: '0' }] },
                },
              },
            },
          },
        ],
      },
    });
    return sheetId;
  }

  it('on Monday 00:00 CT writes last week to a new tab in the team template; never another tab', async () => {
    const api = await makeApi(); // Fri 2026-11-06 09:00 CT
    const { daily, service } = api.ctx;
    const entries = (a: string, b: string) => service.grossRange(a, b);
    const tplId = await teamTab(api, '26-Oct - 01-Nov'); // the newest week the archive has
    await api.fake.spreadsheets.batchUpdate({
      spreadsheetId: IDS.archive,
      requestBody: { requests: [{ addSheet: { properties: { title: 'Sheet2' } } }] },
    });
    const before = api.fake.peek(IDS.archive, "'26-Oct - 01-Nov'!A1:P30");
    const frank = await api.login('frank');
    await api.call('PUT', '/api/gross/2026-11-04/T005', {
      auth: frank,
      body: {
        request_id: uuid(),
        amount: 4321,
        deadhead_miles: 10,
        loaded_miles: 1490,
        load_ref: 'LD-77',
        trailer_id: '0007',
        pickup_date: '2026-11-04',
        delivery_date: '2026-11-05',
      },
    });
    await api.call('PUT', '/api/gross/2026-11-05/T005', {
      auth: frank,
      body: { request_id: uuid(), day_status: 'HOME' },
    });
    expect(await daily.archiveGrossWeeks(entries)).toBeNull(); // the week is not over
    // The board continues after the archive's newest week (26-Oct): 02-Nov is the first.
    expect(getMeta(api.ctx.db, 'archive_from')).toBe('2026-11-02');

    // Sunday 23:59 CT (CST, UTC-6): still the same week.
    api.clock.now = Date.parse('2026-11-09T05:59:30Z');
    expect(await daily.archiveGrossWeeks(entries)).toBeNull();
    expect(api.fake.tabTitles(IDS.archive)).not.toContain('02-Nov - 08-Nov');

    // Monday 00:00 CT
    api.clock.now = Date.parse('2026-11-09T06:00:30Z');
    expect(await daily.archiveGrossWeeks(entries)).toBe('2026-11-02');
    const tab = '02-Nov - 08-Nov';
    expect(api.fake.tabTitles(IDS.archive)).toEqual(['26-Oct - 01-Nov', 'Sheet2', tab]);
    const g = api.fake.peek(IDS.archive, `'${tab}'!A1:P70`);
    // The seven dates as date serials (shown "2 November" by the copied format).
    expect(g[1]?.slice(3, 10)).toEqual([46328, 46329, 46330, 46331, 46332, 46333, 46334]);
    expect(g[3]?.[1]).toBe('Magnus'); // D1 MAGNUS, named as the team names it
    expect(g[4]?.slice(1, 3)).toEqual(['Driver 1', '01']);
    // Magnus has four trucks and one empty slot; then C@lc; then Frank.
    expect(g[19]?.[1]).toBe('C@lc');
    expect(g[19]?.[2]).toBe('=COUNTA(C5:C19)');
    expect(g[20]?.[1]).toBe('Frank');
    const t5 = g[21] as unknown[];
    expect(t5.slice(1, 3)).toEqual(['Driver 5', '01']);
    expect(t5[5]).toBe(4321); // Wednesday
    expect(t5.slice(10, 14)).toEqual([false, '=SUM(D22:K22)', '=L22-8000', '=SUM(D22:J22)']);
    expect(g[22]?.[5]).toBe(1500); // miles
    expect(g[22]?.[6]).toBe('home'); // Thursday: the day status in the team's word
    expect(g[23]?.[5]).toBe('LD-77');
    expect(g[23]?.[13]).toBe('=IF(OR(N22=0, N23=0),"-",N22/N23)');
    // The group's summary beside its first rows.
    expect(g[21]?.[14]).toBe('Total');
    expect(g[22]?.slice(14, 16)).toEqual(['Gross', '=SUM(L22:L36)']);
    expect(g[23]?.slice(14, 16)).toEqual(['Total trks', '=C37']);
    expect(g[36]?.[1]).toBe('C@lc');
    expect(g[37]?.[1]).toBe('Theo');
    // The totals at the bottom.
    expect(g[54]?.slice(1, 3)).toEqual(['Total drivers', 'Daily gross ']);
    expect(String(g[54]?.[3])).toMatch(/^=SUM\(D5,D8,.*D22,.*\)$/);
    expect(g[54]?.slice(10, 12)).toEqual(['Weekly gross', '=SUM(D55:J55)']);
    expect(g[55]?.[1]).toBe('=COUNTA(B5:B19,B22:B36,B39:B53)');
    expect(g.length).toBe(59);
    // Formats are the team tab's own: the new tab is its copy, rebuilt with its row formats.
    const sheet = api.fake.peekSheet(IDS.archive, tab);
    expect(sheet?.pastes.every((p) => p.from === tplId && p.type === 'PASTE_FORMAT')).toBe(true);
    expect(sheet?.pastes.length).toBe(3 * 4 + 1);
    expect(sheet?.merges).toContainEqual({ r0: 21, r1: 24, c0: 1, c1: 3 }); // name and truck #
    const rules = sheet?.conditionalFormats as {
      ranges: { sheetId: number; endRowIndex: number }[];
    }[];
    expect(rules.map((r) => r.ranges[0])).toMatchObject([
      { sheetId: sheet?.sheetId, endRowIndex: 59 },
      { sheetId: sheet?.sheetId, endRowIndex: 59 },
    ]);
    // The team's tab is unchanged.
    expect(api.fake.peek(IDS.archive, "'26-Oct - 01-Nov'!A1:P30")).toEqual(before);
    expect(await daily.archiveGrossWeeks(entries)).toBeNull(); // done, not written again

    // An admin corrects last week: the same tab is written again (no new tab).
    const admin = await api.login('admin');
    await api.call('PUT', '/api/gross/2026-11-05/T005', {
      auth: admin,
      body: { request_id: uuid(), amount: 1111 },
    });
    expect(await daily.archiveGrossWeeks(entries)).toBe('2026-11-02');
    expect(api.fake.tabTitles(IDS.archive)).toHaveLength(3);
    expect(api.fake.peek(IDS.archive, `'${tab}'!G22:G22`)[0]?.[0]).toBe(1111);

    // The board's own tab is not read back: that week stays the board's record.
    expect(await daily.readArchiveIfDue(true)).toBe(1);
    const weeks = api.ctx.db.prepare('SELECT week FROM archive_weeks').all();
    expect(weeks).toEqual([{ week: '2026-10-26' }]);

    // Next Monday the team already made that week by hand: the board leaves it alone.
    await api.fake.spreadsheets.batchUpdate({
      spreadsheetId: IDS.archive,
      requestBody: { requests: [{ addSheet: { properties: { title: '09-Nov - 15-Nov' } } }] },
    });
    api.clock.now = Date.parse('2026-11-16T06:01:00Z');
    expect(await daily.archiveGrossWeeks(entries)).toBeNull();
    expect(api.fake.tabTitles(IDS.archive)).toHaveLength(4);
    expect(api.fake.peek(IDS.archive, "'09-Nov - 15-Nov'!A1:P5")).toEqual([]);
    expect(await daily.archiveGrossWeeks(entries)).toBeNull();
    expect(api.ctx.daily.archiveStatus()).toMatchObject({ enabled: true, last_week: '2026-11-02' });
  });

  it('starts with the current week when the archive has no weekly tab', async () => {
    const api = await makeApi(); // Fri 2026-11-06
    const entries = (a: string, b: string) => api.ctx.service.grossRange(a, b);
    await api.call('PUT', '/api/gross/2026-11-04/T005', {
      auth: await api.login('frank'),
      body: { request_id: uuid(), amount: 900 },
    });
    expect(await api.ctx.daily.archiveGrossWeeks(entries)).toBeNull();
    expect(getMeta(api.ctx.db, 'archive_from')).toBe('2026-11-02');
    api.clock.now = Date.parse('2026-11-09T06:00:30Z');
    // Google fails once: tried again after 10 minutes, not at every 30 s tick.
    api.fake.failNext(500, 1, 'write');
    expect(await api.ctx.daily.archiveGrossWeeks(entries)).toBeNull();
    const calls = api.fake.calls.length;
    api.clock.now += 30_000;
    expect(await api.ctx.daily.archiveGrossWeeks(entries)).toBeNull();
    expect(api.fake.calls.length).toBe(calls);
    api.clock.now += 10 * 60_000;
    expect(await api.ctx.daily.archiveGrossWeeks(entries)).toBe('2026-11-02');
    // No team tab to copy: a plain tab with the team's header and rows.
    const g = api.fake.peek(IDS.archive, "'02-Nov - 08-Nov'!A1:P30");
    expect(g[0]?.[1]).toBe('See Gross Archive');
    expect(g[1]?.slice(1, 3)).toEqual(['Driver Name', 'Truck #']);
    expect(g[21]?.[5]).toBe(900);
  });

  it('Gross history comes back from the Gross_Daily tab when SQLite is lost', async () => {
    const api = await makeApi();
    const ceo = await api.login('ceo');
    await api.call('PUT', '/api/gross/2026-10-27/T005', {
      auth: ceo,
      body: {
        request_id: uuid(),
        amount: 777,
        load_ref: 'LD-5',
        trailer_id: '0007',
        deadhead_miles: 20,
        loaded_miles: 280,
        pickup_date: '2026-10-27',
        delivery_date: '2026-11-04',
      },
    });
    await api.ctx.engine.flushOnce();
    api.ctx.db.prepare('DELETE FROM gross_daily').run(); // as if the database file was lost
    expect(await api.ctx.engine.restoreGrossIfEmpty()).toBe(1);
    expect(api.ctx.service.getGross('2026-10-27', 'T005')).toMatchObject({
      amount: 777,
      miles: 300,
      trailer_id: '0007',
      deadhead_miles: 20,
      loaded_miles: 280,
      pickup_date: '2026-10-27',
      delivery_date: '2026-11-04',
      dispatcher_id: 'D2',
    });
    expect(await api.ctx.engine.restoreGrossIfEmpty()).toBe(0); // once per start
  });

  it('writes no weekly tab while GROSS_ARCHIVE_WRITE is off', async () => {
    const api = await makeApi(); // Fri 2026-11-06
    api.ctx.engine.ids.archiveWrite = false;
    const entries = (a: string, b: string) => api.ctx.service.grossRange(a, b);
    await api.call('PUT', '/api/gross/2026-11-04/T005', {
      auth: await api.login('frank'),
      body: { request_id: uuid(), amount: 4321 },
    });
    api.clock.now = Date.parse('2026-11-09T06:00:30Z'); // the week is over
    expect(await api.ctx.daily.archiveGrossWeeks(entries)).toBeNull();
    expect(
      api.fake.calls.filter((c) => c.type === 'write' && c.spreadsheetId === IDS.archive),
    ).toHaveLength(0);
    expect(api.ctx.daily.archiveStatus()).toMatchObject({ enabled: false, reading: true });
  });
});

describe('gross archive (read)', () => {
  it('reads the weekly tabs into history: the archive is the record of its weeks, never written', async () => {
    const api = await makeApi(); // Fri 2026-11-06
    const title = '26-Oct - 01-Nov';
    await api.fake.spreadsheets.batchUpdate({
      spreadsheetId: IDS.archive,
      requestBody: {
        requests: [
          { addSheet: { properties: { title } } },
          { addSheet: { properties: { title: 'Sheet2' } } },
        ],
      },
    });
    // The team's template: a group, a driver in three rows, an empty slot, a summary, totals.
    const grid = [
      ['', 'See Gross Archive'],
      ['', 'Driver Name', 'Truck #', '26 October', '27 October', '28 October', '29 October'],
      ['', 'Joshua Meuzelaar LLC'],
      ['', 'Magnus'],
      [
        '',
        ' DRIVER  FOUR ',
        '1212',
        '$1,500.00',
        '',
        '$2,000.00',
        '',
        '',
        '',
        '',
        'FALSE',
        '$3,500.00',
        '-$4,500.00',
      ],
      ['', '', '', '600.00', 'home', '820', 'new driver'],
      ['', '', '', 'L-1', '', 'L-2'],
      ['', '', '', '', '', '', '', '', '', '', 'FALSE', '$0.00', '-$8,000.00'],
      ['', '', ''],
      ['', '', ''],
      ['', 'C@lc', '1', '1.00'],
      ['', 'Bob & George', '0'],
      [
        '',
        'OLD DRIVER',
        '#555',
        '',
        '$900.00',
        '',
        '',
        '',
        '',
        '',
        'FALSE',
        '$900.00',
        '-$7,100.00',
      ],
      ['', '', '', 'no loads', '300 mil'],
      ['', '', '', '', 'LD9'],
      ['', 'Total drivers', 'Daily gross ', '$1,500.00'],
    ];
    await api.fake.spreadsheets.values.batchUpdate({
      spreadsheetId: IDS.archive,
      requestBody: { valueInputOption: 'RAW', data: [{ range: `'${title}'!A1`, values: grid }] },
    });
    // The board has its own entry in that week: for that week the archive is the record.
    const admin = await api.login('admin');
    await api.call('PUT', '/api/gross/2026-10-28/T004', {
      auth: admin,
      body: { request_id: uuid(), amount: 777 },
    });
    const archiveWrites = () =>
      api.fake.calls.filter((c) => c.type === 'write' && c.spreadsheetId === IDS.archive).length;
    const before = archiveWrites();
    expect(await api.ctx.daily.readArchiveIfDue(true)).toBe(1);
    expect(await api.ctx.daily.readArchiveIfDue()).toBeNull(); // read again after 15 minutes
    expect(archiveWrites()).toBe(before);

    const h = (
      await api.call('GET', '/api/gross/history?from=2026-10-26&to=2026-11-01&group_by=driver', {
        auth: admin,
      })
    ).body as unknown as GrossHistoryResponse;
    expect(h.archive).toMatchObject({ weeks: 1, first: '2026-10-26', last: '2026-10-26' });
    expect(h.groups.map((g) => [g.label, g.amount])).toEqual([
      ['DRIVER FOUR', 3500],
      ['OLD DRIVER', 900],
    ]);
    expect(h.totals.amount).toBe(4400); // the board's 777 in that week is not counted
    const day = (driver: string, d: string) =>
      h.entries.find((x) => x.driver === driver && x.work_day === d);
    // Unit 1212 is one board truck (T004); "Magnus" is MAGNUS (D1).
    expect(day('DRIVER FOUR', '2026-10-26')).toMatchObject({
      amount: 1500,
      miles: 600,
      load_ref: 'L-1',
      truck_id: 'T004',
      dispatcher_id: 'D1',
      source: 'archive',
    });
    expect(day('DRIVER FOUR', '2026-10-27')).toMatchObject({ amount: null, day_status: 'HOME' });
    expect(day('DRIVER FOUR', '2026-10-29')).toMatchObject({ note: 'new driver' });
    // No board truck has unit 555; "Bob & George" is BOB/GEORGE (D4).
    expect(day('OLD DRIVER', '2026-10-26')).toMatchObject({
      day_status: 'NO_LOAD',
      unit: '555',
      truck_id: 'archive:555',
      dispatcher_id: 'D4',
    });
    expect(day('OLD DRIVER', '2026-10-27')).toMatchObject({
      amount: 900,
      miles: 300,
      load_ref: 'LD9',
    });

    // Filters work on archive days too: dispatcher, and the text search.
    const bob = (
      await api.call(
        'GET',
        '/api/gross/history?from=2026-10-26&to=2026-11-01&group_by=week&dispatcher_id=D4',
        { auth: admin },
      )
    ).body as unknown as GrossHistoryResponse;
    expect(bob.totals.amount).toBe(900);
    const found = (
      await api.call('GET', '/api/gross/history?from=2026-10-26&to=2026-11-01&q=LD9', {
        auth: admin,
      })
    ).body as unknown as GrossHistoryResponse;
    expect(found.entries.map((x) => x.driver)).toEqual(['OLD DRIVER']);
    // The week after the archive's last week is the board's own.
    const next = (
      await api.call('GET', '/api/gross/history?from=2026-11-02&to=2026-11-08', { auth: admin })
    ).body as unknown as GrossHistoryResponse;
    expect(next.entries.every((x) => x.source === undefined)).toBe(true);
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
    const row = api.fake.peek(IDS.users, "'Users'!A1:L20").find((r) => r[1] === 'theo');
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
    expect(api.fake.peek(IDS.board, "'Today'!O1:O60").some((x) => x[0] === 'T011')).toBe(true);
    const arch = await api.call('PATCH', '/api/ref/trucks/T011', { auth, body: { active: false } });
    expect(arch.status).toBe(200);
    expect(api.ctx.state.rows.has('T011')).toBe(false);
  });

  it('EQ changes after the truck was added; an archived truck is deleted with its drivers', async () => {
    const api = await makeApi();
    const [ceo, magnus] = await Promise.all(['ceo', 'magnus'].map((u) => api.login(u)));
    type T = { truck_id: string; eq: string };
    type D = { driver_id: string; name: string; truck_id: string | null };
    const list = async <X>(kind: string) =>
      ((await api.call('GET', `/api/ref/${kind}`, { auth: ceo })).body as { items: X[] }).items;
    const truck = (auth: typeof ceo, id: string, body: object) =>
      api.call('PATCH', `/api/ref/trucks/${id}`, { auth, body });
    const drop = (auth: typeof ceo, id: string) =>
      api.call('DELETE', `/api/ref/trucks/${id}`, { auth });

    // EQ: the CEO changes it, the Trucks tab and the board follow; a dispatcher may not
    const eq = await truck(ceo, 'T002', { eq: ' F ' }); // was R
    expect(eq.status).toBe(200);
    expect((eq.body as { item: T }).item.eq).toBe('F');
    expect(api.fake.peek(IDS.board, "'Trucks'!A1:F20").find((r) => r[0] === 'T002')?.[2]).toBe('F');
    expect(api.ctx.state.rows.get('T002')?.eq).toBe('F');
    expect(code(await truck(magnus, 'T002', { eq: 'V' }))).toBe('PERM-003');

    // T003 is a team (Driver 3 & Team Mate). An active truck is archived first.
    expect(code(await drop(ceo, 'T003'))).toBe('VAL-002');
    expect((await truck(ceo, 'T003', { active: false })).status).toBe(200);
    expect(code(await drop(magnus, 'T003'))).toBe('PERM-003');
    expect((await list<D>('drivers')).filter((d) => d.truck_id === 'T003')).toHaveLength(2);
    expect((await drop(ceo, 'T003')).status).toBe(204);

    // gone from the Drivers page with both drivers, also after the next read of the sheet
    const gone = async () => {
      expect((await list<T>('trucks')).some((t) => t.truck_id === 'T003')).toBe(false);
      expect((await list<D>('drivers')).some((d) => d.truck_id === 'T003')).toBe(false);
    };
    await gone();
    await api.ctx.engine.readOnce();
    await gone();
    // the Trucks row stays, marked DELETED: Gross history keeps unit 7748, the id is not reused
    const trucks = api.fake.peek(IDS.board, "'Trucks'!A1:F20");
    expect(trucks.find((r) => r[0] === 'T003')?.[5]).toBe('DELETED');
    expect(api.ctx.state.ref.trucks.find((t) => t.truck_id === 'T003')).toMatchObject({
      active: false,
      deleted: true,
    });
    const drivers = api.fake.peek(IDS.board, "'Drivers'!A1:F20");
    expect(drivers.some((r) => r[0] === 'DR003' || r[0] === 'DR099')).toBe(false);

    // it cannot be restored, deleted again or given a driver
    expect(code(await truck(ceo, 'T003', { active: true }))).toBe('VAL-004');
    expect(code(await drop(ceo, 'T003'))).toBe('VAL-004');
    const add = (body: object) => api.call('POST', '/api/ref/drivers', { auth: ceo, body });
    expect(code(await add({ name: 'New', truck_id: 'T003' }))).toBe('VAL-004');
    const next = await api.call('POST', '/api/ref/trucks', {
      auth: ceo,
      body: { unit: '77', eq: 'V', dispatcher_id: 'D1' },
    });
    expect((next.body as { item: T }).item.truck_id).toBe('T011');
  });

  it('admin sync/events views', async () => {
    const api = await makeApi();
    const ceo = await api.login('ceo');
    const auth = await api.login('admin');
    await patch(api, auth, 'T001', { status: 'READY' });
    const s = await api.call('GET', '/api/admin/sync', { auth });
    expect(s.body).toMatchObject({ mode: 'NORMAL', ready: true });
    const e = await api.call('GET', '/api/admin/events', { auth });
    expect((e.body.items as { field_name: string }[])[0]?.field_name).toBe('status');
    for (const path of ['sync', 'events', 'logs']) {
      expect((await api.call('GET', `/api/admin/${path}`, { auth: ceo })).status).toBe(403);
    }
  });
});

describe('alerts', () => {
  it('only Admin can list and acknowledge technical alerts', async () => {
    const api = await makeApi();
    api.ctx.alerts.raise('SYNC-004', 'event xyz: bad value');
    const adm = await api.login('admin');
    const b = await api.call('GET', '/api/alerts', { auth: adm });
    const item = (b.body.items as { id: number; detail: string }[])[0];
    expect(item?.detail).toContain('xyz');
    for (const username of ['magnus', 'dave', 'avaz', 'ceo']) {
      const auth = await api.login(username);
      expect((await api.call('GET', '/api/alerts', { auth })).status).toBe(403);
      expect((await api.call('POST', `/api/alerts/${item?.id}/ack`, { auth })).status).toBe(403);
    }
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

  it('replays events and heartbeats, filters diagnostic alerts by role, and resyncs older clients', async () => {
    const api = await makeApi();
    const auth = await api.login('dave');
    const admin = await api.login('admin');
    const port = await listen(api);
    const start = api.ctx.bus.lastId;
    api.ctx.bus.publish('alert', { a: 1 });
    api.ctx.bus.publish('alert', { a: 2 });
    api.ctx.bus.publish('sync.status', { state: 'delayed' });
    const [adminStream, userStream] = await Promise.all([
      open(port, admin.cookie, start + 1),
      open(port, auth.cookie, start),
    ]);
    adminStream.close();
    userStream.close();
    const adminText = adminStream.chunks.join('');
    const userText = userStream.chunks.join('');
    expect(adminText).toContain(`id: ${start + 2}\nevent: alert`);
    expect(adminText).not.toContain(`id: ${start + 1}\n`);
    expect(userText).not.toContain('event: alert');
    expect(userText).toContain('event: sync.status');
    expect(userText).toContain(': ping');
    for (let i = 0; i < 1100; i++) api.ctx.bus.publish('sync.status', { i });
    const s2 = await open(port, auth.cookie, start);
    expect(s2.chunks.join('')).toContain('event: resync');
    s2.close();
    await api.app.close();
  });

  it('resyncs staff without replaying the details of a truck that moved to Upcoming', async () => {
    const api = await makeApi();
    const admin = await api.login('admin');
    const afterhours = await api.login('avaz');
    const start = api.ctx.bus.lastId;
    expect((await patch(api, admin, 'T001', { notes: 'private Upcoming details' })).status).toBe(
      200,
    );
    expect((await patch(api, admin, 'T001', { status: 'UPCOMING' })).status).toBe(200);
    const port = await listen(api);
    const [manager, staff] = await Promise.all([
      open(port, admin.cookie, start),
      open(port, afterhours.cookie, start),
    ]);
    manager.close();
    staff.close();
    await api.app.close();
    expect(manager.chunks.join('')).toContain('private Upcoming details');
    const staffEvents = staff.chunks.join('');
    expect(staffEvents).toContain('event: resync');
    expect(staffEvents).not.toContain('truck.updated');
    expect(staffEvents).not.toContain('private Upcoming details');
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
    await patch(api, auth, 'T001', {
      status: 'ENROUTE',
      load: 'LD-Y',
      trailer_id: '0020',
      deadhead_miles: 45,
      loaded_miles: 200,
      pickup_date: '2026-11-06',
      delivery_date: '2026-11-14',
    });
    api.clock.now = Date.parse('2026-11-07T06:00:30Z'); // 00:00:30 CST on 7 Nov
    const snap = daily.checkDayChange();
    expect(snap).toMatchObject({ day: '2026-11-06', taken_late: false });
    expect(api.ctx.alerts.hasOpen('SYS-003')).toBe(false);
    await engine.flushOnce();
    expect(await daily.syncSnapshotToSheet()).toBe(true);
    // Same layout as Today: company in B2, date in F2, titles in row 12, trucks below.
    const ys = api.fake.peekSheet(IDS.board, 'Yesterday');
    expect(ys?.rows[1]?.[1]?.v).toBe('Joshua Meuzelaar LLC');
    expect(ys?.rows[1]?.[5]?.f).toBe('=DATE(2026,11,6)');
    expect(ys?.rows[11]?.[1]?.v).toBe('Driver');
    const row = api.fake.peek(IDS.board, "'Yesterday'!O13:W40").find((r) => r[0] === 'T001');
    expect(row?.slice(4)).toEqual(['0020', 45, 200, '2026-11-06', '2026-11-14']);
    // A rerender (after a layout change) rewrites Yesterday without a second Snapshots row.
    const before = api.fake.peek(IDS.board, "'Snapshots'!A2:A400").length;
    setMeta(api.ctx.db, 'yesterday_rerender', '1');
    expect(await daily.syncSnapshotToSheet()).toBe(true);
    expect(api.fake.peek(IDS.board, "'Snapshots'!A2:A400")).toHaveLength(before);
    expect(getMeta(api.ctx.db, 'yesterday_rerender')).toBe('');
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
