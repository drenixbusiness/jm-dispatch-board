import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { closeSync, existsSync, openSync, readdirSync, readSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import {
  addDays,
  businessDay,
  can,
  canEditDriver,
  canSeeGross,
  changePasswordSchema,
  computeCounters,
  createUserSchema,
  dispatcherCreateSchema,
  dispatcherPatchSchema,
  driverCreateSchema,
  driverOwnPatchSchema,
  driverPatchSchema,
  grossHistoryQuerySchema,
  grossStats,
  grossPutSchema,
  isAdmin,
  isoDay,
  saveCreateSchema,
  saveImportSchema,
  savePatchSchema,
  isValidDay,
  loadNumbers,
  loginSchema,
  modeSchema,
  mondayOf,
  patchUserSchema,
  settingPatchSchema,
  shiftCreateSchema,
  shiftPatchSchema,
  statusPatchSchema,
  truckCreateSchema,
  truckPatchRefSchema,
  truckPatchSchema,
  type Action,
  type BoardResponse,
  planReach,
  type MeResponse,
  type MetricsResponse,
  type TruckRow,
  type UserRecord,
} from '@jm/shared';
import { AppError } from '../core/service.js';
import { verifyPassword } from '../auth/passwords.js';
import { ABSOLUTE_MS } from '../auth/sessions.js';
import type { AppContext } from './context.js';
import { health, sendError } from './app.js';

function need(req: FastifyRequest, action: Action): UserRecord {
  const u = req.user;
  if (!u) throw new AppError('AUTH-003');
  if (!can(u.role, action)) throw new AppError('PERM-003');
  return u;
}

export async function registerRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const { state, sessions, lockout, engine, service, admin, alerts, bus } = ctx;
  const mutLimit = {
    rateLimit: {
      max: ctx.cfg.mutatingPerMinute,
      timeWindow: '1 minute',
      keyGenerator: (req: FastifyRequest) => req.cookies[ctx.cfg.cookieName] ?? req.ip,
    },
  };

  const setCookie = (reply: FastifyReply, token: string, remember = true) =>
    reply.setCookie(ctx.cfg.cookieName, token, {
      httpOnly: true,
      secure: ctx.cfg.secureCookies,
      sameSite: 'strict',
      path: '/',
      // Not remembered: a browser-session cookie (the server-side limits still apply).
      ...(remember ? { maxAge: Math.floor(ABSOLUTE_MS / 1000) } : {}),
    });

  // ------------------------------------------------------------- auth
  app.post(
    '/api/auth/login',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const body = loginSchema.parse(req.body);
      const username = body.username.trim().toLowerCase();
      if (lockout.isLocked(req.ip, username)) {
        ctx.log.warn(
          'AUTH-002',
          'auth.login',
          `Login (${username.slice(0, 32)}) amaldan keyin: juda ko'p urinish, 15 daqiqaga bloklandi.`,
          {
            request_id: req.id,
            detail: { ip: req.ip },
          },
        );
        return sendError(reply, req, 'AUTH-002');
      }
      const user = state.users.get(username);
      const ok = await verifyPassword(user?.password_hash ?? null, body.password);
      if (!user || !ok) {
        lockout.fail(req.ip, username);
        ctx.log.warn(
          'AUTH-001',
          'auth.login',
          `Login (${username.slice(0, 32)}) amaldan keyin: login yoki parol noto'g'ri.`,
          {
            request_id: req.id,
            detail: { ip: req.ip },
          },
        );
        return sendError(reply, req, 'AUTH-001');
      }
      if (!user.active) return sendError(reply, req, 'AUTH-004');
      lockout.success(req.ip, username);
      const { token, csrf } = sessions.create(user.user_id);
      ctx.db
        .prepare(
          'INSERT INTO logins(user_id, last_login_at) VALUES(?,?) ON CONFLICT(user_id) DO UPDATE SET last_login_at = excluded.last_login_at',
        )
        .run(user.user_id, new Date().toISOString());
      setCookie(reply, token, body.remember !== false);
      ctx.log.pino.info(
        { action: 'auth.login', actor: user.username, request_id: req.id },
        'login ok',
      );
      const me: MeResponse = {
        user: admin.publicUser(user),
        csrf,
        mode: state.mode,
        datatruck_links: !!ctx.datatruck,
      };
      return reply.send(me);
    },
  );

  app.post('/api/auth/logout', async (req, reply) => {
    if (req.sessionToken) sessions.revoke(req.sessionToken);
    reply.clearCookie(ctx.cfg.cookieName, { path: '/' });
    return reply.send({ ok: true });
  });

  app.post(
    '/api/auth/change-password',
    { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const u = req.user as UserRecord;
      const parsed = changePasswordSchema.safeParse(req.body);
      if (!parsed.success) {
        return sendError(reply, req, 'AUTH-005', {
          message: 'Use at least 10 characters, different from the current password.',
          field: 'new_password',
        });
      }
      const updated = await admin.changeOwnPassword(
        u.user_id,
        parsed.data.current_password,
        parsed.data.new_password,
        req.sessionToken as string,
      );
      ctx.log.info('auth.change_password', `${u.username} parolini almashtirdi.`, {
        actor: u.username,
        request_id: req.id,
        upload: true,
      });
      return reply.send({
        user: admin.publicUser(updated),
        csrf: req.session?.csrf,
        mode: state.mode,
        datatruck_links: !!ctx.datatruck,
      });
    },
  );

  app.get('/api/auth/me', async (req, reply) => {
    const u = req.user as UserRecord;
    const me: MeResponse = {
      user: admin.publicUser(u),
      csrf: req.session?.csrf ?? '',
      mode: state.mode,
      datatruck_links: !!ctx.datatruck,
    };
    return reply.send(me);
  });

  // ------------------------------------------------------------- board
  app.get('/api/board', async (req, reply) => {
    const u = need(req, 'board.view');
    const trucks = state.rowsFor(u, state.orderedRows());
    const body: BoardResponse = {
      day: businessDay(),
      mode: state.mode,
      trucks,
      groups: state.groups(),
      counters: computeCounters(trucks),
      plan_reach: state.planReach(),
      sync: engine.syncStatus(),
      stream_id: bus.lastId,
    };
    return reply.send(body);
  });

  app.patch('/api/trucks/:id/state', { config: mutLimit }, async (req, reply) => {
    const u = need(req, 'truck.editWorking');
    const { id } = z.object({ id: z.string().max(20) }).parse(req.params);
    const body = truckPatchSchema.parse(req.body);
    const res = service.patchTruck(u, id, body, body.request_id);
    const out = res.body as { row?: TruckRow };
    const current = out.row && state.rows.get(out.row.truck_id);
    if (
      out.row &&
      (!state.canSeeRow(u.role, out.row) || (current && !state.canSeeRow(u.role, current)))
    )
      throw new AppError('PERM-002');
    return reply
      .status(res.status)
      .send(out.row ? { ...out, row: state.rowFor(u, out.row) } : res.body);
  });

  app.get('/api/yesterday', async (req, reply) => {
    const u = need(req, 'yesterday.view');
    const snap = ctx.daily.lastSnapshot();
    return reply.send(snap && { ...snap, trucks: state.rowsFor(u, snap.trucks, snap.groups) });
  });

  // ------------------------------------------------------------- SSE
  let open = 0;
  app.get('/api/stream', async (req, reply) => {
    const viewer = need(req, 'board.view');
    if (open >= ctx.cfg.maxStreams)
      return sendError(reply, req, 'SYS-002', { message: 'Too many open connections.' });
    const lastHeader =
      req.headers['last-event-id'] ?? (req.query as Record<string, string>).lastEventId;
    const lastId = lastHeader !== undefined ? Number(lastHeader) : NaN;
    const token = req.sessionToken as string;
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-store',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
      'x-request-id': req.id,
    });
    open++;
    // A Gross change reaches only those who may see that truck's Gross (not updaters or afterhours,
    // and a dispatcher only for own group).
    const visible = (e: { type: string; data: unknown }) => {
      if (e.type === 'alert') return can(viewer.role, 'admin.details');
      if (e.type === 'save.updated') {
        const g = (e.data as { dispatcher_id?: string } | null)?.dispatcher_id ?? null;
        return (
          can(viewer.role, 'save.view') && (isAdmin(viewer.role) || viewer.dispatcher_id === g)
        );
      }
      if (e.type !== 'gross.updated') return true;
      const truckId = (e.data as { row?: { truck_id?: string } } | null)?.row?.truck_id;
      return !!truckId && canSeeGross(viewer, state.grossGroupOf(truckId));
    };
    const send = (e: { id: number; type: string; data: unknown }) => {
      if (!visible(e)) return;
      let { type, data } = e;
      const update = data as { row?: TruckRow } | null;
      if (type === 'truck.updated' && update?.row) {
        const current = state.rows.get(update.row.truck_id);
        if (
          !state.canSeeRow(viewer.role, update.row) ||
          (current && !state.canSeeRow(viewer.role, current))
        ) {
          // Reload the visible rows without sending the hidden row on live delivery or replay.
          type = 'resync';
          data = {};
        } else {
          data = { ...update, row: state.rowFor(viewer, update.row) };
        }
      }
      res.write(`id: ${e.id}\nevent: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
    };
    res.write(`retry: 3000\n\n`);
    if (Number.isFinite(lastId)) {
      const missed = bus.since(lastId);
      if (missed === null)
        send({ id: bus.lastId, type: 'resync', data: { reason: 'too far behind' } });
      else missed.forEach(send);
    }
    const unsub = bus.subscribe(send);
    const beat = setInterval(() => {
      if (!sessions.get(token)) {
        send({ id: bus.lastId, type: 'resync', data: { reason: 'session' } });
        close();
        return;
      }
      res.write(`: ping\n\n`);
    }, ctx.cfg.heartbeatMs);
    let closed = false;
    const close = () => {
      if (closed) return;
      closed = true;
      open--;
      clearInterval(beat);
      unsub();
      res.end();
    };
    req.raw.on('close', close);
    res.on('error', close);
  });

  // ------------------------------------------------------------- gross
  app.get('/api/gross', async (req, reply) => {
    const u = need(req, 'gross.view');
    const { week } = z.object({ week: isoDay.optional() }).parse(req.query);
    const monday = mondayOf(week && isValidDay(week) ? week : businessDay());
    const wk = ctx.daily.grossWeek(monday, service.grossRange(monday, addDays(monday, 6)));
    if (u.role !== 'dispatch') return reply.send(wk);
    // A dispatcher sees only own group: its trucks, their entries and totals. Of a truck moved
    // this week, only the days that were the dispatcher's own.
    // The other group's Gross of a moved truck is not shown: Plan reach counts own days only.
    const trucks = wk.trucks
      .filter((t) => canSeeGross(u, t.dispatcher_id))
      .map((t) =>
        t.others_total
          ? { ...t, others_total: 0, plan_reach: planReach(t.total, wk.plan_reach) }
          : t,
      );
    const ownDays = new Set(
      trucks.flatMap((t) =>
        wk.days
          .filter((_, i) => t.days_owner[i] === t.dispatcher_id)
          .map((d) => `${d}|${t.truck_id}`),
      ),
    );
    const entries = wk.entries.filter((e) => ownDays.has(`${e.work_day}|${e.truck_id}`));
    return reply.send({
      ...wk,
      groups: wk.groups.filter((g) => canSeeGross(u, g.dispatcher_id)),
      trucks,
      entries,
      stats: grossStats(entries),
    });
  });

  // ---------------- Save board (a dispatcher: own group; admin and CEO: every group)
  app.get('/api/save', async (req, reply) => {
    const u = need(req, 'save.view');
    return reply.send(ctx.save.view(u));
  });

  app.post('/api/save', { config: mutLimit }, async (req, reply) => {
    const u = need(req, 'save.edit');
    return reply.status(201).send(ctx.save.create(u, saveCreateSchema.parse(req.body)));
  });

  // Admin and CEO: bring the dispatch team's old Save Board in (dry_run: only a report).
  app.post(
    '/api/save/import',
    { config: mutLimit, bodyLimit: 4 * 1024 * 1024 },
    async (req, reply) => {
      const u = need(req, 'ref.manage');
      const b = saveImportSchema.parse(req.body);
      return reply.send(await ctx.save.importOld(u, b, b.dry_run));
    },
  );

  app.patch('/api/save/:id', { config: mutLimit }, async (req, reply) => {
    const u = need(req, 'save.edit');
    const { id } = z.object({ id: z.string().max(20) }).parse(req.params);
    return reply.send(ctx.save.patch(u, id, savePatchSchema.parse(req.body)));
  });

  app.delete('/api/save/:id', { config: mutLimit }, async (req, reply) => {
    const u = need(req, 'save.edit');
    const { id } = z.object({ id: z.string().max(20) }).parse(req.params);
    ctx.save.remove(u, id);
    return reply.status(204).send();
  });

  app.put('/api/gross/:day/:truckId', { config: mutLimit }, async (req, reply) => {
    const u = need(req, 'gross.edit');
    const p = z.object({ day: isoDay, truckId: z.string().max(20) }).parse(req.params);
    if (!isValidDay(p.day)) throw new AppError('VAL-002', { message: 'Invalid day.' });
    const body = grossPutSchema.parse(req.body);
    const res = service.putGross(u, p.day, p.truckId, body);
    ctx.daily.grossDirty = true;
    return reply.status(res.status).send(res.body);
  });

  // ------------------------------------------------------------- CEO / admin insights
  app.get('/api/loads', async (req, reply) => {
    need(req, 'loads.view');
    const { late, ...q } = z
      .object({
        from: isoDay.optional(),
        to: isoDay.optional(),
        dispatcher: z.string().min(1).max(160).optional(),
        q: z.string().trim().max(200).optional(),
        late: z.literal('1').optional(),
        page: z.coerce.number().int().min(1).default(1),
      })
      .parse(req.query);
    if (
      (q.from && !isValidDay(q.from)) ||
      (q.to && !isValidDay(q.to)) ||
      (q.from && q.to && q.from > q.to)
    )
      throw new AppError('VAL-002', { message: 'Invalid date range.' });
    return reply.send(ctx.insights.loads({ ...q, late: late === '1' }));
  });

  const loadMessage = (reply: FastifyReply, status: number, text: string) =>
    reply.code(status).type('text/plain').send(text);
  /**
   * What to look up in Datatruck for a saved Load ID. The team types decorations and several loads
   * in one cell ("# 0927028", "5179830 // 5179834"), while Datatruck keeps bare numbers: the exact
   * text first (some loads are stored with a slash), then each load number in it. A link for one
   * load of several names it (`part`), which must be one of the saved text's numbers.
   */
  const datatruckCandidates = (saved: string, part?: string): string[] => {
    const numbers = loadNumbers(saved);
    if (part !== undefined) return numbers.includes(part) ? [part] : [];
    return [saved, ...numbers.filter((n) => n !== saved)];
  };
  const redirectDatatruck = async (reply: FastifyReply, saved: string, part?: string) => {
    if (!ctx.datatruck) return loadMessage(reply, 503, 'Datatruck is not connected.');
    const candidates = datatruckCandidates(saved, part);
    if (candidates.length === 0)
      return loadMessage(reply, 404, 'This load has changed. Open the latest load in JM Board.');
    let result: Awaited<ReturnType<typeof ctx.datatruck.lookup>> = { kind: 'missing' };
    for (const id of candidates) {
      result = await ctx.datatruck.lookup(id);
      if (result.kind !== 'missing') break;
    }
    switch (result.kind) {
      case 'found':
        return reply.redirect(result.url);
      case 'missing':
        return loadMessage(
          reply,
          404,
          `Load ${candidates.length > 1 ? candidates.slice(1).join(', ') : candidates[0]} was not found in Datatruck.`,
        );
      case 'ambiguous':
        return loadMessage(reply, 409, 'More than one load matches this ID in Datatruck.');
      case 'unavailable':
        return loadMessage(reply, 503, 'Datatruck is temporarily unavailable. Try again shortly.');
    }
  };

  app.get('/api/loads/datatruck', async (req, reply) => {
    need(req, 'loads.view');
    const { loadId, part } = z
      .object({ loadId: z.string().min(1).max(512), part: z.string().min(1).max(60).optional() })
      .parse(req.query);
    reply.header('cache-control', 'no-store');
    if (!ctx.insights.hasSavedLoad(loadId))
      return loadMessage(reply, 404, 'This Load ID was not found in Gross.');
    return redirectDatatruck(reply, loadId, part);
  });

  app.get('/api/datatruck/open/:truckId', async (req, reply) => {
    const viewer = need(req, 'board.view');
    const { truckId } = z.object({ truckId: z.string().max(20) }).parse(req.params);
    const { day, loadId, part } = z
      .object({
        day: isoDay.optional(),
        loadId: z.string().min(1).max(60),
        part: z.string().min(1).max(60).optional(),
      })
      .parse(req.query);
    reply.header('cache-control', 'no-store');
    let saved: string | undefined;
    if (day) {
      if (!isValidDay(day)) return loadMessage(reply, 404, 'The load could not be found.');
      if (!canSeeGross(viewer, state.grossGroupOf(truckId))) throw new AppError('PERM-003');
      saved = service.getGross(day, truckId)?.load_ref;
    } else {
      const truck = state.rows.get(truckId);
      if (truck && !state.canSeeRow(viewer.role, truck)) throw new AppError('PERM-003');
      saved = truck?.load;
    }
    if (!saved || saved !== loadId)
      return loadMessage(reply, 404, 'This load has changed. Open the latest load in JM Board.');
    return redirectDatatruck(reply, loadId, part);
  });

  app.get('/api/dashboard', async (req, reply) => {
    need(req, 'ceo.dashboard');
    const { month } = z
      .object({
        month: z
          .string()
          .regex(/^[0-9]{4}-(0[1-9]|1[0-2])$/)
          .optional(),
      })
      .parse(req.query);
    return reply.send(ctx.insights.dashboard({ month }));
  });

  app.get('/api/gross/history', async (req, reply) => {
    need(req, 'gross.history');
    const q = grossHistoryQuerySchema.parse(req.query);
    if (!isValidDay(q.from) || !isValidDay(q.to) || q.from > q.to)
      throw new AppError('VAL-002', { message: 'Invalid date range.' });
    if (Date.parse(q.to) - Date.parse(q.from) > 3 * 366 * 86400_000)
      throw new AppError('VAL-002', { message: 'Choose at most 3 years.' });
    return reply.send(ctx.insights.history(q));
  });

  // ------------------------------------------------------------- reference data
  const kinds = z.enum(['trucks', 'drivers', 'dispatchers', 'shifts', 'statuses', 'settings']);
  /** Group of the truck a driver is on (null: no truck or a truck with no group). */
  const driverGroup = (truckId: string | null): string | null =>
    (truckId && state.ref.trucks.find((t) => t.truck_id === truckId)?.dispatcher_id) || null;

  app.get('/api/ref/:kind', async (req, reply) => {
    const { kind } = z.object({ kind: kinds }).parse(req.params);
    const r = state.ref;
    // Dispatchers and updaters see the trucks and drivers of their own groups only.
    if (
      (kind === 'trucks' || kind === 'drivers') &&
      !can(req.user?.role ?? 'update', 'ref.manage')
    ) {
      const u = need(req, 'drivers.edit');
      const mine = (g: string | null) => canEditDriver({ ...u, read_only: false }, g);
      const items =
        kind === 'trucks'
          ? r.trucks.filter((t) => t.active && mine(t.dispatcher_id))
          : r.drivers.filter((d) => d.active && mine(driverGroup(d.truck_id)));
      return reply.send({ items });
    }
    // Dispatchers, shifts and statuses are needed by every board user (headers, dropdown).
    if (!['dispatchers', 'shifts', 'statuses'].includes(kind)) need(req, 'ref.manage');
    const data =
      kind === 'settings'
        ? [...r.settings.entries()].map(([setting_key, setting_value]) => ({
            setting_key,
            setting_value,
          }))
        : kind === 'trucks'
          ? r.trucks.filter((t) => !t.deleted) // kept only for Gross history
          : r[kind];
    return reply.send({ items: data });
  });

  app.post('/api/ref/:kind', { config: mutLimit }, async (req, reply) => {
    const u = need(req, 'ref.manage');
    const { kind } = z.object({ kind: kinds }).parse(req.params);
    let item: unknown;
    if (kind === 'trucks') item = await admin.createTruck(u, truckCreateSchema.parse(req.body));
    else if (kind === 'drivers')
      item = await admin.createDriver(u, driverCreateSchema.parse(req.body));
    else if (kind === 'dispatchers')
      item = await admin.createDispatcher(u, dispatcherCreateSchema.parse(req.body));
    else if (kind === 'shifts')
      item = await admin.createShift(u, shiftCreateSchema.parse(req.body));
    else if (kind === 'settings') {
      const b = settingPatchSchema.parse(req.body);
      await admin.patchSetting(u, b.setting_key, b.setting_value);
      item = b;
    } else
      throw new AppError('PERM-003', {
        message: 'Statuses are fixed; you can only change color or active.',
      });
    return reply.status(201).send({ item });
  });

  app.patch('/api/ref/:kind/:id', { config: mutLimit }, async (req, reply) => {
    const { kind, id } = z.object({ kind: kinds, id: z.string().max(40) }).parse(req.params);
    // A dispatcher or updater may fix the name and phone of a driver in their own groups.
    if (kind === 'drivers' && !can(req.user?.role ?? 'update', 'ref.manage')) {
      const me = need(req, 'drivers.edit');
      const cur = state.ref.drivers.find((d) => d.driver_id === id && d.active);
      if (!cur) throw new AppError('VAL-004');
      if (me.read_only) throw new AppError('PERM-004');
      if (!canEditDriver(me, driverGroup(cur.truck_id))) throw new AppError('PERM-002');
      const item = await admin.patchDriver(me, id, driverOwnPatchSchema.parse(req.body));
      return reply.send({ item });
    }
    const u = need(req, 'ref.manage');
    let item: unknown;
    if (kind === 'trucks') {
      item = await admin.patchTruck(u, id, truckPatchRefSchema.parse(req.body));
      ctx.daily.grossDirty = true; // a move can split the truck's Gross week between groups
    } else if (kind === 'drivers')
      item = await admin.patchDriver(u, id, driverPatchSchema.parse(req.body));
    else if (kind === 'dispatchers')
      item = await admin.patchDispatcher(u, id, dispatcherPatchSchema.parse(req.body));
    else if (kind === 'shifts')
      item = await admin.patchShift(u, id, shiftPatchSchema.parse(req.body));
    else if (kind === 'statuses')
      item = await admin.patchStatus(u, id, statusPatchSchema.parse(req.body));
    else {
      const b = z
        .object({ setting_value: z.string().max(500) })
        .strict()
        .parse(req.body);
      await admin.patchSetting(u, id, b.setting_value);
      item = { setting_key: id, setting_value: b.setting_value };
    }
    return reply.send({ item });
  });

  // Admin and CEO delete a driver for good (Archive keeps them). Gross history keeps the name.
  app.delete('/api/ref/drivers/:id', { config: mutLimit }, async (req, reply) => {
    const u = need(req, 'ref.manage');
    const { id } = z.object({ id: z.string().max(40) }).parse(req.params);
    await admin.deleteDriver(u, id);
    return reply.status(204).send();
  });

  // ... and an archived truck with the drivers still on it. Its Gross history stays.
  app.delete('/api/ref/trucks/:id', { config: mutLimit }, async (req, reply) => {
    const u = need(req, 'ref.manage');
    const { id } = z.object({ id: z.string().max(40) }).parse(req.params);
    await admin.deleteTruck(u, id);
    return reply.status(204).send();
  });

  // ------------------------------------------------------------- admin
  app.get('/api/admin/users', async (req, reply) => {
    need(req, 'users.manage');
    return reply.send({ items: admin.listUsers() });
  });

  app.post('/api/admin/users', { config: mutLimit }, async (req, reply) => {
    const u = need(req, 'users.manage');
    const res = await admin.createUser(u, createUserSchema.parse(req.body));
    return reply.status(201).send(res);
  });

  app.patch('/api/admin/users/:id', { config: mutLimit }, async (req, reply) => {
    const u = need(req, 'users.manage');
    const { id } = z.object({ id: z.string().max(20) }).parse(req.params);
    if (id === u.user_id && (req.body as Record<string, unknown>)?.active === false) {
      throw new AppError('PERM-003', { message: "You can't disable your own account." });
    }
    return reply.send(await admin.patchUser(u, id, patchUserSchema.parse(req.body)));
  });

  app.delete('/api/admin/users/:id', { config: mutLimit }, async (req, reply) => {
    const u = need(req, 'users.manage');
    const { id } = z.object({ id: z.string().max(20) }).parse(req.params);
    await admin.deleteUser(u, id);
    return reply.send({ ok: true });
  });

  app.get('/api/admin/metrics', async (req, reply) => {
    need(req, 'admin.metrics');
    const m = ctx.metrics.snapshot();
    const mem = process.memoryUsage();
    const mb = (b: number) => Math.round((b / 1048576) * 10) / 10;
    const nowMs = ctx.now().getTime();
    const sess = ctx.db
      .prepare(
        'SELECT COUNT(*) AS n, COUNT(DISTINCT user_id) AS u FROM sessions WHERE revoked = 0 AND last_seen_at > ?',
      )
      .get(nowMs - 12 * 3600_000) as { n: number; u: number };
    const online = ctx.db
      .prepare(
        'SELECT COUNT(DISTINCT user_id) AS u FROM sessions WHERE revoked = 0 AND last_seen_at > ?',
      )
      .get(nowMs - 5 * 60_000) as { u: number };
    const pages = ctx.db.pragma('page_count', { simple: true }) as number;
    const pageSize = ctx.db.pragma('page_size', { simple: true }) as number;
    const s = engine.syncStatus();
    const body: MetricsResponse = {
      at: new Date().toISOString(),
      uptime_s: Math.round((Date.now() - ctx.startedAt) / 1000),
      process: {
        rss_mb: mb(mem.rss),
        heap_used_mb: mb(mem.heapUsed),
        heap_total_mb: mb(mem.heapTotal),
        event_loop_lag_ms: m.event_loop_lag_ms,
        node: process.version,
        pid: process.pid,
      },
      http: {
        since: m.since,
        requests: m.requests,
        per_minute: m.per_minute,
        errors_4xx: m.errors_4xx,
        errors_5xx: m.errors_5xx,
        latency_ms: m.latency_ms,
        by_route: m.by_route,
        by_code: m.by_code,
        last_minutes: m.last_minutes,
      },
      sessions: { active: sess.n, users_online: online.u },
      sse: { clients: bus.subscriberCount },
      sheets: {
        mode: state.mode,
        sync: s.state,
        outbox_pending: s.pending,
        last_read_at: s.last_read_at,
        last_write_at: s.last_write_at,
        calls: m.sheets.calls,
        failures: m.sheets.failures,
        latency_ms: m.sheets.latency_ms,
        budget_used_last_minute: engine.budget.used(),
        budget_limit: engine.budget.max,
      },
      db: {
        size_mb: mb(pages * pageSize),
        gross_rows: (ctx.db.prepare('SELECT COUNT(*) AS n FROM gross_daily').get() as { n: number })
          .n,
        events_pending: s.pending,
      },
      archive: ctx.daily.archiveStatus(),
    };
    return reply.send(body);
  });

  app.post('/api/admin/mode', { config: mutLimit }, async (req, reply) => {
    const u = need(req, 'mode.switch');
    const { mode } = modeSchema.parse(req.body);
    await admin.setMode(u, mode);
    return reply.send({ mode: state.mode });
  });

  app.get('/api/admin/sync', async (req, reply) => {
    need(req, 'admin.details');
    const counts = ctx.db.prepare('SELECT status, COUNT(*) n FROM outbox GROUP BY status').all();
    const quarantined = ctx.db
      .prepare(
        `SELECT id, event_id, entity_id, field_name, last_error, created_at FROM outbox WHERE status = 'quarantined' ORDER BY id DESC LIMIT 50`,
      )
      .all();
    return reply.send({
      mode: state.mode,
      mode_setting: state.modeSetting,
      sync: engine.syncStatus(),
      ready: engine.ready,
      needs_rebuild: engine.needsRebuild,
      rows_mapped: engine.rowMap.size,
      budget_used: engine.budget.used(),
      budget_max: engine.budget.max,
      next_attempt_at: engine.nextAttemptAt ? new Date(engine.nextAttemptAt).toISOString() : null,
      outbox: counts,
      quarantined,
      log_buffer: (ctx.db.prepare('SELECT COUNT(*) n FROM log_buffer').get() as { n: number }).n,
      open_streams: bus.subscriberCount,
    });
  });

  app.get('/api/admin/events', async (req, reply) => {
    need(req, 'admin.details');
    const q = z
      .object({
        limit: z.coerce.number().int().min(1).max(500).default(100),
        entity: z.string().max(40).optional(),
      })
      .parse(req.query);
    const rows = (
      q.entity
        ? ctx.db
            .prepare(
              'SELECT payload_json, status FROM outbox WHERE entity_id = ? ORDER BY id DESC LIMIT ?',
            )
            .all(q.entity, q.limit)
        : ctx.db
            .prepare('SELECT payload_json, status FROM outbox ORDER BY id DESC LIMIT ?')
            .all(q.limit)
    ) as { payload_json: string; status: string }[];
    return reply.send({
      items: rows.map((r) => ({
        ...(JSON.parse(r.payload_json) as { event: object }).event,
        sync_status: r.status,
      })),
    });
  });

  app.get('/api/admin/logs', async (req, reply) => {
    need(req, 'admin.details');
    const q = z
      .object({ lines: z.coerce.number().int().min(10).max(1000).default(200) })
      .parse(req.query);
    return reply.send({ lines: tailLogs(ctx.cfg.logDir, q.lines) });
  });

  // ------------------------------------------------------------- alerts
  app.get('/api/alerts', async (req, reply) => {
    need(req, 'admin.details');
    return reply.send({ items: alerts.list({ withDetail: true }) });
  });

  app.post('/api/alerts/:id/ack', { config: mutLimit }, async (req, reply) => {
    const u = need(req, 'admin.details');
    const { id } = z.object({ id: z.coerce.number().int().min(1) }).parse(req.params);
    return reply.send({ ok: alerts.ack(id, u.username) });
  });

  app.get('/api/health', async (_req, reply) => reply.send(health(ctx)));
}

/** Last N lines of the newest log file, already redacted by pino. */
function tailLogs(dir: string | null, n: number): string[] {
  if (!dir || !existsSync(dir)) return [];
  const files = readdirSync(dir)
    .filter((f) => f.startsWith('jm-board'))
    .map((f) => ({ f, t: statSync(join(dir, f)).mtimeMs }))
    .sort((a, b) => b.t - a.t);
  if (!files[0]) return [];
  // Read only the last 256 KB (RAM budget).
  const file = join(dir, files[0].f);
  const size = statSync(file).size;
  const len = Math.min(size, 256 * 1024);
  const buf = Buffer.alloc(len);
  const fd = openSync(file, 'r');
  try {
    readSync(fd, buf, 0, len, size - len);
  } finally {
    closeSync(fd);
  }
  return buf.toString('utf8').split('\n').filter(Boolean).slice(-n);
}
