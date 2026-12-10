/**
 * The 17 statuses of the board (brief section 6.3).
 * Order, hotkeys and groups are authoritative. Colors live in status-colors.ts.
 */

export const STATUS_GROUPS = ['ROLLING', 'READY', 'REST', 'OFF', 'NONE'] as const;
export type StatusGroup = (typeof STATUS_GROUPS)[number];

export interface StatusDef {
  code: string;
  hotkey: string;
  group: StatusGroup;
  sort_order: number;
  /** Warning statuses get a triangle glyph in the pill. */
  warning: boolean;
}

export const STATUSES: readonly StatusDef[] = [
  { code: 'RE-UPDATE', hotkey: 'a', group: 'ROLLING', sort_order: 1, warning: true },
  { code: 'LOAD ISSUE', hotkey: 'b', group: 'ROLLING', sort_order: 2, warning: true },
  { code: 'RESERVED', hotkey: 'c', group: 'ROLLING', sort_order: 3, warning: false },
  { code: 'READY', hotkey: 'd', group: 'READY', sort_order: 4, warning: false },
  { code: 'HOLD FOR LOAD', hotkey: 'e', group: 'READY', sort_order: 5, warning: false },
  { code: 'COVERED', hotkey: 'f', group: 'ROLLING', sort_order: 6, warning: false },
  { code: 'DISPATCHED', hotkey: 'g', group: 'ROLLING', sort_order: 7, warning: false },
  { code: 'AT THE PU', hotkey: 'h', group: 'ROLLING', sort_order: 8, warning: false },
  { code: 'ENROUTE', hotkey: 'i', group: 'ROLLING', sort_order: 9, warning: false },
  { code: 'AT THE DEL', hotkey: 'j', group: 'ROLLING', sort_order: 10, warning: false },
  { code: 'NO ANSWER', hotkey: 'k', group: 'ROLLING', sort_order: 11, warning: true },
  { code: 'STOP', hotkey: 'l', group: 'ROLLING', sort_order: 12, warning: true },
  { code: 'REST', hotkey: 'm', group: 'REST', sort_order: 13, warning: false },
  { code: 'TRUCK ISSUE', hotkey: 'n', group: 'OFF', sort_order: 14, warning: true },
  { code: 'SHOP', hotkey: 'o', group: 'OFF', sort_order: 15, warning: false },
  { code: 'HOME', hotkey: 'q', group: 'OFF', sort_order: 16, warning: false },
  { code: 'UPCOMING', hotkey: 'y', group: 'NONE', sort_order: 17, warning: false },
] as const;

export const STATUS_CODES = STATUSES.map((s) => s.code);

/**
 * The order trucks stand in on the board list, top to bottom (owner's request, 2026-12-10).
 * RE-UPDATE (not updated yet today) stays on top until the dispatcher sets the real status;
 * HOLD FOR LOAD stands with READY. Trucks with the same status keep the dispatcher's order.
 */
export const BOARD_ORDER: readonly string[] = [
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
];
const boardRank = new Map(BOARD_ORDER.map((c, i) => [c, i]));

/** Place of a status in BOARD_ORDER (an unknown status goes last). */
export function boardStatusRank(code: string): number {
  return boardRank.get(code) ?? BOARD_ORDER.length;
}
export const UPCOMING = 'UPCOMING';

const byCode = new Map(STATUSES.map((s) => [s.code, s]));
const byHotkey = new Map(STATUSES.map((s) => [s.hotkey, s]));

export function getStatus(code: string): StatusDef | undefined {
  return byCode.get(code);
}

export function statusByHotkey(key: string): StatusDef | undefined {
  return byHotkey.get(key.toLowerCase());
}

export function isKnownStatus(code: string): boolean {
  return byCode.has(code);
}
