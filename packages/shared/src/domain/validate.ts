/**
 * Field validation with the exact error codes of section 6.7.
 * Input has already passed the zod shape check (schemas.ts).
 */
import { TEXT_LIMITS } from '../enums.js';
import type { ErrorCode } from '../errors.js';
import type { TruckChangesInput } from '../schemas.js';
import { isKnownStatus } from '../statuses.js';
import type { LoadDetails } from '../types.js';
import { parseEta } from './eta.js';
import { cleanText, parseMiles, parseMoney } from './normalize.js';
import { isValidDay } from './time.js';

export interface NormalizedChanges extends Partial<LoadDetails> {
  status?: string;
  load?: string;
  eta_raw?: string;
  eta_utc?: string | null;
  eta_stop?: string | null;
  origin?: string;
  destination?: string;
  total?: number | null;
  notes?: string;
}

export type ValidationResult<T> =
  | { ok: true; value: T; warnings: ErrorCode[] }
  | { ok: false; code: ErrorCode; field: string; max?: number };

type TextKey = keyof typeof TEXT_LIMITS;

export function cleanLimited(
  field: TextKey,
  value: string,
): { ok: true; value: string } | { ok: false; max: number } {
  const v = cleanText(value);
  const max = TEXT_LIMITS[field];
  if (v.length > max) return { ok: false, max };
  return { ok: true, value: v };
}

export function validateTruckChanges(
  input: TruckChangesInput,
  opts: { isActiveStatus?: (code: string) => boolean; now?: Date } = {},
): ValidationResult<NormalizedChanges> {
  const isActive = opts.isActiveStatus ?? isKnownStatus;
  const details = validateLoadDetails(input);
  if (!details.ok) return details;
  const out: NormalizedChanges = details.value;
  const warnings: ErrorCode[] = [];

  if (input.status !== undefined) {
    const s = cleanText(input.status).toUpperCase();
    if (!isActive(s)) return { ok: false, code: 'VAL-001', field: 'status' };
    out.status = s;
  }
  for (const f of ['load', 'origin', 'destination', 'notes'] as const) {
    const v = input[f];
    if (v === undefined) continue;
    const r = cleanLimited(f, v);
    if (!r.ok) return { ok: false, code: 'VAL-002', field: f, max: r.max };
    out[f] = r.value;
  }
  if (input.eta_raw !== undefined) {
    const r = cleanLimited('eta_raw', input.eta_raw);
    if (!r.ok) return { ok: false, code: 'VAL-002', field: 'eta_raw', max: r.max };
    const eta = parseEta(r.value, opts.now ?? new Date());
    out.eta_raw = r.value;
    out.eta_utc = eta.eta_utc;
    out.eta_stop = eta.eta_stop;
    if (!eta.parsed) warnings.push('WARN-001');
  }
  if (input.total !== undefined) {
    const m = parseMoney(input.total);
    if (!m.ok) return { ok: false, code: 'VAL-003', field: 'total' };
    out.total = m.value;
  }
  return { ok: true, value: out, warnings };
}

type LoadDetailsInput = {
  trailer_id?: string;
  deadhead_miles?: string | number | null;
  loaded_miles?: string | number | null;
  pickup_date?: string | null;
  delivery_date?: string | null;
};

function validateLoadDetails(input: LoadDetailsInput): ValidationResult<Partial<LoadDetails>> {
  const out: Partial<LoadDetails> = {};
  if (input.trailer_id !== undefined) {
    const r = cleanLimited('trailer_id', input.trailer_id);
    if (!r.ok) return { ok: false, code: 'VAL-002', field: 'trailer_id', max: r.max };
    out.trailer_id = r.value;
  }
  for (const field of ['deadhead_miles', 'loaded_miles'] as const) {
    if (input[field] === undefined) continue;
    const m = parseMiles(input[field]);
    if (!m.ok) return { ok: false, code: 'VAL-008', field };
    out[field] = m.value;
  }
  for (const field of ['pickup_date', 'delivery_date'] as const) {
    if (input[field] === undefined) continue;
    const day = input[field] || null;
    if (day && !isValidDay(day)) return { ok: false, code: 'VAL-007', field };
    out[field] = day;
  }
  return { ok: true, value: out, warnings: [] };
}

/** Compare calendar days independently of time zones and DST. */
export function loadSpanDays({
  pickup_date,
  delivery_date,
}: Pick<Partial<LoadDetails>, 'pickup_date' | 'delivery_date'>): number | null {
  if (!pickup_date || !delivery_date) return null;
  const days = (Date.parse(delivery_date) - Date.parse(pickup_date)) / 86_400_000;
  return Number.isFinite(days) ? days : null;
}

export const MAX_LOAD_DAYS = 7;

export function loadWarningDays(data: Parameters<typeof loadSpanDays>[0]): number | null {
  const days = loadSpanDays(data);
  return days !== null && days > MAX_LOAD_DAYS ? days : null;
}

/** Check the resulting row, including dependent fields omitted by a partial edit. */
export function checkLoadDetails(
  previousLoad: string,
  load: string,
  next: Partial<LoadDetails>,
  changes: Partial<LoadDetails>,
): { code: ErrorCode; field: keyof LoadDetails } | null {
  // Older loads may have no trailer. Require the trailer when the load changes or is cleared.
  if (load) {
    const missingForNewLoad = load !== previousLoad && !changes.trailer_id;
    const clearedForExistingLoad = changes.trailer_id !== undefined && !next.trailer_id;
    if (missingForNewLoad || clearedForExistingLoad)
      return { code: 'VAL-005', field: 'trailer_id' };
  }
  const mileageChanged = changes.deadhead_miles !== undefined || changes.loaded_miles !== undefined;
  if (
    changes.deadhead_miles === 0 ||
    (mileageChanged && typeof next.loaded_miles === 'number' && (next.deadhead_miles ?? 0) <= 0)
  )
    return { code: 'VAL-006', field: 'deadhead_miles' };
  if ((loadSpanDays(next) ?? 0) < 0) return { code: 'VAL-007', field: 'delivery_date' };
  return null;
}

export interface NormalizedGross extends Partial<LoadDetails> {
  amount?: number | null;
  day_status?: string | null;
  load_ref?: string;
}

export function validateGross(
  input: LoadDetailsInput & {
    amount?: string | number | null;
    day_status?: string | null;
    load_ref?: string | null;
  },
): ValidationResult<NormalizedGross> {
  const details = validateLoadDetails(input);
  if (!details.ok) return details;
  const out: NormalizedGross = details.value;
  if (input.amount !== undefined) {
    const m = parseMoney(input.amount);
    if (!m.ok) return { ok: false, code: 'VAL-003', field: 'amount' };
    out.amount = m.value;
  }
  if (input.day_status !== undefined) out.day_status = input.day_status;
  if (input.load_ref !== undefined) {
    const r = cleanLimited('load_ref', input.load_ref ?? '');
    if (!r.ok) return { ok: false, code: 'VAL-002', field: 'load_ref', max: r.max };
    out.load_ref = r.value;
  }
  return { ok: true, value: out, warnings: [] };
}
