/**
 * Fastify app: security headers, cookies, request ids, auth/CSRF hooks, one error shape,
 * the SPA, and all /api routes.
 */
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import fstatic from '@fastify/static';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ZodError, type ZodType } from 'zod';
import { can, ERRORS, uiText, type ErrorCode } from '@jm/shared';
import { AppError } from '../core/service.js';
import { SheetsUnavailable } from '../sync/sheetops.js';
import { REDACT_PATHS } from '../core/opslog.js';
import type { AppContext } from './context.js';
import { registerRoutes } from './routes.js';

/**
 * CSP sources for the inline <script>s of the built index.html (only the tiny theme script that
 * applies dark mode before the first paint). Any other inline script stays blocked.
 */
export function inlineScriptHashes(html: string): string[] {
  const out: string[] = [];
  for (const m of html.matchAll(/<script>([\s\S]*?)<\/script>/g))
    out.push(
      `'sha256-${createHash('sha256')
        .update(m[1] ?? '')
        .digest('base64')}'`,
    );
  return out;
}

export function sendError(
  reply: FastifyReply,
  req: FastifyRequest,
  code: ErrorCode,
  extra: { message?: string; current?: unknown; field?: string; max?: number } = {},
): FastifyReply {
  const http = ERRORS[code].http ?? 500;
  req.errorCode = code;
  const diagnostics = req.user && can(req.user.role, 'admin.details');
  const message =
    (http < 500 || diagnostics ? extra.message : undefined) ?? uiText(code, { max: extra.max });
  return reply.status(http).send({
    error: {
      code,
      message,
      request_id: req.id,
      ...(extra.current !== undefined ? { current: extra.current } : {}),
      ...(extra.field ? { field: extra.field } : {}),
    },
  });
}

/** Map a zod shape error to the closest code of section 6.7. */
function zodCode(err: ZodError): { code: ErrorCode; field?: string; max?: number } {
  const issue = err.issues[0];
  const path = issue?.path.map(String) ?? [];
  const field = path[path.length - 1];
  if (issue?.code === 'unrecognized_keys') return { code: 'PERM-001', field: issue.keys?.[0] };
  if (path.includes('status')) return { code: 'VAL-001', field: 'status' };
  if (field === 'total' || field === 'amount') return { code: 'VAL-003', field };
  if (field === 'deadhead_miles' || field === 'loaded_miles') return { code: 'VAL-008', field };
  if (field === 'pickup_date' || field === 'delivery_date') return { code: 'VAL-007', field };
  if (issue?.code === 'too_big' && typeof (issue as { maximum?: unknown }).maximum === 'number') {
    return { code: 'VAL-002', field, max: Number((issue as { maximum: number }).maximum) };
  }
  return { code: 'VAL-002', field };
}

export function parseBody<T>(schema: ZodType<T>, body: unknown): T {
  return schema.parse(body);
}

const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export async function buildApp(
  ctx: AppContext,
  opts: { logger?: boolean } = {},
): Promise<FastifyInstance> {
  const app = Fastify({
    logger: opts.logger ? { level: 'info', redact: REDACT_PATHS } : false,
    genReqId: () => randomUUID(),
    requestIdHeader: false,
    bodyLimit: 64 * 1024,
    trustProxy: '127.0.0.1',
  });

  const indexHtml = ctx.cfg.webRoot ? join(ctx.cfg.webRoot, 'index.html') : null;
  const scriptHashes =
    indexHtml && existsSync(indexHtml) ? inlineScriptHashes(readFileSync(indexHtml, 'utf8')) : [];

  await app.register(cookie);
  await app.register(helmet, {
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", ...scriptHashes],
        styleSrc: ["'self'"],
        imgSrc: ["'self'"],
        fontSrc: ["'self'"],
        connectSrc: ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'none'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
      },
    },
    hsts: { maxAge: 31536000, includeSubDomains: true },
    referrerPolicy: { policy: 'no-referrer' },
    crossOriginEmbedderPolicy: false,
  });
  await app.register(rateLimit, { global: false });

  app.addHook('onRequest', async (req, reply) => {
    reply.header('x-request-id', req.id);
    reply.header('x-robots-tag', 'noindex, nofollow');
    if (req.url.startsWith('/api/')) reply.header('cache-control', 'no-store');
  });

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof AppError) {
      if (err.http >= 500)
        ctx.log.error(
          err.code,
          `${req.method} ${req.routeOptions.url ?? req.url}`,
          ERRORS[err.code].uz,
          { request_id: req.id, actor: req.user?.username },
        );
      return sendError(reply, req, err.code, {
        message: err.message,
        current: err.extra.current,
        field: err.extra.field,
        max: err.extra.max,
      });
    }
    if (err instanceof ZodError) {
      const z = zodCode(err);
      return sendError(reply, req, z.code, { field: z.field, max: z.max });
    }
    if (err instanceof SheetsUnavailable) {
      ctx.log.warn(
        'SYNC-002',
        `${req.method} ${req.routeOptions.url ?? req.url}`,
        `${req.method} ${req.url} amaldan keyin: Google Sheetsga yozib bo'lmadi (${err.message}).`,
        {
          request_id: req.id,
          actor: req.user?.username,
        },
      );
      return sendError(reply, req, 'SYS-002', {
        message: 'Google Sheets is unavailable. Try again in a minute.',
      });
    }
    const e = err as { statusCode?: number; code?: string; message?: string };
    if (e.statusCode === 429)
      return sendError(reply, req, 'AUTH-002', {
        message: 'Too many requests. Slow down and try again.',
      });
    if (e.statusCode && e.statusCode >= 400 && e.statusCode < 500) {
      return sendError(reply, req, 'VAL-002', { message: 'Bad request.' });
    }
    if (typeof e.code === 'string' && e.code.startsWith('SQLITE')) {
      ctx.log.error(
        'SYS-002',
        `${req.method} ${req.url}`,
        `${req.method} ${req.url} amaldan keyin SQLite xatosi: ${e.code}`,
        {
          request_id: req.id,
          actor: req.user?.username,
          detail: e.message,
        },
      );
      return sendError(reply, req, 'SYS-002');
    }
    ctx.log.error(
      'SYS-001',
      `${req.method} ${req.url}`,
      `${req.method} ${req.url} amaldan keyin kutilmagan xato.`,
      {
        request_id: req.id,
        actor: req.user?.username,
        detail: err,
      },
    );
    return sendError(reply, req, 'SYS-001');
  });

  // Metrics: every finished request (the SSE stream is counted, but not as latency).
  app.addHook('onResponse', async (req, reply) => {
    const route = req.routeOptions.url;
    if (!route) return; // static files and 404s of unknown paths
    if (route === '/api/stream') return;
    ctx.metrics.request(
      `${req.method} ${route}`,
      reply.statusCode,
      reply.elapsedTime,
      req.errorCode,
    );
  });

  // Auth + CSRF for /api (except public routes)
  const PUBLIC = new Set(['/api/health', '/api/auth/login']);
  const READ_ONLY_OK = new Set([
    '/api/auth/logout',
    '/api/auth/change-password',
    '/api/alerts/:id/ack',
  ]);
  const MUST_CHANGE_OK = new Set(['/api/auth/me', '/api/auth/change-password', '/api/auth/logout']);
  app.addHook('preHandler', async (req, reply) => {
    const url = req.routeOptions.url ?? '';
    if (!url.startsWith('/api/')) return;
    if (MUTATING.has(req.method)) {
      if (req.headers.origin !== ctx.cfg.appOrigin) return sendError(reply, req, 'PERM-003');
      if (ctx.shuttingDown) return sendError(reply, req, 'SYS-002');
    }
    if (PUBLIC.has(url)) return;
    const token = req.cookies[ctx.cfg.cookieName];
    const session = ctx.sessions.get(token);
    if (!session) return sendError(reply, req, 'AUTH-003');
    const user = ctx.state.userById(session.user_id);
    if (!user) {
      ctx.sessions.revoke(token as string);
      return sendError(reply, req, 'AUTH-003');
    }
    if (!user.active) {
      ctx.sessions.revoke(token as string);
      return sendError(reply, req, 'AUTH-004');
    }
    req.user = user;
    req.session = session;
    req.sessionToken = token;
    if (MUTATING.has(req.method) && req.headers['x-csrf'] !== session.csrf) {
      return sendError(reply, req, 'PERM-003', {
        message: can(user.role, 'admin.details')
          ? 'Request blocked (CSRF). Reload the page.'
          : 'Reload the page and try again.',
      });
    }
    if (user.must_change_password && !MUST_CHANGE_OK.has(url))
      return sendError(reply, req, 'AUTH-005');
    // Restricted (view-only) accounts: no changes, except their own sign-in and alert acks.
    if (user.read_only && MUTATING.has(req.method) && !READ_ONLY_OK.has(url))
      return sendError(reply, req, 'PERM-004');
  });

  await registerRoutes(app, ctx);

  // Root /health for Caddy, systemd and uptime monitors.
  app.get('/health', async (_req, reply) => reply.send(health(ctx)));

  // SPA
  if (ctx.cfg.webRoot && existsSync(ctx.cfg.webRoot)) {
    await app.register(fstatic, {
      root: ctx.cfg.webRoot,
      wildcard: false, // files are registered at startup; restart after a new build (release.sh does)
      index: false,
      // The build writes .br and .gz next to each text file: sent as they are when accepted.
      preCompressed: true,
      setHeaders: (res, path) => {
        if (path.includes('assets'))
          res.header('cache-control', 'public, max-age=31536000, immutable');
        else res.header('cache-control', 'no-cache');
      },
    });
    app.setNotFoundHandler((req, reply) => {
      if (req.method === 'GET' && !req.url.startsWith('/api/')) {
        reply.header('cache-control', 'no-cache');
        return reply.sendFile('index.html');
      }
      return sendError(reply, req, 'VAL-004', { message: 'Not found.' });
    });
  } else {
    app.setNotFoundHandler((req, reply) =>
      sendError(reply, req, 'VAL-004', { message: 'Not found.' }),
    );
  }
  return app;
}

export function health(ctx: AppContext) {
  const s = ctx.engine.syncStatus();
  return {
    ok: true,
    uptime_s: Math.round((Date.now() - ctx.startedAt) / 1000),
    mode: ctx.state.mode,
    last_read_at: s.last_read_at,
    last_write_at: s.last_write_at,
    outbox_pending: s.pending,
    rss_mb: Math.round(process.memoryUsage().rss / 1048576),
    sync: s.state,
  };
}
