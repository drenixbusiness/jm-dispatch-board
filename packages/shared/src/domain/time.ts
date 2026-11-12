/**
 * Time helpers. Everything is stored in UTC; business days are computed in America/Chicago.
 * Uses only Intl (no date libraries). DST is handled by asking Intl for the offset.
 */
import { BUSINESS_TZ, OWNER_TZ } from '../enums.js';

interface WallParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  weekday: number; // 0 = Sunday
}

const fmtCache = new Map<string, Intl.DateTimeFormat>();
function partsFormatter(tz: string): Intl.DateTimeFormat {
  let f = fmtCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      weekday: 'short',
      hourCycle: 'h23',
    });
    fmtCache.set(tz, f);
  }
  return f;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function wallParts(date: Date, tz: string = BUSINESS_TZ): WallParts {
  const out: Record<string, string> = {};
  for (const p of partsFormatter(tz).formatToParts(date)) out[p.type] = p.value;
  return {
    year: Number(out.year),
    month: Number(out.month),
    day: Number(out.day),
    hour: Number(out.hour) % 24,
    minute: Number(out.minute),
    second: Number(out.second),
    weekday: WEEKDAYS.indexOf(out.weekday ?? 'Sun'),
  };
}

/** Offset of `tz` from UTC at `date`, in milliseconds (Chicago CDT = -5 h). */
export function tzOffsetMs(date: Date, tz: string = BUSINESS_TZ): number {
  const p = wallParts(date, tz);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}

/**
 * Convert a wall-clock time in `tz` to a UTC Date.
 * In the spring-forward gap the time is moved forward by one hour (2:30 AM -> 3:30 AM CDT).
 * In the fall-back overlap the first (earlier, daylight) instant is used.
 */
export function zonedToUtc(
  year: number,
  month: number,
  day: number,
  hour = 0,
  minute = 0,
  tz: string = BUSINESS_TZ,
): Date {
  const guess = Date.UTC(year, month - 1, day, hour, minute);
  const off1 = tzOffsetMs(new Date(guess), tz);
  let t = guess - off1;
  const off2 = tzOffsetMs(new Date(t), tz);
  if (off2 !== off1) {
    t = guess - off2;
    // Gap: neither offset reproduces the wall time. Keep the later instant.
    const check = wallParts(new Date(t), tz);
    if (check.hour !== hour) t = guess - Math.min(off1, off2);
  } else {
    // Overlap: prefer the earlier instant if the earlier offset also matches.
    const earlier = t - 3600_000;
    const pe = wallParts(new Date(earlier), tz);
    if (pe.hour === hour && pe.minute === minute && pe.day === day) t = earlier;
  }
  return new Date(t);
}

const pad = (n: number, w = 2) => String(n).padStart(w, '0');

/** Business day (YYYY-MM-DD) in Central time for an instant. */
export function businessDay(date: Date = new Date(), tz: string = BUSINESS_TZ): string {
  const p = wallParts(date, tz);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`;
}

export function parseDay(day: string): { year: number; month: number; day: number } {
  const [y, m, d] = day.split('-').map(Number);
  return { year: y ?? 0, month: m ?? 0, day: d ?? 0 };
}

/** Calendar arithmetic on YYYY-MM-DD strings (time-zone free). */
export function addDays(day: string, n: number): string {
  const { year, month, day: d } = parseDay(day);
  const t = new Date(Date.UTC(year, month - 1, d + n));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}

/** 0 = Sunday ... 6 = Saturday. */
export function weekdayOf(day: string): number {
  const { year, month, day: d } = parseDay(day);
  return new Date(Date.UTC(year, month - 1, d)).getUTCDay();
}

/** Monday of the Mon-Sun week that contains `day`. */
export function mondayOf(day: string): string {
  const wd = weekdayOf(day);
  return addDays(day, wd === 0 ? -6 : 1 - wd);
}

export function weekDays(monday: string): string[] {
  return [0, 1, 2, 3, 4, 5, 6].map((i) => addDays(monday, i));
}

/** UTC instant of the next 00:00 Central after `now`. */
export function nextBusinessDayStart(now: Date = new Date(), tz: string = BUSINESS_TZ): Date {
  const { year, month, day } = parseDay(addDays(businessDay(now, tz), 1));
  return zonedToUtc(year, month, day, 0, 0, tz);
}

export function isValidDay(day: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  return addDays(day, 0) === day;
}

// ---- Display ----

/** "3:45 PM CT" */
export function formatTimeCT(iso: string | Date, tz: string = BUSINESS_TZ): string {
  const p = wallParts(typeof iso === 'string' ? new Date(iso) : iso, tz);
  const h12 = p.hour % 12 === 0 ? 12 : p.hour % 12;
  return `${h12}:${pad(p.minute)} ${p.hour < 12 ? 'AM' : 'PM'} CT`;
}

/** YYYY-MM-DD -> MM/DD/YYYY */
export function formatDayUS(day: string): string {
  const { year, month, day: d } = parseDay(day);
  return `${pad(month)}/${pad(d)}/${year}`;
}

/** "2026-11-06 14:03:22" in a zone; used for logs and the Events tab. */
export function formatStamp(date: Date, tz: string): string {
  const p = wallParts(date, tz);
  return `${p.year}-${pad(p.month)}-${pad(p.day)} ${pad(p.hour)}:${pad(p.minute)}:${pad(p.second)}`;
}

export function logTimes(date: Date = new Date()): { central: string; tashkent: string } {
  return { central: formatStamp(date, BUSINESS_TZ), tashkent: formatStamp(date, OWNER_TZ) };
}

/** "5 min ago", "just now" */
export function relativeMinutes(iso: string, now: Date = new Date()): string {
  const min = Math.floor((now.getTime() - new Date(iso).getTime()) / 60000);
  if (min < 1) return 'just now';
  if (min === 1) return '1 min ago';
  if (min < 60) return `${min} min ago`;
  const h = Math.floor(min / 60);
  return h === 1 ? '1 h ago' : `${h} h ago`;
}
