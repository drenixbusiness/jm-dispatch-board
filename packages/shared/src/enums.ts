export const ROLES = ['dispatch', 'update', 'afterhours', 'admin', 'ceo'] as const;
export type Role = (typeof ROLES)[number];

export const MODES = ['NORMAL', 'DEGRADED', 'SHEET'] as const;
export type Mode = (typeof MODES)[number];
/** Only these can be set by a person; DEGRADED is automatic. */
export const SETTABLE_MODES = ['NORMAL', 'SHEET'] as const;
export type SettableMode = (typeof SETTABLE_MODES)[number];

export const EVENT_SOURCES = ['BOARD', 'SHEET', 'SYSTEM'] as const;
export type EventSource = (typeof EVENT_SOURCES)[number];

export const DAY_STATUSES = [
  'ENROUTE',
  'HOME',
  'SHOP',
  'REST',
  'VACATION',
  'STUCK',
  'NO_LOAD',
  'LOAD_ISSUE',
] as const;
export type DayStatus = (typeof DAY_STATUSES)[number];

export const SHIFT_TEAMS = ['dispatch', 'update', 'afterhours'] as const;
export type ShiftTeam = (typeof SHIFT_TEAMS)[number];

export const LOAD_DETAIL_FIELDS = [
  'trailer_id',
  'deadhead_miles',
  'loaded_miles',
  'pickup_date',
  'delivery_date',
] as const;

/** Today columns a person may edit (on the board, or by hand in SHEET mode). */
export const WORKING_FIELDS = [
  'status',
  'load',
  'eta_raw',
  'origin',
  'destination',
  'total',
  'notes',
  ...LOAD_DETAIL_FIELDS,
] as const;
export type WorkingField = (typeof WORKING_FIELDS)[number];

/** Identity columns, admin/ceo only. */
export const IDENTITY_FIELDS = ['driver', 'unit', 'eq', 'phone'] as const;
export type IdentityField = (typeof IDENTITY_FIELDS)[number];

export const TEXT_LIMITS = {
  load: 60,
  trailer_id: 60,
  eta_raw: 80,
  origin: 80,
  destination: 80,
  notes: 200,
  driver: 120,
  unit: 20,
  eq: 40,
  load_ref: 60,
  name: 80,
  setting_value: 500,
} as const;

export const SETTING_KEYS = [
  'mode',
  'plan_reach',
  'tz',
  'company_name',
  'mc',
  'usdot',
  'emails',
  'phones',
  'address',
] as const;
export type SettingKey = (typeof SETTING_KEYS)[number];

export const DEFAULT_SETTINGS: Record<SettingKey, string> = {
  mode: 'NORMAL',
  plan_reach: '8000',
  tz: 'America/Chicago',
  company_name: 'Joshua Meuzelaar LLC',
  mc: '1031523',
  usdot: '3268702',
  emails: 'operations@jdmcofreight.com, jdmcofreightllc@gmail.com',
  phones: '(630) 270-6419, (331) 264-5850',
  address: '21W311 AHLSTRAND RD LOMBARD, IL 60148',
};

export const BUSINESS_TZ = 'America/Chicago';
export const OWNER_TZ = 'Asia/Tashkent';
export const PASSWORD_MIN_LENGTH = 10;
