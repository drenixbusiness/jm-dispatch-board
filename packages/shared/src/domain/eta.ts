/**
 * ETA parser. The raw text is ALWAYS kept (eta_raw). Parsing is best effort:
 * if it fails, only eta_raw is stored and the caller returns WARN-001. An ETA is never rejected.
 *
 * Understood forms (case-insensitive, in any order):
 *   stop:  pu, pu1, del, del2, last del
 *   day:   "06" (day of month, nearest to today), "11/06", "sunday"/"sun", "today", "tomorrow"
 *   time:  "5 PM", "4:30pm", "9 a", "14:30"
 * Text in parentheses is ignored ("(3,5 hrs)").
 * A time without a day means today (Central).
 */
import { BUSINESS_TZ } from '../enums.js';
import { cleanText } from './normalize.js';
import { addDays, businessDay, parseDay, weekdayOf, zonedToUtc } from './time.js';

export interface EtaResult {
  eta_utc: string | null;
  eta_stop: string | null;
  /** true if eta_utc could be computed (or the text is empty). */
  parsed: boolean;
}

const WEEKDAY_WORDS: Record<string, number> = {
  sun: 0,
  sunday: 0,
  mon: 1,
  monday: 1,
  tue: 2,
  tues: 2,
  tuesday: 2,
  wed: 3,
  wednesday: 3,
  thu: 4,
  thur: 4,
  thurs: 4,
  thursday: 4,
  fri: 5,
  friday: 5,
  sat: 6,
  saturday: 6,
};

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function dayFromNumber(dom: number, today: string): string | null {
  if (dom < 1 || dom > 31) return null;
  const t = parseDay(today);
  const candidates: string[] = [];
  for (const delta of [-1, 0, 1]) {
    let y = t.year;
    let m = t.month + delta;
    if (m < 1) {
      m = 12;
      y -= 1;
    } else if (m > 12) {
      m = 1;
      y += 1;
    }
    if (dom <= daysInMonth(y, m)) {
      candidates.push(`${y}-${String(m).padStart(2, '0')}-${String(dom).padStart(2, '0')}`);
    }
  }
  if (candidates.length === 0) return null;
  const todayMs = Date.parse(today);
  let best = candidates[0] as string;
  for (const c of candidates) {
    const d = Math.abs(Date.parse(c) - todayMs);
    const bd = Math.abs(Date.parse(best) - todayMs);
    if (d < bd || (d === bd && c > best)) best = c;
  }
  return best;
}

export function parseEta(raw: string, now: Date = new Date(), tz: string = BUSINESS_TZ): EtaResult {
  let s = cleanText(raw).toLowerCase();
  if (s === '') return { eta_utc: null, eta_stop: null, parsed: true };

  // Stop
  let eta_stop: string | null = null;
  const stop = /\b(last\s*del|del\s*\d*|pu\s*\d*)\b/.exec(s);
  if (stop) {
    eta_stop = stop[1]!.replace(/\s+/g, '').replace('lastdel', 'last del');
    s = s.replace(stop[0], ' ');
  }
  s = s.replace(/\([^)]*\)/g, ' ');

  // Time
  let hour: number | null = null;
  let minute = 0;
  const ampm = /\b(\d{1,2})(?::(\d{2}))?\s*(am|pm|a|p)\b/.exec(s);
  if (ampm) {
    const h = Number(ampm[1]);
    const mi = ampm[2] ? Number(ampm[2]) : 0;
    if (h >= 1 && h <= 12 && mi < 60) {
      hour = (h % 12) + (ampm[3]!.startsWith('p') ? 12 : 0);
      minute = mi;
    }
    s = s.replace(ampm[0], ' ');
  } else {
    const h24 = /\b([01]?\d|2[0-3]):([0-5]\d)\b/.exec(s);
    if (h24) {
      hour = Number(h24[1]);
      minute = Number(h24[2]);
      s = s.replace(h24[0], ' ');
    }
  }
  if (hour === null) return { eta_utc: null, eta_stop, parsed: false };

  // Day
  const today = businessDay(now, tz);
  let day: string | null = null;
  const words = s.split(/[^a-z0-9/]+/).filter(Boolean);
  for (const w of words) {
    if (w === 'today') day = today;
    else if (w === 'tomorrow' || w === 'tmrw' || w === 'tmr') day = addDays(today, 1);
    else if (w in WEEKDAY_WORDS) {
      const target = WEEKDAY_WORDS[w]!;
      const diff = (target - weekdayOf(today) + 7) % 7;
      day = addDays(today, diff);
    }
    if (day) break;
  }
  if (!day) {
    const md = /\b(\d{1,2})\/(\d{1,2})\b/.exec(s);
    if (md) {
      const m = Number(md[1]);
      const d = Number(md[2]);
      const t = parseDay(today);
      let y = t.year;
      if (m >= 1 && m <= 12 && d >= 1 && d <= daysInMonth(y, m)) {
        const cand = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
        if (Date.parse(today) - Date.parse(cand) > 180 * 86400_000) y += 1;
        day = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      } else {
        return { eta_utc: null, eta_stop, parsed: false };
      }
    }
  }
  if (!day) {
    const dom = /\b(\d{1,2})\b/.exec(s);
    if (dom) {
      day = dayFromNumber(Number(dom[1]), today);
      if (!day) return { eta_utc: null, eta_stop, parsed: false };
    }
  }
  if (!day) day = today;

  const p = parseDay(day);
  const utc = zonedToUtc(p.year, p.month, p.day, hour, minute, tz);
  return { eta_utc: utc.toISOString(), eta_stop, parsed: true };
}
