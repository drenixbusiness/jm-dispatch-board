import { describe, expect, it } from 'vitest';
import { archiveNumber, archiveWeekOf, parseArchiveTab } from '../src/sync/archive-read.js';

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
