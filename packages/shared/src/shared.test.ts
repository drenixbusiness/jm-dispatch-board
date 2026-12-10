import { describe, expect, it } from 'vitest';
import {
  BOARD_ORDER,
  boardStatusRank,
  ERRORS,
  STATUSES,
  STATUS_COLORS,
  statusByHotkey,
  truckPatchSchema,
  uiText,
} from './index.js';

describe('status table', () => {
  it('has the 17 statuses in order with unique hotkeys', () => {
    expect(STATUSES).toHaveLength(17);
    expect(STATUSES.map((s) => s.sort_order)).toEqual([...Array(17).keys()].map((i) => i + 1));
    expect(new Set(STATUSES.map((s) => s.hotkey)).size).toBe(17);
    expect(statusByHotkey('q')?.code).toBe('HOME');
    expect(statusByHotkey('Y')?.code).toBe('UPCOMING');
    expect(statusByHotkey('p')).toBeUndefined();
  });

  it('orders the board list as the owner asked, every status once', () => {
    expect([...BOARD_ORDER].sort()).toEqual(STATUSES.map((s) => s.code).sort());
    const trucks = ['UPCOMING', 'NO ANSWER', 'STOP', 'HOME', 'REST', 'SHOP', 'TRUCK ISSUE']
      .concat(['LOAD ISSUE', 'AT THE DEL', 'ENROUTE', 'AT THE PU', 'DISPATCHED', 'COVERED'])
      .concat(['READY', 'RESERVED', 'HOLD FOR LOAD', 'RE-UPDATE', 'SOMETHING ELSE']);
    expect(trucks.sort((a, b) => boardStatusRank(a) - boardStatusRank(b))).toEqual([
      'RE-UPDATE',
      'RESERVED',
      'READY',
      'HOLD FOR LOAD',
      'COVERED',
      'DISPATCHED',
      'AT THE PU',
      'ENROUTE',
      'AT THE DEL',
      'LOAD ISSUE',
      'TRUCK ISSUE',
      'SHOP',
      'REST',
      'HOME',
      'STOP',
      'NO ANSWER',
      'UPCOMING',
      'SOMETHING ELSE',
    ]);
  });

  it('has colors for every status', () => {
    for (const s of STATUSES) expect(STATUS_COLORS[s.code]).toBeDefined();
  });
});

describe('error table', () => {
  it('has every code from section 6.7', () => {
    expect(Object.keys(ERRORS)).toHaveLength(34);
    for (const def of Object.values(ERRORS)) {
      expect(def.ui.length).toBeGreaterThan(0);
      expect(def.uz.length).toBeGreaterThan(0);
    }
  });
  it('fills placeholders', () => {
    expect(uiText('VAL-002', { max: 60 })).toBe('Text is too long (max 60 characters).');
    expect(uiText('SYS-001')).toBe('Something went wrong. Try again shortly.');
  });
});

describe('patch schema', () => {
  const base = { request_id: '7f1b6c0e-2a3b-4c5d-8e9f-0a1b2c3d4e5f', expected_version: 3 };
  it('accepts a status change', () => {
    expect(truckPatchSchema.safeParse({ ...base, changes: { status: 'READY' } }).success).toBe(
      true,
    );
  });
  it('rejects unknown fields and empty changes', () => {
    expect(truckPatchSchema.safeParse({ ...base, changes: { driver: 'x' } }).success).toBe(false);
    expect(truckPatchSchema.safeParse({ ...base, changes: {} }).success).toBe(false);
  });
});
