/**
 * Statuses of the Today tab on 6 Nov 2026.
 *
 * TEMPORARY: built from the expected counter values in the brief (section 6.3), because
 * docs/original-sheet.txt was not in the repo yet. When it is added, the migrate parser test
 * (tools/migrate) checks the same numbers against the real export.
 * 55 trucks + 3 UPCOMING.
 */
const rep = (status: string, n: number) => Array.from({ length: n }, () => status);

export const NOV6_STATUSES: string[] = [
  ...rep('READY', 3),
  ...rep('RESERVED', 3),
  ...rep('DISPATCHED', 6),
  ...rep('ENROUTE', 17),
  ...rep('AT THE DEL', 1),
  ...rep('COVERED', 1),
  ...rep('SHOP', 5),
  ...rep('HOME', 17),
  ...rep('REST', 1),
  ...rep('TRUCK ISSUE', 1),
  ...rep('UPCOMING', 3),
];
