import { describe, expect, it } from 'vitest';
import { archiveNumber, archiveWeekOf, parseArchiveTab } from '../src/sync/archive-read.js';
import {
  buildArchiveRows,
  findTemplateRows,
  FIRST_ROW,
  sendable,
  type ArchiveGroupWeek,
} from '../src/sync/archive-write.js';
import { archiveWriteOn, TEAM_ARCHIVE_ORIGINAL } from '../src/config.js';

describe('Gross archive tabs', () => {
  it('finds the Monday of a weekly tab: the year in which its first day is a Monday', () => {
    expect(archiveWeekOf('23-Nov - 29-Nov', '2026-12-02')).toBe('2026-11-23');
    expect(archiveWeekOf('24-Nov - 30-Nov', '2026-12-02')).toBe('2025-11-24');
    expect(archiveWeekOf('29-Dec - 04-Jan', '2026-12-02')).toBe('2025-12-29'); // across New Year
    expect(archiveWeekOf('30-Nov - 06-Dec', '2026-12-02')).toBe('2026-11-30'); // started already
    expect(archiveWeekOf('07-Dec - 13-Dec', '2026-12-02')).toBe('2020-12-07'); // not this year yet
    expect(archiveWeekOf('Sheet2', '2026-12-02')).toBeNull();
    expect(archiveWeekOf('23-Nov - 30-Nov', '2026-12-02')).toBeNull(); // not a Monday-Sunday week
  });

  it('reads numbers as the team types them', () => {
    expect(archiveNumber('$5,875.00')).toBe(5875);
    expect(archiveNumber('-$800.00')).toBe(-800);
    expect(archiveNumber('2,415.00')).toBe(2415);
    expect(archiveNumber('594 mil')).toBe(594);
    expect(archiveNumber('1506 ')).toBe(1506);
    expect(archiveNumber('home')).toBeNull();
    expect(archiveNumber('')).toBeNull();
  });

  it('reads groups and three-row driver blocks; skips empty slots, summaries and totals', () => {
    const grid = [
      ['', 'See Gross Archive'],
      ['', 'Driver Name', 'Truck #', '23 November', '24 November', '25 November', '26 November'],
      ['', 'Joshua Meuzelaar LLC'],
      ['', 'Magnus'],
      // driver: amounts (one typed as text), then miles / statuses / text, then loads
      [
        '',
        ' ESPADAS  OSCAR ',
        '5696',
        '$1,000.00',
        '2200',
        '',
        '',
        '',
        '',
        '',
        'FALSE',
        '$1,000.00',
        '-$7,000.00',
      ],
      ['', '', '', '310.00', 'enroute ', 'No loads', 'load canceled'],
      ['', '', '', '10054896', '', 'C1'],
      // empty slot: no name
      ['', '', '', '', '', '', '', '', '', '', 'FALSE', '$0.00', '-$8,000.00'],
      ['', '', '', '', 'home'],
      ['', ''],
      ['', 'C@lc', '1', '1.00', '0.00'],
      ['', 'Bob & George', '0'],
      [
        '',
        'GREEN TEKEVION',
        '#005',
        '',
        '',
        '',
        '$950.00',
        '',
        '',
        '',
        'FALSE',
        '$950.00',
        '-$7,050.00',
      ],
      ['', '', '', 'Shop', 'Stuck', 'rest', '596 mil'],
      ['', '', '', '', '', '', '# 0924914'],
      ['', 'Total drivers', 'Daily gross ', '$1,000.00'],
      ['', '44', 'Daily actv trks', '9'],
    ];
    const w = parseArchiveTab('23-Nov - 29-Nov', grid, '2026-12-02');
    expect(w).toMatchObject({ week: '2026-11-23', plan: 8000, drivers: 2, amount: 4150 });
    const e = w?.entries ?? [];
    const day = (driver: string, d: string) =>
      e.find((x) => x.driver === driver && x.work_day === d);
    expect(day('ESPADAS OSCAR', '2026-11-23')).toMatchObject({
      group: 'Magnus',
      unit: '5696',
      amount: 1000,
      miles: 310,
      day_status: null,
      load_ref: '10054896',
    });
    // A day typed as text still counts (the sheet's own SUM would skip it).
    expect(day('ESPADAS OSCAR', '2026-11-24')).toMatchObject({
      amount: 2200,
      day_status: 'ENROUTE',
    });
    expect(day('ESPADAS OSCAR', '2026-11-25')).toMatchObject({
      amount: null,
      day_status: 'NO_LOAD',
      load_ref: 'C1',
    });
    expect(day('ESPADAS OSCAR', '2026-11-26')).toMatchObject({ note: 'load canceled' });
    expect(day('GREEN TEKEVION', '2026-11-23')).toMatchObject({
      group: 'Bob & George',
      unit: '005',
      day_status: 'SHOP',
    });
    expect(day('GREEN TEKEVION', '2026-11-26')).toMatchObject({
      amount: 950,
      miles: 596,
      load_ref: '# 0924914',
    });
    // Nothing from the empty slot, the summary rows or the totals.
    expect(new Set(e.map((x) => x.driver))).toEqual(new Set(['ESPADAS OSCAR', 'GREEN TEKEVION']));
  });

  it('reads the plan of the time (Total minus Plan Reach)', () => {
    const grid = [
      ['', ''],
      ['', 'Driver Name'],
      ['', 'Magnus'],
      [
        '',
        'SYKES BRENT',
        '1226',
        '',
        '',
        '',
        '$1,700.00',
        '',
        '',
        '',
        'FALSE',
        '$1,700.00',
        '-$5,300.00',
      ],
    ];
    expect(parseArchiveTab('06-Oct - 12-Oct', grid, '2026-12-02')?.plan).toBe(7000);
  });
});

describe('Gross archive tabs written by the board', () => {
  const groups: ArchiveGroupWeek[] = [
    {
      name: 'Magnus',
      drivers: [
        {
          driver: 'ESPADAS OSCAR',
          unit: '5696',
          amounts: [null, 2700, null, null, null, null, 1200.5],
          miles: ['home', 751, 'enroute', null, null, null, 300],
          loads: ['', '5160268', '5160268', '', '', '', 'L-2'],
        },
        {
          driver: 'GENE PAYAN',
          unit: '0480',
          amounts: [2200, null, null, null, null, null, null],
          miles: [296, 'Shop', 'No loads', null, null, null, null],
          loads: ['3771919', '', '', '', '', '', ''],
        },
      ],
    },
    {
      name: 'Bob & George',
      drivers: [
        {
          driver: 'MCKINNIE EUGENIA',
          unit: '7112',
          amounts: [null, 1050, null, null, null, null, null],
          miles: [null, 442, null, null, null, null, null],
          loads: ['', '2093516', '', '', '', '', ''],
        },
      ],
    },
  ];

  it('reads back as the same week with the team reader', () => {
    const { rows, layout } = buildArchiveRows(groups, 8000);
    // What Sheets shows: Total and Plan Reach computed, the checkbox as FALSE.
    const amountRows = new Set(layout.groups.flatMap((g) => g.slots));
    const shown = rows.map((row, i) =>
      row.map((v, c) => {
        const r0 = i + FIRST_ROW;
        if (amountRows.has(r0) && (c === 11 || c === 12)) {
          const total = row.slice(3, 10).reduce<number>((s, x) => s + (Number(x) || 0), 0);
          return c === 11 ? total : total - 8000;
        }
        if (v === false) return 'FALSE';
        return v !== null && typeof v === 'object' ? '' : (v ?? '');
      }),
    );
    const grid = [
      ['', 'See Gross Archive'],
      ['', 'Driver Name', 'Truck #'],
      ['', 'Joshua Meuzelaar LLC'],
      ...shown,
    ];
    const week = parseArchiveTab('30-Nov - 06-Dec', grid, '2026-12-10');
    expect(week).toMatchObject({ week: '2026-11-30', drivers: 3, plan: 8000, amount: 7150.5 });
    const e = (driver: string, day: string) =>
      week?.entries.find((x) => x.driver === driver && x.work_day === day);
    expect(e('ESPADAS OSCAR', '2026-12-01')).toMatchObject({
      group: 'Magnus',
      unit: '5696',
      amount: 2700,
      miles: 751,
      load_ref: '5160268',
    });
    expect(e('ESPADAS OSCAR', '2026-11-30')).toMatchObject({ amount: null, day_status: 'HOME' });
    expect(e('GENE PAYAN', '2026-12-01')).toMatchObject({ unit: '0480', day_status: 'SHOP' });
    expect(e('GENE PAYAN', '2026-12-02')).toMatchObject({ day_status: 'NO_LOAD' });
    expect(e('MCKINNIE EUGENIA', '2026-12-01')).toMatchObject({
      group: 'Bob & George',
      amount: 1050,
    });
    expect(findTemplateRows(grid)).toEqual({ group: 3, driver: 4, calc: 19, bottom: 37 });
  });

  it('keeps five slots per group so the summary fits, and its formulas point at its rows', () => {
    const { rows, layout } = buildArchiveRows(groups, 7000);
    expect(layout.groups.map((g) => [g.title, g.first, g.last, g.calc])).toEqual([
      [3, 4, 18, 19],
      [20, 21, 35, 36],
    ]);
    const cell = (r0: number, c: number) => rows[r0 - FIRST_ROW]?.[c];
    expect(cell(4, 12)).toEqual({ f: '=L5-7000' });
    expect(cell(5, 14)).toBe('Gross');
    expect(cell(8, 15)).toEqual({ f: '=SUM(N6,N9,N12,N15,N18)' }); // Total miles
    expect(cell(19, 3)).toEqual({
      f: '=SUMPRODUCT((MOD(ROW(D5:D19)-ROW(D4),3)=0)*(D5:D19<>"Home")*(D5:D19<>"Shop")*(D5:D19<>"")+(D5:D19="Tonu")+(D5:D19="No loads"))',
    });
    expect(cell(38, 3)).toEqual({ f: '=SUM(D20,D37)' }); // daily active trucks
    expect(layout.end).toBe(42);
  });

  it('finds the rows of the team template; refuses a tab without one', () => {
    expect(
      findTemplateRows([
        ['', 'See Gross Archive'],
        ['', 'Driver Name'],
      ]),
    ).toBeNull();
  });

  it('sends a copied color rule back with each color given once', () => {
    const green = { rgbColor: { green: 0.5 } };
    expect(
      sendable({
        booleanRule: {
          format: {
            backgroundColor: { green: 0.5 },
            backgroundColorStyle: green,
            textFormat: { bold: true, foregroundColor: {}, foregroundColorStyle: { rgbColor: {} } },
          },
        },
      }),
    ).toEqual({
      booleanRule: {
        format: {
          backgroundColorStyle: green,
          textFormat: { bold: true, foregroundColorStyle: { rgbColor: {} } },
        },
      },
    });
  });

  it("never writes into the team's original archive", () => {
    const on = { GROSS_ARCHIVE_WRITE: true, SHEET_GROSS_ARCHIVE_ID: 'copy-of-the-archive-1' };
    expect(archiveWriteOn(on)).toBe(true);
    expect(archiveWriteOn({ ...on, SHEET_GROSS_ARCHIVE_ID: TEAM_ARCHIVE_ORIGINAL })).toBe(false);
    expect(archiveWriteOn({ ...on, GROSS_ARCHIVE_WRITE: false })).toBe(false);
  });
});
