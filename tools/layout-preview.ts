/**
 * Preview the Today layout on the real Board without touching Today: reads the Board (like the
 * server does), builds the Today grid with the server's own code, writes it to a temporary tab
 * "_layout_preview", exports that tab as PDF, then deletes the tab.
 *
 *   node --env-file=.env --import tsx tools/layout-preview.ts out.pdf [--demo-statuses] [--keep]
 *
 * --demo-statuses: give the preview's trucks a mix of statuses (only in the preview tab) to see
 * every status color. --keep: leave the tab for a look in the browser (delete it by hand).
 */
import { writeFileSync } from 'node:fs';
import { STATUSES } from '@jm/shared';
import { Alerts } from '../apps/server/src/core/alerts.js';
import { EventBus } from '../apps/server/src/core/bus.js';
import { silentOpsLog } from '../apps/server/src/core/opslog.js';
import { BoardState } from '../apps/server/src/core/state.js';
import { openDb } from '../apps/server/src/db.js';
import { createRealClient } from '../apps/server/src/sheets/client.js';
import { TABS, TODAY_COLS, TODAY_WIDTH } from '../apps/server/src/sheets/layout.js';
import {
  rowLayout,
  staticLayout,
  statusValidation,
  toCellData,
} from '../apps/server/src/sheets/today-style.js';
import { WriteBudget } from '../apps/server/src/sync/budget.js';
import { SyncEngine } from '../apps/server/src/sync/engine.js';
import { hasFlag, loadToolEnv, run } from './common.js';

const TAB = '_layout_preview';

run(async () => {
  const argv = process.argv.slice(2);
  const out = argv.find((a) => !a.startsWith('--')) ?? 'layout-preview.pdf';
  const env = loadToolEnv();
  const client = await createRealClient(env.GOOGLE_SA_KEY_FILE);
  const db = openDb(':memory:');
  const bus = new EventBus();
  const engine = new SyncEngine({
    db,
    client,
    ids: { board: env.SHEET_BOARD_ID, users: env.SHEET_USERS_ID, logs: env.SHEET_LOGS_ID },
    state: new BoardState(),
    bus,
    alerts: new Alerts(db, bus),
    log: silentOpsLog(db),
    budget: new WriteBudget(30, 60_000),
  });
  // Read only: the engine never writes to Google from readOnce().
  if (!(await engine.readOnce())) throw new Error('could not read the Board');
  const { grid } = engine.buildTodayGrid();
  if (hasFlag(argv, '--demo-statuses')) {
    const mix = STATUSES.map((s) => s.code).filter((c) => c !== 'UPCOMING');
    let i = 0;
    for (const row of grid) {
      const key = row[TODAY_COLS.truck_id];
      if (typeof key === 'string' && /^T[0-9]+$/.test(key) && row[TODAY_COLS.status] !== 'UPCOMING')
        row[TODAY_COLS.status] = mix[i++ % mix.length] as string;
    }
  }
  // The Board's "Today style" tab, if it has one (the look is pasted from it, as the server does).
  const style = engine.sheetIds.get(TABS.todayStyle);
  console.log(
    `grid: ${grid.length} rows, ${engine.state.rows.size} trucks; look: ${style === undefined ? 'built by hand' : `pasted from "${TABS.todayStyle}"`}`,
  );

  const add = await client.spreadsheets.batchUpdate({
    spreadsheetId: env.SHEET_BOARD_ID,
    requestBody: {
      requests: [
        {
          addSheet: {
            properties: { title: TAB, gridProperties: { rowCount: 400, columnCount: TODAY_WIDTH } },
          },
        },
      ],
    },
  });
  const sheetId = add.data.replies?.[0]?.addSheet?.properties?.sheetId as number;
  try {
    await client.spreadsheets.batchUpdate({
      spreadsheetId: env.SHEET_BOARD_ID,
      requestBody: {
        requests: [
          ...staticLayout(
            { sheetId, cfCount: 0, rowCount: 400, columnCount: TODAY_WIDTH },
            'today',
            style,
          ),
          {
            updateCells: {
              range: {
                sheetId,
                startRowIndex: 0,
                startColumnIndex: 0,
                endColumnIndex: TODAY_WIDTH,
              },
              rows: grid.map((r) => ({ values: r.map(toCellData) })),
              fields: 'userEnteredValue',
            },
          },
          ...rowLayout(sheetId, grid, style),
          ...(style === undefined ? [statusValidation(sheetId)] : []),
        ],
      },
    });
    console.log('preview tab written');
    await new Promise((r) => setTimeout(r, 3000));
    const { auth } = await import('@googleapis/sheets');
    const g = await new auth.GoogleAuth({
      keyFile: env.GOOGLE_SA_KEY_FILE,
      scopes: ['https://www.googleapis.com/auth/spreadsheets'],
    }).getClient();
    const { token } = await g.getAccessToken();
    const rows = Math.min(grid.length + 2, 120);
    const url =
      `https://docs.google.com/spreadsheets/d/${env.SHEET_BOARD_ID}/export?format=pdf&gid=${sheetId}` +
      `&range=${encodeURIComponent(`A1:N${rows}`)}&portrait=false&fitw=true&gridlines=true` +
      '&sheetnames=false&printtitle=false&pagenum=UNDEFINED&top_margin=0.2&bottom_margin=0.2&left_margin=0.2&right_margin=0.2';
    const r = await fetch(url, { headers: { authorization: `Bearer ${token}` } });
    writeFileSync(out, Buffer.from(await r.arrayBuffer()));
    console.log(`pdf ${r.status} -> ${out}`);
  } finally {
    if (!hasFlag(argv, '--keep')) {
      await client.spreadsheets.batchUpdate({
        spreadsheetId: env.SHEET_BOARD_ID,
        requestBody: { requests: [{ deleteSheet: { sheetId } }] },
      });
      console.log('preview tab deleted');
    }
  }
});
