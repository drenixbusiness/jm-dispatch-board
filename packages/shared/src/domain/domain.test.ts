import { describe, expect, it } from 'vitest';
import { ROLES, type Role } from '../enums.js';
import {
  addDays,
  businessDay,
  assignableRoles,
  can,
  canEditDriver,
  canEditSave,
  canEditTruckRow,
  canManageUser,
  canSeeGross,
  checkGrossEdit,
  checkTruckEdit,
  editableFields,
  archiveTabName,
  planResult,
  proratedPlan,
  cleanText,
  computeCounters,
  formatDayUS,
  formatMoney,
  formatPhone,
  formatTimeCT,
  mondayOf,
  nextBusinessDayStart,
  normalizePhone,
  normalizeUnit,
  parseEta,
  parseMoney,
  planReach,
  saveAmount,
  saveKind,
  splitDrivers,
  loadNumbers,
  validateTruckChanges,
  zonedToUtc,
  type Action,
} from './index.js';
import { NOV6_STATUSES } from './fixtures/nov6.js';

describe('counters', () => {
  it('match the real 6 Nov 2026 numbers', () => {
    expect(computeCounters(NOV6_STATUSES.map((status) => ({ status })))).toEqual({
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
  it('count HOLD FOR LOAD as active and UPCOMING not in total', () => {
    const c = computeCounters([
      { status: 'HOLD FOR LOAD' },
      { status: 'UPCOMING' },
      { status: 'REST' },
    ]);
    expect(c.active).toBe(1);
    expect(c.total).toBe(2);
  });
});

describe('normalizers', () => {
  it('clean text', () => {
    const odd =
      'a' +
      String.fromCharCode(0) +
      'b ' +
      String.fromCharCode(9) +
      String.fromCharCode(10) +
      '  c' +
      String.fromCharCode(8203);
    expect(cleanText('  ' + odd + ' ')).toBe('a b c');
  });
  it('phones', () => {
    expect(normalizePhone('(630) 270-6419')).toBe('6302706419');
    expect(normalizePhone('+1 630 270 6419')).toBe('6302706419');
    expect(formatPhone('6302706419')).toBe('(630) 270-6419');
    expect(formatPhone('12345')).toBe('12345');
  });
  it('units', () => {
    expect(normalizeUnit('#7748')).toBe('7748');
    expect(normalizeUnit(' # 01 ')).toBe('01');
  });
  it('money', () => {
    expect(parseMoney('$1,100.00')).toEqual({ ok: true, value: 1100 });
    expect(parseMoney('950.5')).toEqual({ ok: true, value: 950.5 });
    expect(parseMoney('-')).toEqual({ ok: true, value: null });
    expect(parseMoney('')).toEqual({ ok: true, value: null });
    expect(parseMoney(null)).toEqual({ ok: true, value: null });
    expect(parseMoney('12.345').ok).toBe(false);
    expect(parseMoney('abc').ok).toBe(false);
    expect(parseMoney('1,10').ok).toBe(false);
    expect(parseMoney(-5).ok).toBe(false);
    expect(formatMoney(1100)).toBe('$1,100.00');
    expect(formatMoney(null)).toBe('');
  });
  it('plan reach', () => {
    expect(planReach(9100, 8000)).toBe(1100);
    expect(planReach(null, 8000)).toBeNull();
  });
  it('team drivers', () => {
    expect(splitDrivers('John Smith & Mike Doe')).toEqual(['John Smith', 'Mike Doe']);
    expect(splitDrivers('A/B')).toEqual(['A', 'B']);
  });
});

describe('ETA parser', () => {
  // Thursday 5 Nov 2026, 3 PM Central (CST, UTC-6)
  const now = new Date('2026-11-05T21:00:00Z');
  it('"06 5 PM eta"', () => {
    expect(parseEta('06 5 PM eta', now)).toEqual({
      eta_utc: '2026-11-06T23:00:00.000Z',
      eta_stop: null,
      parsed: true,
    });
  });
  it('"del1 06 9 AM"', () => {
    expect(parseEta('del1 06 9 AM', now)).toEqual({
      eta_utc: '2026-11-06T15:00:00.000Z',
      eta_stop: 'del1',
      parsed: true,
    });
  });
  it('"sunday 11 PM"', () => {
    expect(parseEta('sunday 11 PM', now).eta_utc).toBe('2026-11-09T05:00:00.000Z');
  });
  it('"06 till 4:30 PM (3,5 hrs)"', () => {
    expect(parseEta('06 till 4:30 PM (3,5 hrs)', now).eta_utc).toBe('2026-11-06T22:30:00.000Z');
  });
  it('"last del 07 2 pm" and "pu1 14:00"', () => {
    expect(parseEta('last del 07 2 pm', now)).toMatchObject({ eta_stop: 'last del' });
    expect(parseEta('pu1 14:00', now)).toEqual({
      eta_utc: '2026-11-05T20:00:00.000Z',
      eta_stop: 'pu1',
      parsed: true,
    });
  });
  it('day of month picks the nearest month', () => {
    // On 30 Nov, "02 9 AM" means 2 Dec.
    const late = new Date('2026-11-30T18:00:00Z');
    expect(parseEta('02 9 AM', late).eta_utc).toBe('2026-12-02T15:00:00.000Z');
  });
  it('unparseable text is kept, not rejected', () => {
    expect(parseEta('waiting for broker', now)).toEqual({
      eta_utc: null,
      eta_stop: null,
      parsed: false,
    });
    expect(parseEta('', now).parsed).toBe(true);
  });
});

describe('time zone and DST', () => {
  it('business day changes at 00:00 Central', () => {
    expect(businessDay(new Date('2026-11-07T05:59:59Z'))).toBe('2026-11-06');
    expect(businessDay(new Date('2026-11-07T06:00:00Z'))).toBe('2026-11-07');
    // Summer (CDT, UTC-5)
    expect(businessDay(new Date('2026-07-01T04:59:00Z'))).toBe('2026-06-30');
    expect(businessDay(new Date('2026-07-01T05:00:00Z'))).toBe('2026-07-01');
  });
  it('fall back day (1 Nov 2026) has 25 hours', () => {
    const start = zonedToUtc(2026, 11, 1, 0, 0);
    const next = nextBusinessDayStart(new Date(start.getTime() + 1000));
    expect(start.toISOString()).toBe('2026-11-01T05:00:00.000Z');
    expect(next.toISOString()).toBe('2026-11-02T06:00:00.000Z');
    expect((next.getTime() - start.getTime()) / 3600_000).toBe(25);
  });
  it('spring forward day (8 Mar 2026) has 23 hours and the gap moves forward', () => {
    const start = zonedToUtc(2026, 3, 8, 0, 0);
    const next = zonedToUtc(2026, 3, 9, 0, 0);
    expect((next.getTime() - start.getTime()) / 3600_000).toBe(23);
    expect(zonedToUtc(2026, 3, 8, 2, 30).toISOString()).toBe('2026-03-08T08:30:00.000Z');
  });
  it('fall back overlap uses the first 1:30 AM', () => {
    expect(zonedToUtc(2026, 11, 1, 1, 30).toISOString()).toBe('2026-11-01T06:30:00.000Z');
  });
  it('calendar helpers', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(mondayOf('2026-11-08')).toBe('2026-11-02'); // Sunday -> previous Monday
    expect(mondayOf('2026-11-02')).toBe('2026-11-02');
    expect(formatDayUS('2026-11-06')).toBe('11/06/2026');
    expect(formatTimeCT('2026-11-06T21:45:00Z')).toBe('3:45 PM CT');
  });
});

describe('Gross visibility and the user hierarchy (owner, 2026-12-03)', () => {
  it('dispatch sees own group only; update and afterhours see none; admin, ceo see all', () => {
    const d = { role: 'dispatch' as const, dispatcher_id: 'D1' };
    expect(canSeeGross(d, 'D1')).toBe(true);
    expect(canSeeGross(d, 'D2')).toBe(false);
    expect(canSeeGross(d, null)).toBe(false);
    expect(canSeeGross({ role: 'dispatch', dispatcher_id: null }, null)).toBe(false);
    expect(canSeeGross({ role: 'update', dispatcher_id: null }, 'D1')).toBe(false);
    expect(canSeeGross({ role: 'afterhours', dispatcher_id: null }, 'D1')).toBe(false);
    for (const role of ['admin', 'ceo'] as const)
      expect(canSeeGross({ role, dispatcher_id: null }, 'D2')).toBe(true);
  });
  it('admin is the top role: a CEO cannot touch admins nor make them', () => {
    expect(canManageUser('admin', 'admin')).toBe(true);
    expect(canManageUser('admin', 'ceo')).toBe(true);
    expect(canManageUser('ceo', 'admin')).toBe(false);
    expect(canManageUser('ceo', 'ceo')).toBe(true);
    expect(canManageUser('ceo', 'dispatch')).toBe(true);
    expect(canManageUser('dispatch', 'update')).toBe(false);
    expect(assignableRoles('admin')).toContain('admin');
    expect(assignableRoles('ceo')).not.toContain('admin');
    expect(assignableRoles('ceo')).toContain('ceo');
    expect(assignableRoles('update')).toEqual([]);
  });
});

describe('permission matrix (every cell of 6.6)', () => {
  const Y = true;
  const N = false;
  // dispatch, update, afterhours, admin, ceo
  const expected: Record<Action, boolean[]> = {
    'board.view': [Y, Y, Y, Y, Y],
    'board.upcoming': [N, N, N, Y, Y],
    'yesterday.view': [Y, Y, Y, Y, Y],
    'truck.editWorking': [Y, Y, Y, Y, Y],
    'truck.editIdentity': [N, N, N, Y, Y],
    'truck.manage': [N, N, N, Y, Y],
    'yesterday.edit': [N, N, N, N, N],
    'gross.view': [Y, N, N, Y, Y],
    'gross.edit': [Y, N, N, Y, Y],
    'gross.history': [N, N, N, Y, Y],
    'loads.view': [N, N, N, Y, Y],
    'ceo.dashboard': [N, N, N, Y, Y],
    'admin.metrics': [N, N, N, Y, N],
    'ref.manage': [N, N, N, Y, Y],
    'drivers.edit': [Y, Y, N, Y, Y],
    'save.view': [Y, N, N, Y, Y],
    'save.edit': [Y, N, N, Y, Y],
    'users.manage': [N, N, N, Y, Y],
    'mode.switch': [N, N, N, Y, Y],
    'admin.details': [N, N, N, Y, N],
  };
  for (const [action, row] of Object.entries(expected) as [Action, boolean[]][]) {
    ROLES.forEach((role, i) => {
      it(`${role} ${action} = ${row[i]}`, () => expect(can(role, action)).toBe(row[i]));
    });
  }

  const own = { dispatcher_id: 'D1', status: 'READY' };
  const other = { dispatcher_id: 'D2', status: 'READY' };
  const upcoming = { dispatcher_id: null, status: 'UPCOMING' };
  const actor = (role: Role, d: string | null = null, ids: string[] = []) => ({
    role,
    dispatcher_id: d,
    dispatcher_ids: ids,
  });

  it('dispatch edits working fields of own group only', () => {
    expect(checkTruckEdit(actor('dispatch', 'D1'), own, ['status'])).toBeNull();
    expect(checkTruckEdit(actor('dispatch', 'D1'), other, ['status'])).toBe('PERM-002');
    expect(checkTruckEdit(actor('dispatch', 'D1'), upcoming, ['notes'])).toBe('PERM-002');
    expect(checkTruckEdit(actor('dispatch', 'D1'), own, ['status'], 'UPCOMING')).toBe('PERM-001');
    expect(checkTruckEdit(actor('dispatch', null), own, ['status'])).toBe('PERM-002');
  });
  it('update edits Status, ETA, Notes of assigned groups only', () => {
    const u = actor('update', null, ['D1', 'D3']);
    expect(checkTruckEdit(u, own, ['status', 'eta_raw', 'notes'])).toBeNull();
    expect(checkTruckEdit(u, own, ['load'])).toBe('PERM-001');
    expect(checkTruckEdit(u, own, ['total'])).toBe('PERM-001');
    expect(checkTruckEdit(u, other, ['notes'])).toBe('PERM-002');
    expect(checkTruckEdit(u, upcoming, ['notes'])).toBe('PERM-002');
    expect(checkTruckEdit(u, own, ['status'], 'UPCOMING')).toBe('PERM-001');
    expect(checkTruckEdit(actor('update'), own, ['notes'])).toBe('PERM-002');
    expect(editableFields(u)).toEqual(['status', 'eta_raw', 'notes']);
  });
  it('drivers: dispatch own group, update assigned groups, admin/ceo all, afterhours none', () => {
    expect(canEditDriver(actor('dispatch', 'D1'), 'D1')).toBe(true);
    expect(canEditDriver(actor('dispatch', 'D1'), 'D2')).toBe(false);
    expect(canEditDriver(actor('dispatch', 'D1'), null)).toBe(false);
    expect(canEditDriver(actor('update', null, ['D1', 'D3']), 'D3')).toBe(true);
    expect(canEditDriver(actor('update', null, ['D1', 'D3']), 'D2')).toBe(false);
    expect(canEditDriver(actor('afterhours'), 'D1')).toBe(false);
    expect(canEditDriver(actor('ceo'), null)).toBe(true);
    expect(canEditDriver(actor('admin'), 'D2')).toBe(true);
    expect(canEditDriver({ ...actor('dispatch', 'D1'), read_only: true }, 'D1')).toBe(false);
  });
  it('Save board: a dispatcher changes own group only; admin and CEO any; Saved or Added', () => {
    expect(canEditSave(actor('dispatch', 'D1'), 'D1')).toBe(true);
    expect(canEditSave(actor('dispatch', 'D1'), 'D2')).toBe(false);
    expect(canEditSave(actor('dispatch', null), null)).toBe(false);
    expect(canEditSave(actor('update', null, ['D1']), 'D1')).toBe(false);
    expect(canEditSave(actor('ceo'), 'D2')).toBe(true);
    expect(canEditSave({ ...actor('dispatch', 'D1'), read_only: true }, 'D1')).toBe(false);
    expect(saveAmount(1200, 1150)).toBe(50);
    expect(saveAmount(1022, 1090)).toBe(-68);
    expect(saveAmount(0.3, 0.1)).toBe(0.2);
    expect(saveKind(50)).toBe('Saved');
    expect(saveKind(0)).toBe('Saved');
    expect(saveKind(-68)).toBe('Added');
  });
  it('a read-only account changes nothing', () => {
    for (const r of ROLES) {
      const a = { ...actor(r, 'D1', ['D1']), read_only: true };
      expect(checkTruckEdit(a, own, ['notes'])).toBe('PERM-004');
      expect(canEditTruckRow(a, own)).toBe(false);
      expect(checkGrossEdit(a, 'D1', '2026-11-10', '2026-11-09')).toBe('PERM-004');
    }
  });
  it('gross: dispatch own group in the current week; admin/ceo any; others none', () => {
    const mon = '2026-11-09';
    expect(checkGrossEdit(actor('dispatch', 'D1'), 'D1', '2026-11-12', mon)).toBeNull();
    expect(checkGrossEdit(actor('dispatch', 'D1'), 'D2', '2026-11-12', mon)).toBe('PERM-002');
    expect(checkGrossEdit(actor('dispatch', 'D1'), null, '2026-11-12', mon)).toBe('PERM-002');
    expect(checkGrossEdit(actor('dispatch', 'D1'), 'D1', '2026-11-08', mon)).toBe('PERM-005');
    for (const r of ['admin', 'ceo'] as const)
      expect(checkGrossEdit(actor(r), 'D2', '2026-10-01', mon)).toBeNull();
    for (const r of ['update', 'afterhours'] as const)
      expect(checkGrossEdit(actor(r, null, ['D1']), 'D1', '2026-11-12', mon)).toBe('PERM-003');
  });
  it('afterhours edits assigned rows while admin and CEO can also edit Upcoming', () => {
    for (const r of ['afterhours', 'admin', 'ceo'] as const) {
      expect(checkTruckEdit(actor(r), other, ['load', 'notes'])).toBeNull();
    }
    for (const r of ['admin', 'ceo'] as const) {
      expect(checkTruckEdit(actor(r), upcoming, ['notes'])).toBeNull();
      expect(checkTruckEdit(actor(r), other, ['status'], 'UPCOMING')).toBeNull();
    }
    expect(checkTruckEdit(actor('afterhours'), upcoming, ['notes'])).toBe('PERM-002');
    expect(checkTruckEdit(actor('afterhours'), other, ['status'], 'UPCOMING')).toBe('PERM-001');
    // the Total is the week's Gross: afterhours (no Gross) cannot change it
    for (const r of ['admin', 'ceo'] as const)
      expect(checkTruckEdit(actor(r), other, ['total'])).toBeNull();
    expect(checkTruckEdit(actor('afterhours'), other, ['total'])).toBe('PERM-001');
  });
  it('identity fields are never editable through the state route', () => {
    for (const r of ROLES) expect(checkTruckEdit(actor(r, 'D1'), own, ['driver'])).toBe('PERM-001');
  });
});

describe('loadNumbers', () => {
  it('finds the load numbers the team types around and between', () => {
    expect(loadNumbers('# 0927028')).toEqual(['0927028']);
    expect(loadNumbers('/0115239')).toEqual(['0115239']);
    expect(loadNumbers('5150661 / 5170818')).toEqual(['5150661', '5170818']);
    expect(loadNumbers('5179830 // 5179834')).toEqual(['5179830', '5179834']);
    expect(loadNumbers('5177570')).toEqual(['5177570']);
    expect(loadNumbers('LD-4400012, 4400012')).toEqual(['LD-4400012', '4400012']);
    // short numbers and words are not load numbers
    expect(loadNumbers('LD/12 & 3')).toEqual([]);
    expect(loadNumbers('TONU')).toEqual([]);
  });
});

describe('validateTruckChanges', () => {
  it('returns exact codes', () => {
    expect(validateTruckChanges({ status: 'FLYING' })).toMatchObject({
      ok: false,
      code: 'VAL-001',
    });
    expect(validateTruckChanges({ load: 'x'.repeat(61) })).toMatchObject({
      ok: false,
      code: 'VAL-002',
      max: 60,
    });
    expect(validateTruckChanges({ total: '12,3' })).toMatchObject({ ok: false, code: 'VAL-003' });
  });
  it('normalizes and warns on free ETA text', () => {
    const r = validateTruckChanges({ status: ' ready ', eta_raw: 'after lunch', notes: ' a   b ' });
    expect(r).toMatchObject({
      ok: true,
      value: { status: 'READY', eta_raw: 'after lunch', eta_utc: null, notes: 'a b' },
      warnings: ['WARN-001'],
    });
  });
  it('a formula-looking text stays plain text', () => {
    const r = validateTruckChanges({ notes: '=HYPERLINK("http://x","y")' });
    expect(r).toMatchObject({ ok: true, value: { notes: '=HYPERLINK("http://x","y")' } });
  });
});

describe('plan and archive helpers', () => {
  it('plan result bands', () => {
    expect(planResult(7999.99, 8000)).toBe('below');
    expect(planResult(8000, 8000)).toBe('met');
    expect(planResult(8799.99, 8000)).toBe('met');
    expect(planResult(8800, 8000)).toBe('above');
  });
  it('prorated plan', () => {
    expect(proratedPlan(8000, 7)).toBe(8000);
    expect(proratedPlan(8000, 30)).toBe(34285.71);
  });
  it('archive tab name is Monday - Sunday, as the team names its tabs', () => {
    expect(archiveTabName('2026-11-30')).toBe('30-Nov - 06-Dec');
    expect(archiveTabName('2026-11-02')).toBe('02-Nov - 08-Nov');
    expect(archiveTabName('2026-12-28')).toBe('28-Dec - 03-Jan');
  });
});
