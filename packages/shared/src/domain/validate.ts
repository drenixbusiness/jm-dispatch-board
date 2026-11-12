/**
 * Field validation with the exact error codes of section 6.7.
 * Input has already passed the zod shape check (schemas.ts).
 */
import { TEXT_LIMITS } from '../enums.js';
import type { ErrorCode } from '../errors.js';
import type { TruckChangesInput } from '../schemas.js';
import { isKnownStatus } from '../statuses.js';
import { parseEta } from './eta.js';
import { cleanText, parseMiles, parseMoney } from './normalize.js';

export interface NormalizedChanges {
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
  const out: NormalizedChanges = {};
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

export interface NormalizedGross {
  amount?: number | null;
  miles?: number | null;
  day_status?: string | null;
  load_ref?: string;
}

export function validateGross(input: {
  amount?: string | number | null;
  miles?: string | number | null;
  day_status?: string | null;
  load_ref?: string | null;
}): ValidationResult<NormalizedGross> {
  const out: NormalizedGross = {};
  if (input.amount !== undefined) {
    const m = parseMoney(input.amount);
    if (!m.ok) return { ok: false, code: 'VAL-003', field: 'amount' };
    out.amount = m.value;
  }
  if (input.miles !== undefined) {
    const m = parseMiles(input.miles);
    if (!m.ok) return { ok: false, code: 'VAL-003', field: 'miles' };
    out.miles = m.value;
  }
  if (input.day_status !== undefined) out.day_status = input.day_status;
  if (input.load_ref !== undefined) {
    const r = cleanLimited('load_ref', input.load_ref ?? '');
    if (!r.ok) return { ok: false, code: 'VAL-002', field: 'load_ref', max: r.max };
    out.load_ref = r.value;
  }
  return { ok: true, value: out, warnings: [] };
}
