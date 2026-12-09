/**
 * Reads the dispatch team's old "Save Board" tab (Load ID, Driver Name, Dispatcher, Date,
 * Booked Rate, Driver's rate, Amount, Save/Add, Note) into rows for the new Save board.
 *
 * The old tab was typed by hand, so nothing that has a rate is dropped:
 * - a date that cannot be read stays empty and its text goes to the Note;
 * - an empty Dispatcher is taken from the nearest row of the same driver;
 * - an empty rate counts as 0 (Amount is still Booked − Driver's rate, as in the old tab).
 * Skipped: empty rows, rows with no rate at all, and rows whose dispatcher has no group here.
 * Each row gets a key, so importing again adds only rows that are new.
 */
import { createHash } from 'node:crypto';
import { isValidDay } from '@jm/shared';

export interface ImportGroup {
  dispatcher_id: string;
  label: string;
}

export interface OldRow {
  /** 1-based row of the old tab. */
  row: number;
  key: string;
  dispatcher_id: string;
  /** The name written in the old tab (or the one taken from the same driver). */
  name: string;
  load_id: string;
  driver: string;
  day: string;
  booked_rate: number;
  driver_rate: number;
  note: string;
}

export interface ParsedOldBoard {
  rows: OldRow[];
  skipped: { row: number; reason: string }[];
  fixed: { row: number; what: string }[];
  blank: number;
}

const s = (v: unknown) => (v === null || v === undefined ? '' : String(v)).trim();

/** "$1,200.00", "-$68.00", "2300", 1200 -> number; empty -> null; text -> NaN. */
export function oldMoney(v: unknown): number | null {
  if (typeof v === 'number') return v;
  const t = s(v).replace(/[$,\s]/g, '');
  if (t === '') return null;
  const n = Number(t);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : NaN;
}

/** "12/15/2025", "1/22/26", "08/4/ 2026", "2026-12-01" -> YYYY-MM-DD; otherwise null. */
export function oldDay(v: unknown): string | null {
  const t = s(v).replace(/\s+/g, '');
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return isValidDay(t) ? t : null;
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/.exec(t);
  if (!m) return null;
  const y = m[3]!.length === 2 ? `20${m[3]}` : m[3]!;
  const day = `${y}-${m[1]!.padStart(2, '0')}-${m[2]!.padStart(2, '0')}`;
  return isValidDay(day) ? day : null;
}

/** "Bob" finds the group "BOB/GEORGE"; "frank" finds "FRANK". */
export function matchGroup(name: string, groups: ImportGroup[]): ImportGroup | null {
  const n = name.trim().toLowerCase();
  if (!n) return null;
  const exact = groups.find((g) => g.label.trim().toLowerCase() === n);
  if (exact) return exact;
  const part = groups.filter((g) =>
    g.label
      .toLowerCase()
      .split(/\s*(?:\/|&|,|\+|\band\b)\s*/)
      .map((x) => x.trim())
      .includes(n),
  );
  return part.length === 1 ? (part[0] as ImportGroup) : null;
}

/** A CSV file (Google Sheets: File → Download → CSV) as rows of cells. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let q = false;
  const t = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text; // a BOM
  for (let i = 0; i < t.length; i++) {
    const c = t[i]!;
    if (q) {
      if (c === '"' && t[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',') {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && t[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += c;
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

const HEAD = {
  load: 'load id',
  driver: 'driver name',
  dispatcher: 'dispatcher',
  date: 'date',
  booked: 'booked rate',
  rate: "driver's rate",
  note: 'note',
} as const;

/**
 * `force`: every row belongs to this group (a dispatcher's own tab), whatever its Dispatcher
 * cell says.
 */
export function parseOldBoard(
  values: unknown[][],
  groups: ImportGroup[],
  force?: ImportGroup,
): ParsedOldBoard {
  const out: ParsedOldBoard = { rows: [], skipped: [], fixed: [], blank: 0 };
  const h = values.findIndex((r) => s(r?.[0]).toLowerCase() === HEAD.load);
  if (h < 0) throw new Error('No "Load ID" header in the first column.');
  const header = (values[h] ?? []).map((c) => s(c).toLowerCase().replace(/[’`]/g, "'"));
  const col = Object.fromEntries(
    Object.entries(HEAD).map(([k, name]) => [k, header.indexOf(name)]),
  ) as Record<keyof typeof HEAD, number>;
  for (const k of ['dispatcher', 'booked', 'rate'] as const)
    if (col[k] < 0) throw new Error(`No "${HEAD[k]}" column.`);
  const at = (r: unknown[], k: keyof typeof HEAD) => (col[k] < 0 ? '' : r[col[k]]);

  type Pre = {
    row: number;
    load: string;
    driver: string;
    name: string;
    rawDay: string;
    booked: number | null;
    rate: number | null;
    note: string;
  };
  const pre: Pre[] = [];
  for (let i = h + 1; i < values.length; i++) {
    const r = values[i] ?? [];
    const p: Pre = {
      row: i + 1,
      load: s(at(r, 'load')),
      driver: s(at(r, 'driver')).replace(/\s+/g, ' '),
      name: s(at(r, 'dispatcher')),
      rawDay: s(at(r, 'date')),
      booked: oldMoney(at(r, 'booked')),
      rate: oldMoney(at(r, 'rate')),
      note: s(at(r, 'note')),
    };
    const noRates = !p.booked && !p.rate; // empty, 0 or unreadable
    if (!p.load && !p.driver && !p.name && !p.rawDay && noRates && !p.note) {
      out.blank++;
      continue;
    }
    pre.push(p);
  }

  // The group of each driver's rows, to fill an empty Dispatcher.
  const byDriver = new Map<string, { row: number; name: string }[]>();
  for (const p of pre)
    if (p.driver && p.name && matchGroup(p.name, groups)) {
      const k = p.driver.toUpperCase();
      byDriver.set(k, [...(byDriver.get(k) ?? []), { row: p.row, name: p.name }]);
    }

  const seen = new Map<string, number>();
  for (const p of pre) {
    if (Number.isNaN(p.booked) || Number.isNaN(p.rate)) {
      out.skipped.push({ row: p.row, reason: 'A rate is not a number.' });
      continue;
    }
    if (!p.booked && !p.rate) {
      out.skipped.push({ row: p.row, reason: 'No booked rate and no driver’s rate.' });
      continue;
    }
    let name = force ? force.label : p.name;
    if (!name) {
      const near = (byDriver.get(p.driver.toUpperCase()) ?? []).sort(
        (a, b) => Math.abs(a.row - p.row) - Math.abs(b.row - p.row),
      )[0];
      if (!near) {
        out.skipped.push({ row: p.row, reason: 'No dispatcher.' });
        continue;
      }
      name = near.name;
      out.fixed.push({
        row: p.row,
        what: `Dispatcher was empty: ${name}, as on row ${near.row} of the same driver.`,
      });
    }
    const g = force ?? matchGroup(name, groups);
    if (!g) {
      out.skipped.push({ row: p.row, reason: `No dispatcher group "${name}" on the board.` });
      continue;
    }
    let note = p.note;
    let day = '';
    if (p.rawDay) {
      day = oldDay(p.rawDay) ?? '';
      if (!day) {
        note = `${note ? `${note} ` : ''}(date in the old board: ${p.rawDay})`.slice(0, 300);
        out.fixed.push({ row: p.row, what: `Date "${p.rawDay}" could not be read; left empty.` });
      }
    } else out.fixed.push({ row: p.row, what: 'No date.' });
    const booked = p.booked ?? 0;
    const rate = p.rate ?? 0;
    // The key does not depend on how the date was written ("1/22/26" or "01/22/2026"), so the
    // same row read from a CSV or from a tab of the new sheet is the same row.
    const base = createHash('sha1')
      .update([g.dispatcher_id, p.load, p.driver, day || p.rawDay, booked, rate, p.note].join('|'))
      .digest('hex')
      .slice(0, 20);
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    out.rows.push({
      row: p.row,
      key: `old:${base}#${n}`,
      dispatcher_id: g.dispatcher_id,
      name,
      load_id: p.load.slice(0, 40),
      driver: p.driver.slice(0, 80),
      day,
      booked_rate: booked,
      driver_rate: rate,
      note: note.slice(0, 300),
    });
  }
  return out;
}
