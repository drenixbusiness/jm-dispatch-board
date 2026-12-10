/**
 * Reading the Gross archive spreadsheet (the dispatch team's file, one tab per week) into rows
 * the board can show in Gross history. Read-only: nothing here writes to that spreadsheet.
 *
 * The team's template (tab "23-Nov - 29-Nov", Monday to Sunday):
 *   row 2      Driver Name | Truck # | the 7 days (D..J) | Total (L) | Plan Reach (M)
 *   a group    a row with only its name in B ("Magnus", "Bob & George")
 *   a driver   three rows: name (B), truck # (C) and the day amounts (D..J), Total = SUM and
 *              Plan Reach = Total - plan; then miles or a day status ("enroute", "home");
 *              then the loads
 *   skipped    empty driver slots (no name), group summaries ("C@lc", counts) and the totals at
 *              the bottom ("Total drivers", "Daily gross")
 * Tab names carry no year: the year is the one in which the first day is a Monday.
 */
import { addDays, type DayStatus } from '@jm/shared';

export interface ArchiveEntry {
  /** Monday of the week (YYYY-MM-DD). */
  week: string;
  work_day: string;
  /** The group as the archive names it ("Magnus", "Bob & George"). */
  group: string;
  driver: string;
  /** Truck # without "#". */
  unit: string;
  amount: number | null;
  miles: number | null;
  day_status: DayStatus | null;
  /** Other text in the miles row ("load canceled") or the amount row. */
  note: string;
  load_ref: string;
}

export interface ArchiveWeek {
  week: string;
  tab: string;
  /** The weekly plan of that time (Total - Plan Reach), 8000 when it cannot be read. */
  plan: number;
  drivers: number;
  amount: number;
  entries: ArchiveEntry[];
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const pad = (n: number) => String(n).padStart(2, '0');
const isoDay = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;

/**
 * The Monday of a weekly tab ("23-Nov - 29-Nov", "29-Dec - 04-Jan"), or null for other tabs.
 * The year is the latest one, not after `today`, in which the first day is a Monday and the last
 * day falls six days later.
 */
export function archiveWeekOf(title: string, today: string): string | null {
  const m =
    /^\s*(\d{1,2})[-\s]+([A-Za-z]{3})[A-Za-z]*\s*-\s*(\d{1,2})[-\s]+([A-Za-z]{3})[A-Za-z]*\s*$/.exec(
      title,
    );
  if (!m) return null;
  const [d1, m1, d2, m2] = [
    Number(m[1]),
    MONTHS.indexOf((m[2] as string).toLowerCase()) + 1,
    Number(m[3]),
    MONTHS.indexOf((m[4] as string).toLowerCase()) + 1,
  ];
  if (m1 < 1 || m2 < 1) return null;
  const y0 = Number(today.slice(0, 4));
  for (let y = y0; y >= y0 - 8; y--) {
    const start = isoDay(y, m1, d1);
    const date = new Date(`${start}T00:00:00Z`);
    if (date.getUTCMonth() + 1 !== m1 || date.getUTCDate() !== d1) continue; // 30 Feb, say
    if (date.getUTCDay() !== 1 || start > today) continue;
    const end = addDays(start, 6);
    if (Number(end.slice(5, 7)) === m2 && Number(end.slice(8, 10)) === d2) return start;
  }
  return null;
}

const clean = (v: unknown): string =>
  String(v ?? '')
    .replace(/\s+/g, ' ')
    .trim();

/** "$5,875.00", "-$800.00", "1,523.00", "594 mil", "1506 " -> number; null when not a number. */
export function archiveNumber(v: unknown): number | null {
  const s = clean(v)
    .replace(/[$,\s]/g, '')
    .replace(/mil(es)?$/i, '');
  if (s === '' || !/^-?\d+(\.\d+)?$/.test(s)) return null;
  return Math.round(Number(s) * 100) / 100;
}

const STATUS: Record<string, DayStatus> = {
  enroute: 'ENROUTE',
  'en route': 'ENROUTE',
  home: 'HOME',
  shop: 'SHOP',
  rest: 'REST',
  vacation: 'VACATION',
  stuck: 'STUCK',
  'no load': 'NO_LOAD',
  'no loads': 'NO_LOAD',
  'load issue': 'LOAD_ISSUE',
};

/** A group heading: a name and nothing else on the row (a count may stand in the truck column). */
export function isGroupRow(row: readonly unknown[]): boolean {
  const b = clean(row[1]);
  if (!b || /^(c@lc|total drivers|driver name|see gross archive)$/i.test(b)) return false;
  if (/^joshua meuzelaar/i.test(b) || /^\d+$/.test(b)) return false;
  const c = clean(row[2]);
  if (c && !/^\d+$/.test(c)) return false;
  for (let i = 3; i <= 12; i++) if (clean(row[i])) return false;
  return true;
}

/** A driver's first row: a name and the Total cell (every driver row has its SUM there). */
export function isDriverRow(row: readonly unknown[]): boolean {
  const b = clean(row[1]);
  if (!b || /^(c@lc|total drivers|driver name|see gross archive)$/i.test(b)) return false;
  if (/^joshua meuzelaar/i.test(b) || /^\d+$/.test(b)) return false;
  return archiveNumber(row[11]) !== null;
}

/** One weekly tab's values (formatted, as shown) into entries; null if it is not a weekly tab. */
export function parseArchiveTab(
  tab: string,
  grid: readonly (readonly unknown[])[],
  today: string,
): ArchiveWeek | null {
  const week = archiveWeekOf(tab, today);
  if (!week) return null;
  const entries: ArchiveEntry[] = [];
  let group = '';
  let plan: number | null = null;
  let drivers = 0;
  for (let r = 2; r < grid.length; r++) {
    const row = grid[r] ?? [];
    if (/^total drivers$/i.test(clean(row[1]))) break;
    if (isGroupRow(row)) {
      group = clean(row[1]);
      continue;
    }
    if (!isDriverRow(row)) continue;
    drivers++;
    const driver = clean(row[1]);
    const unit = clean(row[2]).replace(/^#\s*/, '');
    const total = archiveNumber(row[11]);
    const reach = archiveNumber(row[12]);
    if (plan === null && total !== null && reach !== null) plan = Math.round(total - reach);
    const milesRow = grid[r + 1] ?? [];
    const loadRow = grid[r + 2] ?? [];
    for (let i = 0; i < 7; i++) {
      const amountCell = clean(row[3 + i]);
      const milesCell = clean(milesRow[3 + i]);
      const load = clean(loadRow[3 + i]);
      const amount = archiveNumber(amountCell);
      const miles = archiveNumber(milesCell);
      const status = miles === null ? (STATUS[milesCell.toLowerCase()] ?? null) : null;
      const notes = [
        amount === null ? amountCell : '',
        miles === null && status === null ? milesCell : '',
      ].filter(Boolean);
      if (amount === null && miles === null && !status && !notes.length && !load) continue;
      entries.push({
        week,
        work_day: addDays(week, i),
        group,
        driver,
        unit,
        amount,
        miles,
        day_status: status,
        note: notes.join(' · '),
        load_ref: load,
      });
    }
    r += 2; // the miles and loads rows belong to this driver
  }
  const amount = Math.round(entries.reduce((s, e) => s + (e.amount ?? 0), 0) * 100) / 100;
  return { week, tab, plan: plan ?? 8000, drivers, amount, entries };
}
