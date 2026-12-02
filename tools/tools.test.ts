import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { computeCounters } from '@jm/shared';
import { FakeSheets } from '../apps/server/src/sheets/fake.js';
import { BOARD_TAB_ORDER, HEADERS } from '../apps/server/src/sheets/layout.js';
import {
  isOlderHeader,
  setupBoard,
  setupLogs,
  setupUsers,
} from '../apps/server/src/setup/setup.js';
import { verifyPassword } from '../apps/server/src/auth/passwords.js';
import { parseOriginalSheet } from './migrate/parse.js';
import { migrate } from './migrate/core.js';
import { setSheetMode } from './sheet-mode/core.js';
import { createAdmin } from './create-admin/core.js';

const B = 'board-0000000001';
const U = 'users-000000001';
const L = 'logs-0000000001';
const OPTS = {
  dryRun: false,
  reset: false,
  ownerEmail: 'owner@example.com',
  serviceEmail: 'sa@example.iam.gserviceaccount.com',
};

async function fresh() {
  const fake = new FakeSheets([B, U, L]);
  const lines: string[] = [];
  return { fake, lines, out: (l: string) => lines.push(l) };
}

/** A synthetic export in the shape the parser expects (the real file was not available). */
function sampleExport(): string {
  const mix: [string, number][] = [
    ['READY', 3],
    ['RESERVED', 3],
    ['DISPATCHED', 6],
    ['ENROUTE', 17],
    ['AT THE DEL', 1],
    ['COVERED', 1],
    ['SHOP', 5],
    ['HOME', 17],
    ['REST', 1],
    ['TRUCK ISSUE', 1],
  ];
  const statuses = mix.flatMap(([s, n]) => Array.from({ length: n }, () => s));
  const names = ['MAGNUS', 'FRANK', 'THEO', 'BOB/GEORGE', 'JOHN', 'DAVE', 'SHAWN'];
  const out: string[] = ['Today', 'Joshua Meuzelaar LLC | MC 1031523', '+----+'];
  out.push(
    '| q | Driver | Unit | EQ | Phone Number | Status | Load | ETA | Origin | Destination | Total | Plan Reach | Notes | Dispatch | O |',
  );
  let n = 0;
  names.forEach((g, gi) => {
    out.push(`| Main Disp: ${g}   Main Upd: DAVE/Oqiljon   Afterhours: Avazbek |`);
    for (let k = 0; k < 8 && n < statuses.length; k++, n++) {
      const team = n % 9 === 0 ? ' & Partner ' + n : '';
      out.push(
        `| W | Driver ${n}${team} | #${['01', '04', '7748', '1212'][n % 4]} | V | (630) 270-${String(6400 + n)} | ${statuses[n]} | 123 |  | Chicago, IL | Dallas, TX | $1,100.00 | | note | ${gi + 1} | |`,
      );
    }
  });
  out.push('| UPCOMING |');
  out.push('| | New Guy | 900 | V | | UPCOMING | | | | | | | | | |');
  out.push('| | Other New | 901 | R | | | | | | | | | | | |');
  out.push('Total', '| ignored | table |');
  return out.join('\n');
}

describe('setup-sheets', () => {
  it('creates all tabs in order, seeds, hides technical tabs and protects', async () => {
    const { fake, out } = await fresh();
    await setupBoard(fake, B, OPTS, out);
    expect(fake.tabTitles(B)).toEqual([...BOARD_TAB_ORDER]);
    expect(fake.peek(B, "'Statuses'!A2:A18").map((r) => r[0])).toHaveLength(17);
    expect(fake.peek(B, "'Dispatchers'!B2:B8").map((r) => r[0])).toEqual([
      'MAGNUS',
      'FRANK',
      'THEO',
      'BOB/GEORGE',
      'JOHN',
      'DAVE',
      'SHAWN',
    ]);
    expect(fake.peek(B, "'Settings'!A2:B10").find((r) => r[0] === 'plan_reach')?.[1]).toBe('8000');
    expect(fake.peekSheet(B, 'Trucks')?.hidden).toBe(true);
    expect(fake.peekSheet(B, 'Today')?.hidden).toBe(false);
    const today = fake.peekSheet(B, 'Today');
    // Original sheet layout: A is the visible teal strip; key and sync columns O..R hidden.
    expect([14, 15, 16, 17].every((c) => today?.hiddenCols.has(c))).toBe(true);
    expect(today?.hiddenCols.has(0)).toBe(false);
    // One color rule per status that has a color in the original dropdown (15 of 17).
    expect(today?.conditionalFormats).toHaveLength(15);
    expect(today?.protectedRanges.filter((p) => p.warningOnly)).toHaveLength(2);
    expect(today?.protectedRanges.filter((p) => !p.warningOnly).length).toBeGreaterThanOrEqual(5);
    expect(fake.peekSheet(B, 'Yesterday')?.protectedRanges).toHaveLength(1);
  });

  it('is idempotent: a second run keeps data and does not duplicate tabs, rules or protections', async () => {
    const { fake, out } = await fresh();
    await setupBoard(fake, B, OPTS, out);
    fake.humanEdit(B, 'Trucks', 'A2', 'T001');
    fake.humanEdit(B, 'Settings', 'B3', '9000');
    await setupBoard(fake, B, OPTS, out);
    expect(fake.tabTitles(B)).toEqual([...BOARD_TAB_ORDER]);
    expect(fake.peek(B, "'Trucks'!A2")[0]?.[0]).toBe('T001');
    expect(fake.peek(B, "'Settings'!B3")[0]?.[0]).toBe('9000');
    expect(fake.peekSheet(B, 'Today')?.conditionalFormats).toHaveLength(15);
    expect(fake.peekSheet(B, 'Today')?.protectedRanges.filter((p) => p.warningOnly)).toHaveLength(
      2,
    );
  });

  it('a re-run keeps the dispatcher title rows merged, as the server left them', async () => {
    const { fake, out } = await fresh();
    await setupBoard(fake, B, OPTS, out);
    fake.humanEdit(B, 'Today', 'B13', 'Main Disp:  MAGNUS     Main Upd:  DAVE');
    fake.humanEdit(B, 'Today', 'B14', 'Driver One');
    fake.humanEdit(B, 'Today', 'O14', 'T001');
    fake.humanEdit(B, 'Yesterday', 'B13', 'UPCOMING');
    await setupBoard(fake, B, OPTS, out);
    // B..N of the title row (0-based, end-exclusive); the truck row stays unmerged.
    expect(fake.peekSheet(B, 'Today')?.merges).toEqual([{ r0: 12, r1: 13, c0: 1, c1: 14 }]);
    expect(fake.peekSheet(B, 'Yesterday')?.merges).toEqual([{ r0: 12, r1: 13, c0: 1, c1: 14 }]);
  });

  it('changes nothing while Today is still in the earlier layout (keys in A, trucks from row 5)', async () => {
    const { fake, out } = await fresh();
    await setupBoard(fake, B, OPTS, out);
    fake.humanEdit(B, 'Today', 'A12', 'T008');
    fake.humanEdit(B, 'Today', 'B12', 'Driver Eight');
    const writes = fake.calls.filter((c) => c.type === 'write').length;
    await expect(setupBoard(fake, B, OPTS, out)).rejects.toThrow(/earlier layout/);
    expect(fake.calls.filter((c) => c.type === 'write')).toHaveLength(writes);
    expect(fake.peek(B, "'Today'!A12:B12")).toEqual([['T008', 'Driver Eight']]);
  });

  it('leaves a Yesterday in the earlier layout as it is (the server re-renders it)', async () => {
    const { fake, lines, out } = await fresh();
    await setupBoard(fake, B, OPTS, out);
    fake.humanEdit(B, 'Yesterday', 'A12', 'T008');
    fake.humanEdit(B, 'Yesterday', 'B12', 'Driver Eight');
    await setupBoard(fake, B, OPTS, out);
    expect(fake.peek(B, "'Yesterday'!A12:B12")).toEqual([['T008', 'Driver Eight']]);
    expect(lines.some((l) => l.startsWith('Yesterday: still in the earlier layout'))).toBe(true);
  });

  it('with a "Today style" tab the look is pasted from it (dropdowns and their colors)', async () => {
    const { fake, out } = await fresh();
    await setupBoard(fake, B, OPTS, out);
    await fake.spreadsheets.batchUpdate({
      spreadsheetId: B,
      requestBody: { requests: [{ addSheet: { properties: { title: 'Today style' } } }] },
    });
    fake.humanEdit(B, 'Today', 'B13', 'Main Disp:  MAGNUS     Main Upd:  DAVE');
    fake.humanEdit(B, 'Today', 'B14', 'Driver One');
    fake.humanEdit(B, 'Today', 'O14', 'T001');
    // The fake logs every dropdown request; the first run (no style tab) made the API's own.
    const apiRules = () =>
      ((fake.peekSheet(B, 'Today')?.dataValidation ?? []) as { rule?: unknown }[]).filter(
        (v) => v.rule,
      ).length;
    const rulesBefore = apiRules();
    expect(rulesBefore).toBeGreaterThan(0);
    await setupBoard(fake, B, OPTS, out);
    const today = fake.peekSheet(B, 'Today');
    const style = fake.peekSheet(B, 'Today style');
    const pastes = (today?.pastes ?? []).map(
      (p) =>
        `${p.from === style?.sheetId ? 'style' : p.from} ${p.fromRows.join('-')} > ${p.rows.join('-')} ${p.type}`,
    );
    // Rows 1-12 as they are, the truck row on every row below, the dispatcher row on the title
    // row; each as formats and then dropdowns (a format paste carries no dropdown).
    for (const [from, to] of [
      ['0-12', '0-12'],
      ['13-14', '12-400'],
      ['12-13', '12-13'],
    ])
      for (const type of ['PASTE_FORMAT', 'PASTE_DATA_VALIDATION'])
        expect(pastes).toContain(`style ${from} > ${to} ${type}`);
    expect(today?.merges).toEqual([{ r0: 12, r1: 13, c0: 1, c1: 14 }]);
    // No hand-made color rules and no API dropdown: both come with the pasted dropdown.
    expect(today?.conditionalFormats).toHaveLength(0);
    expect(apiRules()).toBe(rulesBefore);
    expect(style?.protectedRanges.some((p) => p.description?.includes('Today style'))).toBe(true);
    // As in the original sheet, the status list starts at A1 (the dropdown reads A1:A20).
    expect(fake.peek(B, "'validation'!A1:A2")).toEqual([['RE-UPDATE'], ['LOAD ISSUE']]);
  });

  it('--dry-run writes nothing', async () => {
    const { fake, lines, out } = await fresh();
    await setupBoard(fake, B, { ...OPTS, dryRun: true }, out);
    await setupUsers(fake, U, { ...OPTS, dryRun: true }, out);
    expect(fake.calls.filter((c) => c.type === 'write')).toHaveLength(0);
    expect(lines.some((l) => l.includes('add tab "Today"'))).toBe(true);
  });

  it('--reset recreates the tabs', async () => {
    const { fake, out } = await fresh();
    await setupBoard(fake, B, OPTS, out);
    fake.humanEdit(B, 'Trucks', 'A2', 'T001');
    await setupBoard(fake, B, { ...OPTS, reset: true }, out);
    expect(fake.tabTitles(B)).toEqual([...BOARD_TAB_ORDER]);
    expect(fake.peek(B, "'Trucks'!A2:A")).toHaveLength(0);
  });

  it('Users and Logs headers', async () => {
    const { fake, out } = await fresh();
    await setupUsers(fake, U, OPTS, out);
    await setupLogs(fake, L, { ...OPTS, now: new Date('2026-11-12T12:00:00Z') }, out);
    expect(fake.peek(U, "'Users'!A1:J1")[0]?.[3]).toBe('password_hash');
    expect(fake.tabTitles(L)).toContain('Logs_2026-11');
  });

  it('upgrades the headers of an earlier release (new columns appended, data kept)', async () => {
    const { fake, lines, out } = await fresh();
    await setupBoard(fake, B, OPTS, out);
    await setupUsers(fake, U, OPTS, out);
    // Simulate sheets made by the first release: headers without the new columns.
    const oldUsers = HEADERS.Users.slice(0, 10);
    const oldGross = HEADERS.Gross_Daily.slice(0, 8);
    await fake.spreadsheets.values.batchUpdate({
      spreadsheetId: U,
      requestBody: {
        valueInputOption: 'RAW',
        data: [
          {
            range: "'Users'!A1:L2",
            values: [
              [...oldUsers, '', ''],
              ['U001', 'x'],
            ],
          },
        ],
      },
    });
    await fake.spreadsheets.values.batchUpdate({
      spreadsheetId: B,
      requestBody: {
        valueInputOption: 'RAW',
        data: [{ range: "'Gross_Daily'!A1:J1", values: [[...oldGross, '', '']] }],
      },
    });
    await setupUsers(fake, U, OPTS, out);
    await setupBoard(fake, B, OPTS, out);
    expect(fake.peek(U, "'Users'!A1:L1")[0]?.slice(10)).toEqual(['dispatcher_ids', 'read_only']);
    expect(fake.peek(U, "'Users'!A2:B2")[0]).toEqual(['U001', 'x']);
    expect(fake.peek(B, "'Gross_Daily'!A1:J1")[0]?.slice(8)).toEqual(['dispatcher_id', 'driver']);
    expect(lines.filter((l) => l.includes('header extended'))).toHaveLength(2);
    expect(isOlderHeader(['a', 'b'], ['a', 'b', 'c'])).toBe(true);
    expect(isOlderHeader(['a', 'x'], ['a', 'b', 'c'])).toBe(false);
    expect(isOlderHeader(['a', 'b', 'c'], ['a', 'b', 'c'])).toBe(false);
  });
});

describe('migrate', () => {
  it('parses the export, splits team drivers, normalizes units/phones, maps dispatchers', () => {
    const p = parseOriginalSheet(sampleExport());
    expect(p.problems).toEqual([]);
    expect(p.trucks).toHaveLength(57);
    const first = p.trucks[0];
    expect(first).toMatchObject({
      unit: '01',
      phone: '6302706400',
      dispatchNo: 1,
      groupName: 'MAGNUS',
    });
    expect(first?.driverNames).toEqual(['Driver 0', 'Partner 0']);
    expect(p.trucks.filter((t) => t.upcoming)).toHaveLength(2);
  });

  it('the sample gives the 6 Nov counters', () => {
    const p = parseOriginalSheet(sampleExport());
    expect(
      computeCounters(p.trucks.map((t) => ({ status: t.status || 'UPCOMING' }))),
    ).toMatchObject({
      ready: 3,
      reserved: 3,
      dispatched: 6,
      enroute: 17,
      shop: 5,
      reupdate: 0,
      home: 17,
      active: 31,
      total: 55,
    });
  });

  const real = join(process.cwd(), 'docs', 'original-sheet.txt');
  it.skipIf(!existsSync(real))(
    'the REAL 6 Nov export gives Ready 3, Reserved 3, Dispatched 6, Enroute 17, Shop 5, Reupdate 0, Home 17, Active 31, Total 55',
    () => {
      const p = parseOriginalSheet(readFileSync(real, 'utf8'));
      expect(
        computeCounters(p.trucks.map((t) => ({ status: t.status || 'UPCOMING' }))),
      ).toMatchObject({
        ready: 3,
        reserved: 3,
        dispatched: 6,
        enroute: 17,
        shop: 5,
        reupdate: 0,
        home: 17,
        active: 31,
        total: 55,
      });
    },
  );

  it('dry-run reports and writes nothing; real run writes only Trucks and Drivers; refuses a second run', async () => {
    const { fake, lines, out } = await fresh();
    await setupBoard(fake, B, OPTS, out);
    fake.calls = [];
    const parsed = parseOriginalSheet(sampleExport());
    await migrate(fake, B, parsed, { dryRun: true }, out);
    expect(fake.calls.filter((c) => c.type === 'write')).toHaveLength(0);
    expect(lines.some((l) => l.includes('Trucks: 57'))).toBe(true);
    await migrate(fake, B, parsed, { dryRun: false }, out);
    expect(fake.peek(B, "'Trucks'!A2:F")).toHaveLength(57);
    expect(fake.peek(B, "'Trucks'!A2:F")[0]).toEqual(['T001', '01', 'V', 'D1', 1, 'TRUE']);
    expect(fake.peek(B, "'Trucks'!A57:F58").map((r) => r[3])).toEqual(['', '']);
    expect(fake.peek(B, "'Drivers'!A2:E").length).toBeGreaterThan(57);
    expect(fake.peek(B, "'Today'!O13:O")).toHaveLength(0);
    await expect(migrate(fake, B, parsed, { dryRun: false }, out)).rejects.toThrow(
      /already contain data/,
    );
  });

  it('reports rows it cannot map', async () => {
    const text = sampleExport()
      .replace('Main Disp: FRANK', 'Main Disp: NOBODY')
      .replace(/\| 2 \| \|/g, '|  | |');
    const p = parseOriginalSheet(text);
    const { fake, lines, out } = await fresh();
    await setupBoard(fake, B, OPTS, out);
    await migrate(fake, B, p, { dryRun: true }, out);
    expect(lines.some((l) => l.startsWith('Could not map'))).toBe(true);
  });
});

describe('sheet-mode', () => {
  it('on: sets Settings.mode=SHEET and removes the warning protection; off restores it', async () => {
    const { fake, out } = await fresh();
    await setupBoard(fake, B, OPTS, out);
    const opts = {
      dryRun: false,
      ownerEmail: OPTS.ownerEmail,
      serviceEmail: OPTS.serviceEmail,
      actor: 'test',
    };
    await setSheetMode(fake, B, true, opts, out);
    expect(fake.peek(B, "'Settings'!A2:B2")[0]).toEqual(['mode', 'SHEET']);
    expect(fake.peekSheet(B, 'Today')?.protectedRanges.some((p) => p.warningOnly)).toBe(false);
    expect(fake.peekSheet(B, 'Today')?.protectedRanges.some((p) => !p.warningOnly)).toBe(true);
    await setSheetMode(fake, B, false, opts, out);
    expect(fake.peek(B, "'Settings'!A2:B2")[0]).toEqual(['mode', 'NORMAL']);
    expect(fake.peekSheet(B, 'Today')?.protectedRanges.filter((p) => p.warningOnly)).toHaveLength(
      2,
    );
  });

  it('--dry-run writes nothing', async () => {
    const { fake, out } = await fresh();
    await setupBoard(fake, B, OPTS, out);
    fake.calls = [];
    await setSheetMode(
      fake,
      B,
      true,
      { dryRun: true, ownerEmail: 'o@x.com', serviceEmail: 's@x.com', actor: 't' },
      out,
    );
    expect(fake.calls.filter((c) => c.type === 'write')).toHaveLength(0);
  });
});

describe('create-admin', () => {
  it('writes only the argon2id hash, refuses duplicates and short passwords', async () => {
    const { fake, out } = await fresh();
    await setupUsers(fake, U, OPTS, out);
    await createAdmin(fake, U, 'Owner', 'a-long-password-1', { dryRun: false });
    const rows = fake.peek(U, "'Users'!A1:J5");
    expect(rows[1]?.[1]).toBe('owner');
    expect(JSON.stringify(rows)).not.toContain('a-long-password-1');
    expect(await verifyPassword(String(rows[1]?.[3]), 'a-long-password-1')).toBe(true);
    await expect(
      createAdmin(fake, U, 'owner', 'a-long-password-1', { dryRun: false }),
    ).rejects.toThrow(/exists/);
    await expect(createAdmin(fake, U, 'other', 'short', { dryRun: false })).rejects.toThrow(/10/);
  });
});
