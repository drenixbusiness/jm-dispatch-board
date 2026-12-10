/**
 * Test-only routes (fake Sheets mode): simulate a person editing the Sheet, Google failures,
 * and force reader/writer cycles. Never registered in production.
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../http/context.js';
import type { FakeSheets } from '../sheets/fake.js';
import { todayKey } from '../sheets/layout.js';

const cellValue = z.union([z.string(), z.number(), z.null()]);

export function registerTestRoutes(app: FastifyInstance, ctx: AppContext, fake: FakeSheets): void {
  const ids = ctx.engine.ids;

  app.post('/__test/sheet', async (req) => {
    const b = z.object({ tab: z.string(), a1: z.string(), value: cellValue }).parse(req.body);
    fake.humanEdit(ids.board, b.tab, b.a1, b.value);
    return { ok: true };
  });

  /** Edit a Today cell of a truck by column letter. */
  app.post('/__test/today', async (req) => {
    const b = z.object({ truck_id: z.string(), col: z.string(), value: cellValue }).parse(req.body);
    // The key is in the hidden column O (A on a sheet still in the old layout).
    const grid = fake.peek(ids.board, "'Today'!A1:R400");
    const row = grid.findIndex((r) => todayKey(r) === b.truck_id) + 1;
    if (row < 1) return { ok: false };
    fake.humanEdit(ids.board, 'Today', `${b.col}${row}`, b.value);
    return { ok: true, row };
  });

  app.post('/__test/fail', async (req) => {
    const b = z
      .object({
        kind: z.union([
          z.literal(429),
          z.literal(500),
          z.literal(503),
          z.literal(400),
          z.literal(403),
          z.literal('timeout'),
        ]),
        times: z.number().default(1),
        on: z.enum(['write', 'read', 'any']).default('write'),
      })
      .parse(req.body);
    fake.failNext(b.kind, b.times, b.on);
    return { ok: true };
  });

  app.post('/__test/clear-failures', async () => {
    fake.clearFailures();
    return { ok: true };
  });

  app.post('/__test/read', async () => ({ ok: await ctx.engine.readOnce() }));

  app.post('/__test/flush', async () => {
    ctx.engine.nextAttemptAt = 0;
    return { result: await ctx.engine.flushOnce() };
  });

  app.get('/__test/cell', async (req) => {
    const q = z.object({ range: z.string() }).parse(req.query);
    return { values: fake.peek(ids.board, q.range) };
  });

  // The Save board spreadsheet: write now, then its tabs and their cells.
  app.post('/__test/save-sync', async () => ({ written: await ctx.save.syncSheet() }));
  app.get('/__test/save-sheet', async (req) => {
    const q = z.object({ range: z.string().optional() }).parse(req.query);
    if (!ids.save) return { tabs: [], values: [] };
    const meta = await fake.spreadsheets.get({ spreadsheetId: ids.save });
    return {
      tabs: (meta.data.sheets ?? []).map((s) => s.properties?.title),
      values: q.range ? fake.peek(ids.save, q.range) : [],
    };
  });
}
