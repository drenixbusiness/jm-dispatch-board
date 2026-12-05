/**
 * Normalizers for incoming values (brief section 6.1).
 * All functions are pure and safe to run on both server and client.
 */

// C0/C1 control characters, zero-width and bidi controls, line/paragraph separators, BOM.
const CONTROL_RANGES: [number, number][] = [
  [0x00, 0x1f], // C0 controls (tab, newline, ...)
  [0x7f, 0x9f], // DEL + C1 controls
  [0x200b, 0x200f], // zero-width and direction marks
  [0x202a, 0x202e], // bidi embedding
  [0x2028, 0x2029], // line / paragraph separator
  [0x2066, 0x2069], // bidi isolates
  [0xfeff, 0xfeff], // BOM
];
const CONTROL = new RegExp(
  '[' +
    CONTROL_RANGES.map(([a, b]) => String.fromCharCode(a) + '-' + String.fromCharCode(b)).join('') +
    ']',
  'g',
);

/** Strip control characters, turn them into spaces, collapse repeated spaces, trim. */
export function cleanText(value: string): string {
  return value.replace(CONTROL, ' ').replace(/\s+/g, ' ').trim();
}

/** Phone: digits only. A leading US country code 1 on an 11-digit number is dropped. */
export function normalizePhone(value: string): string {
  const digits = value.replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('1')) return digits.slice(1);
  return digits;
}

/** (XXX) XXX-XXXX for 10 digits; anything else is shown as stored. */
export function formatPhone(digits: string): string {
  if (/^\d{10}$/.test(digits)) {
    return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
  }
  return digits;
}

/** Unit: remove "#" and spaces. Units are NOT unique. */
export function normalizeUnit(value: string): string {
  return cleanText(value).replace(/[#\s]/g, '');
}

export type MoneyResult = { ok: true; value: number | null } | { ok: false };

export const MONEY_MAX = 10_000_000;

/**
 * Money in USD. Empty, "-" or null means null.
 * Accepts "1100", "1,100.5", "$1,100.00", " $ 950 ". At most 2 decimals, 0..10,000,000.
 */
export function parseMoney(value: string | number | null | undefined): MoneyResult {
  if (value === null || value === undefined) return { ok: true, value: null };
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value < 0 || value > MONEY_MAX) return { ok: false };
    if (Math.round(value * 100) / 100 !== value) return { ok: false };
    return { ok: true, value };
  }
  const s = cleanText(value).replace(/\s/g, '');
  if (s === '' || s === '-') return { ok: true, value: null };
  const m = /^\$?(\d{1,3}(,\d{3})+|\d+)(\.\d{1,2})?$/.exec(s);
  if (!m) return { ok: false };
  const n = Number(s.replace(/[$,]/g, ''));
  if (!Number.isFinite(n) || n > MONEY_MAX) return { ok: false };
  return { ok: true, value: Math.round(n * 100) / 100 };
}

const usd = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** "$1,100.00"; null -> "" */
export function formatMoney(value: number | null | undefined): string {
  return value === null || value === undefined ? '' : usd.format(value);
}

/** Plan Reach = Total - plan_reach; empty if Total is empty. */
export function planReach(total: number | null, plan: number): number | null {
  if (total === null) return null;
  return Math.round((total - plan) * 100) / 100;
}

/** Miles: whole non-negative number, empty -> null. */
export function parseMiles(value: string | number | null | undefined): MoneyResult {
  if (value === null || value === undefined) return { ok: true, value: null };
  const s = typeof value === 'number' ? String(value) : cleanText(value).replace(/,/g, '');
  if (s === '' || s === '-') return { ok: true, value: null };
  if (!/^\d{1,6}$/.test(s)) return { ok: false };
  return { ok: true, value: Number(s) };
}

/** Team drivers are joined with " & " in the Driver column. */
export function joinDrivers(names: string[]): string {
  return names
    .map(cleanText)
    .filter((n) => n.length > 0)
    .join(' & ');
}

/** Split "John & Mike", "John/Mike", "John and Mike" into names. */
export function splitDrivers(value: string): string[] {
  return cleanText(value)
    .split(/\s*(?:&|\/|\band\b|\+)\s*/i)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

/**
 * The load numbers in a Load ID as the team types it: "# 0927028" -> ["0927028"],
 * "5179830 // 5179834" -> ["5179830", "5179834"], "/0115239" -> ["0115239"]. A number is a run of
 * letters, digits and inner dashes with at least 4 digits (leading zeros kept: Datatruck keeps
 * them). Text with no such number gives []. At most 5, in order, without repeats.
 */
export function loadNumbers(value: string): string[] {
  const out: string[] = [];
  for (const raw of value.split(/[^A-Za-z0-9-]+/)) {
    const token = raw.replace(/^-+|-+$/g, '');
    if ((token.match(/\d/g)?.length ?? 0) >= 4 && !out.includes(token)) out.push(token);
    if (out.length === 5) break;
  }
  return out;
}
