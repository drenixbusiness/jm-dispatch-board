/** Seed values for the clean Board spreadsheet (brief 6.2). */
import { DEFAULT_SETTINGS, STATUSES, STATUS_COLORS } from '@jm/shared';
import type { CellValue } from '../sheets/client.js';

export const SEED_STATUSES: CellValue[][] = STATUSES.map((s) => [
  s.code,
  s.hotkey,
  STATUS_COLORS[s.code]?.color_name ?? '',
  s.group,
  s.sort_order,
  'TRUE',
]);

export const SEED_DISPATCHERS: CellValue[][] = [
  ['D1', 'MAGNUS', 'MAGNUS', 1, ''],
  ['D2', 'FRANK', 'FRANK', 2, ''],
  ['D3', 'THEO', 'THEO', 3, ''],
  ['D4', 'BOB/GEORGE', 'BOB/GEORGE', 4, ''],
  ['D5', 'JOHN', 'JOHN', 5, ''],
  ['D6', 'DAVE', 'DAVE', 6, ''],
  ['D7', 'SHAWN', 'SHAWN', 7, ''],
];

/** Times are filled later by Admin. */
export const SEED_SHIFTS: CellValue[][] = [
  ['S1', 'Update team', 'update', 'DAVE, Oqiljon', '', '', ''],
  ['S2', 'Afterhours team', 'afterhours', 'Avazbek, Nodirbek, Saidakbar', '', '', ''],
];

export function seedSettings(nowIso: string): CellValue[][] {
  return Object.entries(DEFAULT_SETTINGS).map(([k, v]) => [k, v, 'setup', nowIso]);
}
