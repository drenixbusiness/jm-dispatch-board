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
