/**
 * Parser for docs/original-sheet.txt (ASCII export of the old Google Sheet).
 *
 * The exact export format was not available when this was written (see docs/DECISIONS.md),
 * so the parser is tolerant: it finds the Today section, a header row with Driver/Unit/Status,
 * splits rows on "|" (or tabs), recognizes "Main Disp:" group rows and the UPCOMING section.
 */
import { cleanText, isKnownStatus, normalizePhone, normalizeUnit, splitDrivers } from '@jm/shared';

export interface ParsedTruck {
  line: number;
  driverNames: string[];
  unit: string;
  eq: string;
  phone: string;
  status: string;
  dispatchNo: number | null;
  groupName: string | null;
  upcoming: boolean;
}

export interface ParseResult {
  trucks: ParsedTruck[];
  problems: string[];
}

const OTHER_TABS = [
  'total',
  'yesterday',
  'save',
  'save board',
  'lot monitoring',
  'gross',
  'validation',
];

function tabTitle(line: string): string | null {
  if (line.includes('|') || line.length > 60) return null;
  const m = /^[\s=#\-[\]*:]*(?:tab|sheet)?[\s:]*([A-Za-z][A-Za-z ]*?)[\s=#\-[\]*:]*$/i.exec(line);
  return m ? (m[1] as string).trim().toLowerCase() : null;
}

function cells(line: string): string[] | null {
  if (/^[\s+\-=|:]*$/.test(line)) return null; // border
  let parts: string[];
  if (line.includes('|')) {
    parts = line.split('|');
    if (parts[0]?.trim() === '') parts.shift();
    if (parts[parts.length - 1]?.trim() === '') parts.pop();
  } else if (line.includes('\t')) parts = line.split('\t');
  else return null;
  return parts.map((p) => cleanText(p));
}

export function parseOriginalSheet(text: string): ParseResult {
  const lines = text.split(/\r?\n/);
  const problems: string[] = [];
  let start = 0;
  let end = lines.length;
  const todayAt = lines.findIndex((l) => tabTitle(l) === 'today');
  if (todayAt >= 0) {
    start = todayAt + 1;
    const next = lines.findIndex((l, i) => i > todayAt && OTHER_TABS.includes(tabTitle(l) ?? ''));
    if (next > 0) end = next;
  } else {
    problems.push('No "Today" title found: the whole file was read as the Today tab.');
  }

  let header: Record<string, number> | null = null;
  let group: string | null = null;
  let upcoming = false;
  const trucks: ParsedTruck[] = [];

  for (let i = start; i < end; i++) {
    const raw = lines[i] ?? '';
    const c = cells(raw);
    if (!c) continue;
    const lower = c.map((x) => x.toLowerCase());
    if (!header) {
      if (lower.includes('driver') && lower.includes('unit') && lower.includes('status')) {
        const at = (pred: (s: string) => boolean) => lower.findIndex(pred);
        header = {
          driver: at((s) => s === 'driver'),
          unit: at((s) => s === 'unit'),
          eq: at((s) => s === 'eq'),
          phone: at((s) => s.includes('phone')),
          status: at((s) => s === 'status'),
          dispatch: at((s) => s === 'dispatch'),
        };
      }
      continue;
    }
    const joined = c.join(' ');
    const md = /Main Disp:\s*(.+?)(?:\s{2,}|\s+Main Upd|$)/i.exec(joined);
    if (md) {
      group = cleanText(md[1] as string).toUpperCase();
      upcoming = false;
      continue;
    }
    const nonEmpty = c.filter((x) => x !== '');
    if (nonEmpty.length === 1 && nonEmpty[0]?.toUpperCase() === 'UPCOMING') {
      upcoming = true;
      group = null;
      continue;
    }
    const get = (k: string) =>
      header && (header[k] as number) >= 0 ? (c[header[k] as number] ?? '') : '';
    const driver = get('driver');
    const unit = normalizeUnit(get('unit'));
    if (!driver && !unit) continue;
    const status = get('status').toUpperCase();
    const disp = /^\d+$/.test(get('dispatch')) ? Number(get('dispatch')) : null;
    const t: ParsedTruck = {
      line: i + 1,
      driverNames: splitDrivers(driver),
      unit,
      eq: get('eq'),
      phone: normalizePhone(get('phone')),
      status: upcoming && !status ? 'UPCOMING' : status,
      dispatchNo: disp,
      groupName: group,
      upcoming,
    };
    if (t.status && !isKnownStatus(t.status))
      problems.push(`line ${t.line}: unknown status "${t.status}"`);
    if (!unit) problems.push(`line ${t.line}: no unit for "${driver}"`);
    trucks.push(t);
  }
  if (!header) problems.push('No header row with Driver / Unit / Status was found.');
  return { trucks, problems };
}
