import { describe, expect, it } from 'vitest';
import { getMeta, openDb, setMeta } from '../src/db.js';
import { SHEET_LAYOUT_VERSION } from '../src/sheets/layout.js';
import { pendingCount } from '../src/sync/outbox.js';
import {
  ADMIN,
  DISP1,
  eventsRows,
  IDS,
  makeEngine,
  makeHarness,
  rid,
  rowOf,
  tmpDbFile,
  todayCell,
  type Harness,
} from './harness.js';

function patch(h: Harness, truck: string, changes: Record<string, unknown>, actor = ADMIN) {
  const row = h.state.rows.get(truck);
  if (!row) throw new Error('no row');
  return h.service.patchTruck(actor, truck, {
    request_id: rid(),
    expected_version: row.version,
    changes,
  });
}

function outboxStatuses(h: Harness): Record<string, number> {
  const rows = h.db.prepare('SELECT status, COUNT(*) n FROM outbox GROUP BY status').all() as {
    status: string;
    n: number;
  }[];
  return Object.fromEntries(rows.map((r) => [r.status, r.n]));
}

/** 0-based Today rows of the dispatcher / UPCOMING titles: text in B, no key in O, from row 13. */
function titleRows(h: Harness): number[] {
  return h.fake
    .peek(IDS.board, "'Today'!A1:R400")
    .flatMap((r, i) => (i >= 12 && r[1] && !r[14] ? [i] : []));
}

/** 0-based rows of the merged ranges of Today (every merge must be one title row, B..N). */
function mergedRows(h: Harness): number[] {
  const merges = h.fake.peekSheet(IDS.board, 'Today')?.merges ?? [];
  for (const m of merges) expect([m.r1 - m.r0, m.c0, m.c1]).toEqual([1, 1, 14]);
  return merges.map((m) => m.r0).sort((a, b) => a - b);
}

/** Turn Today back into the earlier layout: trucks from row 5, keys in A, nothing in O. */
function toEarlierLayout(h: Harness): void {
  const sheet = h.fake.peekSheet(IDS.board, 'Today');
  if (!sheet) throw new Error('Today');
  const moved = sheet.rows.slice(12).map((r) => {
    const c = [...(r ?? [])];
    if (c[14] && /^T\d+$/.test(String(c[14].v))) {
      c[0] = c[14];
      c.splice(14, 1, undefined as never);
    }
    return c;
  });
  sheet.rows.splice(4, sheet.rows.length - 4, ...moved);
}

describe('setup + first read + rebuild', () => {
  it('builds Today with groups, UPCOMING and hidden key column', async () => {
    const h = await makeHarness();
    expect(h.state.rows.size).toBe(10);
    const b = h.fake.peek(IDS.board, "'Today'!B1:B40").map((r) => r[0]);
    // The original sheet's layout: company in B2, MC in B4, titles in row 12, trucks from 13.
    expect(b[1]).toBe('Joshua Meuzelaar LLC');
    expect(b[3]).toBe('MC 1031523');
    expect(b[11]).toBe('Driver');
    expect(
      b.some(
        (v) =>
          v ===
          'Main Disp:  MAGNUS     Main Upd:  DAVE/Oqiljon     Afterhours:  Avazbek/Nodirbek/Saidakbar',
      ),
    ).toBe(true);
    expect(b).toContain('UPCOMING');
    expect(rowOf(h, 'T001')).toBeGreaterThanOrEqual(14);
    expect(rowOf(h, 'T009')).toBeGreaterThan(rowOf(h, 'T008'));
    expect(todayCell(h, 'T003', 'B')).toBe('Driver 3 & Team Mate');
    expect(todayCell(h, 'T001', 'E')).toBe('(630) 270-6400');
    // Key in hidden O (A is the visible teal strip); counters are formulas.
    const sheet = h.fake.peekSheet(IDS.board, 'Today');
    expect(sheet?.hiddenCols.has(14)).toBe(true);
    expect(sheet?.hiddenCols.has(0)).toBe(false);
    expect(h.fake.peek(IDS.board, "'Today'!V12:W12")).toEqual([['LOT PU date', 'LOT Del date']]);
    expect(sheet?.conditionalFormats).toContainEqual(
      expect.objectContaining({
        ranges: expect.arrayContaining([
          expect.objectContaining({ startColumnIndex: 18, endColumnIndex: 19 }),
        ]),
        booleanRule: expect.objectContaining({
          condition: {
            type: 'CUSTOM_FORMULA',
            values: [{ userEnteredValue: '=IFERROR(DATEVALUE($W13)-DATEVALUE($V13)>7,FALSE)' }],
          },
        }),
      }),
    );
    expect(h.fake.peek(IDS.board, "'Today'!E3:E9").map((r) => r[0])).toEqual([
      'Ready units:',
      'Reserved units:',
      'Dispatched units:',
      'Enroute units:',
      'Shop units:',
      'Reupdate units:',
      'Home units:',
    ]);
    expect(sheet?.rows[2]?.[5]?.f).toBe('=COUNTIF($F$13:$F$400,"READY")');
    // Active and Total units as the original sheet counts them (H3, H4).
    expect(sheet?.rows[2]?.[7]?.f).toBe(
      '=' +
        ['READY', 'DISPATCHED', 'ENROUTE', 'AT THE PU', 'AT THE DEL', 'COVERED', 'RESERVED']
          .map((s) => `COUNTIF($F$13:$F$400,"${s}")`)
          .join('+'),
    );
    expect(sheet?.rows[3]?.[7]?.f).toBe('=COUNTA($F$13:$F$400)');
    expect(getMeta(h.db, 'sheet_layout')).toBe(SHEET_LAYOUT_VERSION);
    // Each dispatcher and UPCOMING title is merged across B..N, nothing else.
    expect(titleRows(h).length).toBeGreaterThanOrEqual(3);
    expect(mergedRows(h)).toEqual(titleRows(h));
  });

  it('a note that looks like a formula is written as plain text on a rebuild', async () => {
    const h = await makeHarness();
    const r = h.state.rows.get('T002');
    if (!r) throw new Error('T002');
    h.state.rows.set('T002', { ...r, notes: '=HYPERLINK("http://x","y")' });
    expect(await h.engine.rebuildToday('test')).toBe(true);
    const cell = h.fake.peekSheet(IDS.board, 'Today')?.rows[rowOf(h, 'T002') - 1]?.[12];
    expect(cell?.f).toBeUndefined();
    expect(todayCell(h, 'T002', 'M')).toBe('=HYPERLINK("http://x","y")');
  });

  it('reads a sheet of the earlier layout (key in A) and switches it to the new one', async () => {
    const h = await makeHarness();
    toEarlierLayout(h);
    expect(rowOf(h, 'T001')).toBe(-1); // nothing in O any more
    setMeta(h.db, 'sheet_layout', 'today-v1');
    // The row map still finds every truck (from row 5), so edits keep landing in the right row.
    await h.engine.verifyRowMap();
    expect(h.engine.rowMap.size).toBe(10);
    expect(Math.min(...h.engine.rowMap.values())).toBeLessThan(13);
    h.engine.needsRebuild = false;
    expect(await h.engine.readOnce()).toBe(true);
    expect(h.engine.needsRebuild).toBe(false); // every truck was found
    expect(h.alerts.hasOpen('SYNC-007')).toBe(false);
    expect(await h.engine.rebuildToday('layout')).toBe(true);
    expect(getMeta(h.db, 'sheet_layout')).toBe(SHEET_LAYOUT_VERSION);
    expect(getMeta(h.db, 'yesterday_rerender')).toBe('1');
    expect(h.fake.peek(IDS.board, "'Today'!A13:A40").flat().filter(Boolean)).toHaveLength(0);
    expect(rowOf(h, 'T001')).toBeGreaterThanOrEqual(14);
    expect(mergedRows(h)).toEqual(titleRows(h));
  });

  it('pastes the look from a "Today style" tab when the Board has one (dropdowns, colors)', async () => {
    const h = await makeHarness();
    await h.fake.spreadsheets.batchUpdate({
      spreadsheetId: IDS.board,
      requestBody: { requests: [{ addSheet: { properties: { title: 'Today style' } } }] },
    });
    await h.engine.loadSheetIds();
    setMeta(h.db, 'sheet_layout', ''); // as on the first rebuild after the release
    const before = h.fake.peekSheet(IDS.board, 'Today')?.pastes.length ?? 0;
    expect(await h.engine.rebuildToday('layout')).toBe(true);
    // Read after the write: a batch is applied to a copy of the spreadsheet (atomic, like Google).
    const today = h.fake.peekSheet(IDS.board, 'Today');
    const style = h.fake.peekSheet(IDS.board, 'Today style')?.sheetId;
    const pastes = (today?.pastes ?? []).slice(before);
    expect(pastes.length).toBeGreaterThan(0);
    expect(pastes.every((p) => p.from === style)).toBe(true);
    // Every paste comes as formats, then dropdowns (a format paste carries no dropdown).
    expect(pastes.map((p) => p.type)).toEqual(
      pastes.flatMap((_, i) => (i % 2 ? [] : ['PASTE_FORMAT', 'PASTE_DATA_VALIDATION'])),
    );
    // The original's dispatcher row on each title row, which is then merged.
    expect(pastes.filter((p) => p.fromRows[0] === 12).map((p) => p.rows[0])).toEqual(
      titleRows(h).flatMap((r) => [r, r]),
    );
    expect(mergedRows(h)).toEqual(titleRows(h));
    expect(today?.conditionalFormats).toHaveLength(1); // the date warning is separate from the dropdown colors
    expect(h.fake.peek(IDS.board, "'validation'!A1:A2")).toEqual([['RE-UPDATE'], ['LOAD ISSUE']]);
    // Dispatch is text, as in the original's dropdown ("1".."8").
    expect(todayCell(h, 'T001', 'N')).toMatch(/^\d+$/);
    expect(typeof todayCell(h, 'T001', 'N')).toBe('string');
  });

  it('applies the layout again when an older release wrote the earlier one (after a rollback)', async () => {
    const h = await makeHarness();
    toEarlierLayout(h);
    expect(getMeta(h.db, 'sheet_layout')).toBe(SHEET_LAYOUT_VERSION); // the database still says "applied"
    h.engine.needsRebuild = false;
    expect(await h.engine.readOnce()).toBe(true);
    expect(h.engine.needsRebuild).toBe(true);
    expect(getMeta(h.db, 'sheet_layout')).toBe('');
    expect(await h.engine.rebuildToday('layout')).toBe(true);
    expect(getMeta(h.db, 'sheet_layout')).toBe(SHEET_LAYOUT_VERSION);
    expect(getMeta(h.db, 'yesterday_rerender')).toBe('1');
    expect(h.fake.peek(IDS.board, "'Today'!A1:A400").flat().filter(Boolean)).toHaveLength(0);
    expect(mergedRows(h)).toEqual(titleRows(h));
  });
});

describe('outbox flush', () => {
  it('coalesces several changes of one cell into one batchUpdate with every Events row', async () => {
    const h = await makeHarness();
    patch(h, 'T001', { status: 'READY' });
    patch(h, 'T001', { status: 'ENROUTE', load: '123456', trailer_id: 'TR-1' });
    expect(pendingCount(h.db)).toBe(4);
    h.fake.calls = [];
    expect(await h.engine.flushOnce()).toBe('ok');
    const writes = h.fake.calls.filter((c) => c.type === 'write');
    expect(writes).toHaveLength(1);
    expect(writes[0]?.method).toBe('batchUpdate');
    expect(todayCell(h, 'T001', 'F')).toBe('ENROUTE');
    expect(todayCell(h, 'T001', 'G')).toBe('123456');
    expect(todayCell(h, 'T001', 'P')).toBe(2);
    expect(eventsRows(h)).toHaveLength(4);
    expect(pendingCount(h.db)).toBe(0);
  });

  it('writes text RAW: a formula typed in the board stays text in the Sheet', async () => {
    const h = await makeHarness();
    patch(h, 'T002', { notes: '=IMPORTXML("http://evil","//a")' });
    await h.engine.flushOnce();
    expect(
      h.fake.peekSheet(IDS.board, 'Today')?.rows[rowOf(h, 'T002') - 1]?.[12]?.f,
    ).toBeUndefined();
    expect(todayCell(h, 'T002', 'M')).toBe('=IMPORTXML("http://evil","//a")');
  });

  it('total is written as a number and Plan Reach stays a formula', async () => {
    const h = await makeHarness();
    patch(h, 'T001', { total: '$9,100.00' });
    await h.engine.flushOnce();
    expect(todayCell(h, 'T001', 'K')).toBe(9100);
    expect(String(todayCell(h, 'T001', 'L'))).toMatch(/^=IF\(ISNUMBER\(K/);
  });
});

describe('failures', () => {
  it('timeout after apply: no duplicate Events on retry', async () => {
    const h = await makeHarness();
    patch(h, 'T001', { status: 'READY' });
    h.fake.failNext('timeout');
    expect(await h.engine.flushOnce()).toBe('ok'); // detected via Events tail
    expect(eventsRows(h)).toHaveLength(1);
    expect(pendingCount(h.db)).toBe(0);
    h.advance(120_000);
    expect(await h.engine.flushOnce()).toBe('idle');
    expect(eventsRows(h)).toHaveLength(1);
  });

  it('timeout before apply: retried after backoff, written once', async () => {
    const h = await makeHarness();
    patch(h, 'T001', { status: 'READY' });
    h.fake.failNext('timeout-before-apply');
    expect(await h.engine.flushOnce()).toBe('error');
    expect(await h.engine.flushOnce()).toBe('backoff');
    h.advance(3_000);
    expect(await h.engine.flushOnce()).toBe('ok');
    expect(eventsRows(h)).toHaveLength(1);
  });

  it('429: SYNC-003 backoff 2,4,8... without going DEGRADED', async () => {
    const h = await makeHarness();
    patch(h, 'T001', { status: 'READY' });
    h.fake.failNext(429, 4);
    const delays: number[] = [];
    for (let i = 0; i < 4; i++) {
      expect(await h.engine.flushOnce()).toBe('error');
      delays.push(h.engine.nextAttemptAt - h.clock.now);
      h.advance(h.engine.nextAttemptAt - h.clock.now);
    }
    expect(delays).toEqual([2000, 4000, 8000, 16000]);
    expect(h.state.degraded).toBe(false);
    expect(await h.engine.flushOnce()).toBe('ok');
  });

  it('400 on one event: bisect, quarantine it (SYNC-004), write the rest', async () => {
    const h = await makeHarness();
    for (const t of ['T001', 'T002', 'T005', 'T006', 'T007']) patch(h, t, { notes: `ok ${t}` });
    patch(h, 'T003', { notes: 'POISON' });
    h.fake.rejectBatchWhen((reqs) => JSON.stringify(reqs).includes('POISON'));
    await h.engine.flushOnce();
    expect(outboxStatuses(h)).toEqual({ written: 5, quarantined: 1 });
    expect(eventsRows(h)).toHaveLength(5);
    expect(todayCell(h, 'T007', 'M')).toBe('ok T007');
    expect(h.alerts.list({ withDetail: true }).map((a) => a.code)).toContain('SYNC-004');
  });

  it('DEGRADED after repeated 5xx, board keeps working, recovers automatically', async () => {
    const h = await makeHarness();
    h.fake.failNext(503, 3);
    patch(h, 'T001', { status: 'READY' });
    for (let i = 0; i < 3; i++) {
      await h.engine.flushOnce();
      h.advance(h.engine.nextAttemptAt - h.clock.now);
    }
    expect(h.state.mode).toBe('DEGRADED');
    expect(h.alerts.list({ withDetail: false }).map((a) => a.code)).toContain('SYNC-002');
    // Board keeps accepting changes
    patch(h, 'T002', { status: 'READY' });
    expect(pendingCount(h.db)).toBe(2);
    expect(await h.engine.flushOnce()).toBe('ok');
    expect(h.state.mode).toBe('NORMAL');
    expect(h.alerts.hasOpen('SYNC-002')).toBe(false);
    expect(todayCell(h, 'T002', 'F')).toBe('READY');
  });

  it('SYNC-001 when pending events are older than 60 s', async () => {
    const h = await makeHarness();
    h.fake.failNext(429, 10);
    patch(h, 'T001', { status: 'READY' });
    await h.engine.flushOnce();
    h.advance(61_000);
    await h.engine.flushOnce();
    expect(h.alerts.hasOpen('SYNC-001')).toBe(true);
    expect(h.engine.syncStatus().state).toBe('delayed');
  });
});

describe('row positions', () => {
  it('detects moved rows before writing (SYNC-008) and never writes by a stale row number', async () => {
    const h = await makeHarness();
    const before = rowOf(h, 'T005');
    h.fake.humanInsertRow(IDS.board, 'Today', 6);
    h.advance(61_000);
    patch(h, 'T005', { notes: 'after move' });
    await h.engine.flushOnce();
    expect(rowOf(h, 'T005')).toBe(before + 1);
    expect(todayCell(h, 'T005', 'M')).toBe('after move');
    expect(h.engine.rowMap.get('T005')).toBe(before + 1);
  });
});

describe('manual edits (reader)', () => {
  it('accepts a manual edit with source=SHEET and pushes it', async () => {
    const h = await makeHarness();
    const seen: unknown[] = [];
    h.bus.subscribe((e) => seen.push(e.type));
    h.fake.humanEdit(IDS.board, 'Today', `G${rowOf(h, 'T004')}`, 'LD-777');
    await h.engine.readOnce();
    expect(h.state.rows.get('T004')?.load).not.toBe('LD-777');
    h.fake.humanEdit(IDS.board, 'Today', `S${rowOf(h, 'T004')}`, 'TR-777');
    h.fake.humanEdit(IDS.board, 'Today', `U${rowOf(h, 'T004')}`, 500);
    await h.engine.readOnce();
    expect(h.state.rows.get('T004')?.loaded_miles ?? null).toBeNull();
    h.fake.humanEdit(IDS.board, 'Today', `T${rowOf(h, 'T004')}`, 0);
    await h.engine.readOnce();
    expect(h.state.rows.get('T004')?.loaded_miles ?? null).toBeNull();
    h.fake.humanEdit(IDS.board, 'Today', `T${rowOf(h, 'T004')}`, 15);
    await h.engine.readOnce();
    const row = h.state.rows.get('T004');
    expect(row).toMatchObject({
      load: 'LD-777',
      trailer_id: 'TR-777',
      deadhead_miles: 15,
      loaded_miles: 500,
    });
    expect(row?.version).toBe(1);
    expect(row?.updated_by).toBe('sheet');
    expect(seen).toContain('truck.updated');
    await h.engine.flushOnce();
    const ev = eventsRows(h);
    expect(ev).toHaveLength(4);
    expect(ev[0]?.[10]).toBe('SHEET');
    expect(todayCell(h, 'T004', 'P')).toBe(1);
  });

  it('Sheet wins over a pending board change of the same cell (SYNC-006)', async () => {
    const h = await makeHarness();
    patch(h, 'T001', { notes: 'from board' });
    h.fake.humanEdit(IDS.board, 'Today', `M${rowOf(h, 'T001')}`, 'from sheet');
    await h.engine.readOnce();
    expect(h.state.rows.get('T001')?.notes).toBe('from sheet');
    expect(outboxStatuses(h).superseded).toBe(1);
    await h.engine.flushOnce();
    expect(todayCell(h, 'T001', 'M')).toBe('from sheet');
  });

  it('a pending board change is not mistaken for a manual edit', async () => {
    const h = await makeHarness();
    patch(h, 'T001', { notes: 'pending' });
    await h.engine.readOnce();
    expect(h.state.rows.get('T001')?.notes).toBe('pending');
    expect(outboxStatuses(h)).toEqual({ pending: 1 });
  });

  it('formula/hyperlink typed in the Sheet is stored and rewritten as plain text', async () => {
    const h = await makeHarness();
    const r = rowOf(h, 'T002');
    h.fake.humanEdit(IDS.board, 'Today', `M${r}`, '=HYPERLINK("http://x.example","click")');
    await h.engine.readOnce();
    expect(h.state.rows.get('T002')?.notes).toBe('=HYPERLINK("http://x.example","click")');
    await h.engine.flushOnce();
    expect(h.fake.peekSheet(IDS.board, 'Today')?.rows[r - 1]?.[12]?.f).toBeUndefined();
  });

  it('rejects invalid rows (SYNC-007): unknown status, duplicate key, unknown truck', async () => {
    const h = await makeHarness();
    h.fake.humanEdit(IDS.board, 'Today', `F${rowOf(h, 'T001')}`, 'FLYING');
    h.fake.humanEdit(IDS.board, 'Today', 'A60', 'T999');
    h.fake.humanEdit(IDS.board, 'Today', 'F60', 'READY');
    await h.engine.readOnce();
    expect(h.state.rows.get('T001')?.status).toBe('RE-UPDATE');
    expect(h.state.rows.has('T999')).toBe(false);
    expect(
      h.alerts.list({ withDetail: true }).filter((a) => a.code === 'SYNC-007').length,
    ).toBeGreaterThanOrEqual(2);
  });

  it('invalid amount typed in Total is ignored with SYNC-007', async () => {
    const h = await makeHarness();
    h.fake.humanEdit(IDS.board, 'Today', `K${rowOf(h, 'T001')}`, 'lots');
    await h.engine.readOnce();
    expect(h.state.rows.get('T001')?.total).toBeNull();
    expect(h.alerts.hasOpen('SYNC-007')).toBe(true);
  });
});

describe('SHEET mode', () => {
  it('stops the writer, makes the board read-only, ingests edits, resumes after NORMAL', async () => {
    const h = await makeHarness();
    h.fake.calls = [];
    patch(h, 'T001', { notes: 'queued' });
    h.fake.humanEdit(IDS.board, 'Settings', 'B2', 'SHEET');
    await h.engine.readOnce();
    expect(h.state.mode).toBe('SHEET');
    expect(await h.engine.flushOnce()).toBe('disabled');
    expect(() => patch(h, 'T002', { status: 'READY' })).toThrow(/read-only/);
    h.fake.humanEdit(IDS.board, 'Today', `F${rowOf(h, 'T006')}`, 'AT THE PU');
    await h.engine.readOnce();
    expect(h.state.rows.get('T006')?.status).toBe('AT THE PU');
    expect(h.fake.calls.filter((c) => c.type === 'write')).toHaveLength(0);

    h.fake.humanEdit(IDS.board, 'Settings', 'B2', 'NORMAL');
    await h.engine.readOnce();
    expect(h.state.mode).toBe('NORMAL');
    expect(await h.engine.flushOnce()).toBe('ok');
    expect(todayCell(h, 'T001', 'M')).toBe('queued');
    expect(todayCell(h, 'T006', 'F')).toBe('AT THE PU');
    expect(todayCell(h, 'T006', 'Q')).toBe('sheet');
  });
});

describe('restart', () => {
  it('with a non-empty outbox: pending changes survive and are written; the Sheet does not overwrite them', async () => {
    const file = tmpDbFile();
    const h = await makeHarness({ dbFile: file });
    patch(h, 'T001', { status: 'DISPATCHED', load: 'L-1', trailer_id: 'TR-1' });
    h.db.close();

    const db2 = openDb(file);
    const e2 = makeEngine(h.fake, db2, h.clock);
    expect(e2.engine.loadLocalState()).toBe(10);
    expect(await e2.engine.flushOnce()).toBe('disabled'); // not before the first read
    await e2.engine.readOnce();
    expect(e2.state.rows.get('T001')?.status).toBe('DISPATCHED');
    expect(await e2.engine.flushOnce()).toBe('ok');
    expect(todayCell(h, 'T001', 'F')).toBe('DISPATCHED');
    expect(eventsRows(h)).toHaveLength(3);
  });

  it('with lost SQLite: the Sheet is the full truth', async () => {
    const h = await makeHarness();
    patch(h, 'T001', { status: 'ENROUTE', total: 1100 });
    await h.engine.flushOnce();
    h.fake.humanEdit(IDS.board, 'Today', `M${rowOf(h, 'T002')}`, 'typed while down');

    const fresh = makeEngine(h.fake, openDb(':memory:'), h.clock);
    expect(fresh.engine.loadLocalState()).toBe(0);
    await fresh.engine.readOnce();
    expect(fresh.state.rows.size).toBe(10);
    expect(fresh.state.rows.get('T001')).toMatchObject({
      status: 'ENROUTE',
      total: 1100,
      version: 1,
    });
    expect(fresh.state.rows.get('T002')?.notes).toBe('typed while down');
    expect(fresh.state.rows.get('T003')?.driver).toBe('Driver 3 & Team Mate');
  });
});

describe('write budget', () => {
  it('never exceeds 30 write calls per minute, even with a constant stream of edits', async () => {
    const h = await makeHarness();
    h.fake.calls = [];
    const trucks = ['T001', 'T002', 'T003', 'T004', 'T005', 'T006', 'T007', 'T008'];
    for (let tick = 0; tick < 150; tick++) {
      // an edit every 2 s and a flush every 2 s for 5 minutes, with some 400s for bisect load
      patch(h, trucks[tick % trucks.length] as string, { notes: `n${tick}` });
      if (tick % 25 === 0) patch(h, 'T001', { notes: `BAD${tick}` });
      await h.engine.flushOnce();
      h.advance(2_000);
    }
    h.fake.rejectBatchWhen((r) => JSON.stringify(r).includes('BAD'));
    for (let tick = 0; tick < 60; tick++) {
      patch(h, 'T002', { notes: `BAD again ${tick}` });
      await h.engine.flushOnce();
      h.advance(1_000);
    }
    expect(h.fake.maxWritesInAnyMinute()).toBeLessThanOrEqual(30);
  });

  it('dispatch users cannot edit other groups (sanity of the write path)', async () => {
    const h = await makeHarness();
    expect(() => patch(h, 'T005', { status: 'READY' }, DISP1)).toThrow();
    expect(() => patch(h, 'T001', { status: 'READY' }, DISP1)).not.toThrow();
  });
});
