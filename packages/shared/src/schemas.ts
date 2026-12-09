import { z } from 'zod';
import { DAY_STATUSES, ROLES, SETTABLE_MODES, SHIFT_TEAMS, PASSWORD_MIN_LENGTH } from './enums.js';

/**
 * Request shapes. These check structure and hard caps only.
 * Field rules that need a specific error code (VAL-001..003) live in domain/validate.ts,
 * so the server can answer with the exact code from section 6.7.
 */

/** Hard cap on any incoming string before normalization (protects memory). */
const RAW_MAX = 2000;
const rawText = z.string().max(RAW_MAX);
const money = z.union([z.number(), z.string().max(40), z.null()]);
const miles = z.union([z.number(), z.string().max(20), z.null()]);
const loadDetails = {
  trailer_id: rawText.optional(),
  deadhead_miles: miles.optional(),
  loaded_miles: miles.optional(),
  pickup_date: z.string().max(10).nullable().optional(),
  delivery_date: z.string().max(10).nullable().optional(),
};

export const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD');

export const loginSchema = z
  .object({
    username: z.string().min(1).max(64),
    password: z.string().min(1).max(256),
    /** "Keep me signed in on this computer". false: the cookie ends when the browser closes. */
    remember: z.boolean().optional(),
  })
  .strict();

export const changePasswordSchema = z
  .object({
    current_password: z.string().min(1).max(256),
    new_password: z.string().min(PASSWORD_MIN_LENGTH).max(256),
  })
  .strict();

export const truckChangesSchema = z
  .object({
    status: z.string().max(40).optional(),
    load: rawText.optional(),
    ...loadDetails,
    eta_raw: rawText.optional(),
    origin: rawText.optional(),
    destination: rawText.optional(),
    total: money.optional(),
    notes: rawText.optional(),
  })
  .strict()
  .refine((c) => Object.keys(c).length > 0, { message: 'No changes' });
export type TruckChangesInput = z.infer<typeof truckChangesSchema>;

export const truckPatchSchema = z
  .object({
    request_id: z.uuid(),
    expected_version: z.number().int().min(0),
    changes: truckChangesSchema,
  })
  .strict();
export type TruckPatchInput = z.infer<typeof truckPatchSchema>;

export const grossPutSchema = z
  .object({
    request_id: z.uuid(),
    amount: money.optional(),
    ...loadDetails,
    day_status: z.enum(DAY_STATUSES).nullable().optional(),
    load_ref: rawText.nullable().optional(),
  })
  .strict();
export type GrossPutInput = z.infer<typeof grossPutSchema>;

export const modeSchema = z.object({ mode: z.enum(SETTABLE_MODES) }).strict();

const username = z
  .string()
  .regex(/^[a-z0-9._-]{3,32}$/, 'Username: 3-32 characters, lowercase letters, digits, . _ -');

export const createUserSchema = z
  .object({
    username,
    display_name: z.string().min(1).max(80),
    role: z.enum(ROLES),
    dispatcher_id: z.string().max(20).nullable().optional(),
    dispatcher_ids: z.array(z.string().max(20)).max(20).optional(),
    read_only: z.boolean().optional(),
  })
  .strict();

export const patchUserSchema = z
  .object({
    username: username.optional(),
    display_name: z.string().min(1).max(80).optional(),
    role: z.enum(ROLES).optional(),
    dispatcher_id: z.string().max(20).nullable().optional(),
    dispatcher_ids: z.array(z.string().max(20)).max(20).optional(),
    active: z.boolean().optional(),
    read_only: z.boolean().optional(),
    reset_password: z.literal(true).optional(),
  })
  .strict();

const day = isoDay;

/** GET /api/gross/history query (CEO and admin). */
export const grossHistoryQuerySchema = z
  .object({
    from: day,
    to: day,
    dispatcher_id: z.string().max(20).optional(),
    truck_id: z.string().max(20).optional(),
    q: z.string().max(60).optional(),
    group_by: z.enum(['day', 'week', 'month', 'driver', 'truck', 'dispatcher']).default('week'),
  })
  .strict();
export type GrossHistoryQuery = z.infer<typeof grossHistoryQuerySchema>;

// Reference data (admin/ceo). Archive instead of delete: there is no DELETE route.
export const truckCreateSchema = z
  .object({
    unit: z.string().min(1).max(20),
    eq: z.string().max(40).default(''),
    dispatcher_id: z.string().max(20).nullable(),
    status: z.string().max(40).optional(),
  })
  .strict();

export const truckPatchRefSchema = z
  .object({
    unit: z.string().min(1).max(20).optional(),
    eq: z.string().max(40).optional(),
    dispatcher_id: z.string().max(20).nullable().optional(),
    sort_order: z.number().int().min(0).max(100000).optional(),
    active: z.boolean().optional(),
    /** With dispatcher_id: the first day the truck works for the new group (this week). */
    effective_day: isoDay.optional(),
  })
  .strict();

const rate = z.number().min(0).max(1_000_000);

/** A Save board row. dispatcher_id: admin/CEO choose the group; a dispatcher's is their own. */
export const saveCreateSchema = z
  .object({
    load_id: z.string().trim().min(1).max(40),
    driver: z.string().trim().min(1).max(80),
    day: isoDay,
    booked_rate: rate,
    driver_rate: rate,
    note: z.string().max(300).default(''),
    dispatcher_id: z.string().max(20).optional(),
  })
  .strict();

export const savePatchSchema = saveCreateSchema.partial().strict();

/**
 * Bring the old Save Board in: its link (shared with the service account) or its "Save Board"
 * tab downloaded as CSV. dry_run only reports.
 */
export const saveImportSchema = z
  .object({
    spreadsheet: z.string().trim().min(10).max(400).optional(),
    csv: z.string().min(1).max(3_000_000).optional(),
    dry_run: z.boolean().default(true),
  })
  .strict()
  .refine((b) => !!b.spreadsheet !== !!b.csv, {
    message: 'Give the link of the old board or its CSV file.',
    path: ['spreadsheet'],
  });

export const driverCreateSchema = z
  .object({
    name: z.string().min(1).max(80),
    phone: z.string().max(40).default(''),
    truck_id: z.string().max(20).nullable(),
    notes: z.string().max(300).default(''),
  })
  .strict();

export const driverPatchSchema = z
  .object({
    name: z.string().min(1).max(80).optional(),
    phone: z.string().max(40).optional(),
    truck_id: z.string().max(20).nullable().optional(),
    active: z.boolean().optional(),
    notes: z.string().max(300).optional(),
  })
  .strict();

/** What a dispatcher or updater may change on their own drivers. */
export const driverOwnPatchSchema = driverPatchSchema
  .pick({ name: true, phone: true, notes: true })
  .strict();

export const dispatcherCreateSchema = z
  .object({
    name: z.string().min(1).max(40),
    label: z.string().max(40).default(''),
    sort_order: z.number().int().min(1).max(99).optional(),
    shift_id: z.string().max(20).nullable().default(null),
  })
  .strict();

export const dispatcherPatchSchema = dispatcherCreateSchema.partial().strict();

export const shiftCreateSchema = z
  .object({
    name: z.string().min(1).max(40),
    team: z.enum(SHIFT_TEAMS),
    members: z.string().max(200).default(''),
    start_local: z
      .string()
      .regex(/^(\d{2}:\d{2})?$/)
      .default(''),
    end_local: z
      .string()
      .regex(/^(\d{2}:\d{2})?$/)
      .default(''),
    days: z.string().max(40).default(''),
  })
  .strict();

export const shiftPatchSchema = shiftCreateSchema.partial().strict();

export const statusPatchSchema = z
  .object({
    color_name: z.string().max(40).optional(),
    active: z.boolean().optional(),
  })
  .strict();

export const settingPatchSchema = z
  .object({
    setting_key: z.string().max(40),
    setting_value: z.string().max(500),
  })
  .strict();
