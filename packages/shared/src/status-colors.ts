/**
 * Status pill colors, light and dark, from the owner's Glass design
 * ("JM Board dizayn sistema": JM-Board-Glass.dc.html and JM-Board-Glass-Dark.dc.html).
 *
 * Each status has one base hue. Pills are the hue mixed into the surface (light: 16% over
 * white, ink 62% over #13302a; dark: 18% over the panel, ink 55% over white), except:
 * STOP is solid, READY is solid ink, HOLD FOR LOAD is an outline of READY's ink and UPCOMING
 * is dashed. The mixes are computed to plain hex so the Sheet's conditional formatting can use
 * `light.bg` too.
 */

export interface PillColors {
  bg: string;
  fg: string;
  border: string;
  /** Dot shown before the label (statuses without the warning triangle). */
  dot: string;
  dashed?: boolean;
}

export interface StatusColor {
  color_name: string;
  /** The design's base hue. */
  hue: string;
  /** Short label used in the Glass list ("Re-update", "At the PU"). */
  label: string;
  light: PillColors;
  dark: PillColors;
}

const hex = (h: string): [number, number, number] => {
  const v = h.replace('#', '');
  return [0, 2, 4].map((i) => parseInt(v.slice(i, i + 2), 16)) as [number, number, number];
};
const toHex = (rgb: number[]) =>
  '#' +
  rgb
    .map((x) =>
      Math.round(Math.max(0, Math.min(255, x)))
        .toString(16)
        .padStart(2, '0'),
    )
    .join('');
/** `p` of color `a` over color `b` (like CSS color-mix in srgb). */
export function mix(a: string, p: number, b: string): string {
  const x = hex(a);
  const y = hex(b);
  return toHex(x.map((v, i) => v * p + (y[i] as number) * (1 - p)));
}

const INK_L = '#13302a';
const INK_D = '#e3ece9';
const PANEL_D = '#0e1715';

function make(code: string, color_name: string, hue: string, label: string): StatusColor {
  let light: PillColors;
  let dark: PillColors;
  if (code === 'STOP') {
    light = { bg: hue, fg: '#ffffff', border: hue, dot: '#ffffff' };
    dark = { bg: hue, fg: '#ffffff', border: hue, dot: '#ffffff' };
  } else if (code === 'READY') {
    light = { bg: INK_L, fg: '#ffffff', border: INK_L, dot: '#7fd6c7' };
    dark = { bg: INK_D, fg: '#0a110f', border: INK_D, dot: '#02836f' };
  } else if (code === 'HOLD FOR LOAD') {
    light = { bg: '#f3f8f6', fg: INK_L, border: mix(INK_L, 0.55, '#ffffff'), dot: INK_L };
    dark = { bg: PANEL_D, fg: INK_D, border: mix(INK_D, 0.5, PANEL_D), dot: INK_D };
  } else if (code === 'UPCOMING') {
    light = { bg: '#f1f6f4', fg: '#4d6862', border: '#a3b4af', dot: '#7c8c87', dashed: true };
    dark = { bg: PANEL_D, fg: '#8ea59f', border: '#4f615c', dot: '#7c8c87', dashed: true };
  } else {
    light = {
      bg: mix(hue, 0.16, '#ffffff'),
      fg: mix(hue, 0.62, INK_L),
      border: mix(hue, 0.32, '#ffffff'),
      dot: hue,
    };
    dark = {
      bg: mix(hue, 0.18, PANEL_D),
      fg: mix(hue, 0.55, '#ffffff'),
      border: mix(hue, 0.38, PANEL_D),
      dot: hue,
    };
  }
  return { color_name, hue, label, light, dark };
}

const DEF: [string, string, string, string][] = [
  ['RE-UPDATE', 'violet', '#7c5cff', 'Re-update'],
  ['LOAD ISSUE', 'amber', '#d99a1c', 'Load issue'],
  ['RESERVED', 'green', '#2f9e5f', 'Reserved'],
  ['READY', 'ink', '#13302a', 'Ready'],
  ['HOLD FOR LOAD', 'ink-outline', '#13302a', 'Hold for load'],
  ['COVERED', 'teal', '#02836f', 'Covered'],
  ['DISPATCHED', 'orange', '#e07a2e', 'Dispatched'],
  ['AT THE PU', 'brown', '#a8743f', 'At the PU'],
  ['ENROUTE', 'blue', '#2f7de1', 'Enroute'],
  ['AT THE DEL', 'cyan', '#2a9fd0', 'At the DEL'],
  ['NO ANSWER', 'pink', '#d6408f', 'No answer'],
  ['STOP', 'red', '#e0463a', 'Stop'],
  ['REST', 'lavender', '#7d72b8', 'Rest'],
  ['TRUCK ISSUE', 'rust', '#d9553f', 'Truck issue'],
  ['SHOP', 'olive', '#8f8a2e', 'Shop'],
  ['HOME', 'gray', '#7c8c87', 'Home'],
  ['UPCOMING', 'gray-dashed', '#7c8c87', 'Upcoming'],
];

export const STATUS_COLORS: Record<string, StatusColor> = Object.fromEntries(
  DEF.map(([code, name, hue, label]) => [code, make(code, name, hue, label)]),
);

/** Glass list buckets: what needs attention, what is rolling, waiting, off duty, upcoming. */
export const ATTENTION_STATUSES = ['LOAD ISSUE', 'NO ANSWER', 'STOP', 'TRUCK ISSUE', 'RE-UPDATE'];
export type Bucket = 'att' | 'roll' | 'ready' | 'off' | 'up';
export function bucketOf(status: string): Bucket {
  if (ATTENTION_STATUSES.includes(status)) return 'att';
  if (status === 'READY' || status === 'HOLD FOR LOAD') return 'ready';
  if (status === 'REST' || status === 'SHOP' || status === 'HOME') return 'off';
  if (status === 'UPCOMING') return 'up';
  return 'roll';
}

/** Dispatcher avatar colors in the design (light / dark). */
export const GROUP_PALETTE = {
  light: ['#02836f', '#3f6f62', '#2f7f9e', '#6f8a4a', '#1f5f73', '#4fa38d', '#5d6b8a'],
  dark: ['#2bb79f', '#3f6f62', '#2f7f9e', '#6f8a4a', '#1f5f73', '#4fa38d', '#5d6b8a'],
};
