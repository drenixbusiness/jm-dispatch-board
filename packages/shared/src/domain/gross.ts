/**
 * Weekly Gross statistics (right-side block of the Gross tab).
 * Never produces NaN/Infinity: a division by zero gives null (shown empty, never #DIV/0!).
 *
 * Definitions (see docs/DECISIONS.md):
 * - an "active truck-day" is a day with an amount > 0 or day_status ENROUTE / LOAD_ISSUE / STUCK;
 * - Avg active trks = active truck-days / number of days in the week that have any entry;
 * - Gross per active trk = total gross / avg active trucks; RPM = total gross / total miles.
 */
import type { GrossDaily } from '../types.js';

export interface GrossStats {
  avg_active: number | null;
  total_gross: number;
  total_miles: number;
  gross_per_active: number | null;
  rpm: number | null;
  no_load: number;
  home: number;
  shop: number;
  stuck: number;
  load_issue: number;
  enroute: number;
  vacation: number;
  rest: number;
}

const ACTIVE_STATUSES = new Set(['ENROUTE', 'LOAD_ISSUE', 'STUCK']);

const div = (a: number, b: number): number | null =>
  b === 0 ? null : Math.round((a / b) * 100) / 100;

export function grossStats(entries: readonly GrossDaily[]): GrossStats {
  let gross = 0;
  let miles = 0;
  let activeDays = 0;
  const days = new Set<string>();
  const count: Record<string, number> = {};
  for (const e of entries) {
    days.add(e.work_day);
    gross += e.amount ?? 0;
    miles += e.miles ?? 0;
    if ((e.amount ?? 0) > 0 || (e.day_status && ACTIVE_STATUSES.has(e.day_status))) activeDays++;
    if (e.day_status) count[e.day_status] = (count[e.day_status] ?? 0) + 1;
  }
  const avg = div(activeDays, days.size);
  return {
    avg_active: avg,
    total_gross: Math.round(gross * 100) / 100,
    total_miles: miles,
    gross_per_active: avg ? div(gross, avg) : null,
    rpm: div(gross, miles),
    no_load: count.NO_LOAD ?? 0,
    home: count.HOME ?? 0,
    shop: count.SHOP ?? 0,
    stuck: count.STUCK ?? 0,
    load_issue: count.LOAD_ISSUE ?? 0,
    enroute: count.ENROUTE ?? 0,
    vacation: count.VACATION ?? 0,
    rest: count.REST ?? 0,
  };
}

/** Week total of one truck. */
export function truckWeekTotal(entries: readonly GrossDaily[], truckId: string): number {
  return (
    Math.round(
      entries.filter((e) => e.truck_id === truckId).reduce((s, e) => s + (e.amount ?? 0), 0) * 100,
    ) / 100
  );
}
