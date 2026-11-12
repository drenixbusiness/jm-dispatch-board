/**
 * Permission matrix (brief section 6.6). Enforced on the server for every request;
 * the client uses the same functions only to show read-only cues.
 */
import type { Role } from '../enums.js';
import { WORKING_FIELDS } from '../enums.js';
import type { ErrorCode } from '../errors.js';
import { UPCOMING } from '../statuses.js';

export interface Actor {
  role: Role;
  dispatcher_id: string | null;
}

export type Action =
  | 'board.view'
  | 'yesterday.view'
  | 'yesterday.edit'
  | 'truck.editWorking'
  | 'truck.editIdentity'
  | 'truck.manage'
  | 'gross.view'
  | 'gross.edit'
  | 'ref.manage'
  | 'users.manage'
  | 'mode.switch'
  | 'admin.details'
  | 'alerts.basic';

const ALL: readonly Role[] = ['dispatch', 'update', 'afterhours', 'admin', 'ceo'];
const ADMINS: readonly Role[] = ['admin', 'ceo'];

const MATRIX: Record<Action, readonly Role[]> = {
  'board.view': ALL,
  'yesterday.view': ALL,
  'yesterday.edit': [],
  // dispatch: own group only, checked in canEditTruckRow
  'truck.editWorking': ALL,
  'truck.editIdentity': ADMINS,
  'truck.manage': ADMINS,
  'gross.view': ALL,
  'gross.edit': ALL,
  'ref.manage': ADMINS,
  'users.manage': ADMINS,
  'mode.switch': ADMINS,
  'admin.details': ADMINS,
  'alerts.basic': ALL,
};

export function can(role: Role, action: Action): boolean {
  return MATRIX[action].includes(role);
}

export function isAdmin(role: Role): boolean {
  return ADMINS.includes(role);
}

/** Can this actor edit working fields of this row (ignoring which fields)? */
export function canEditTruckRow(
  actor: Actor,
  row: { dispatcher_id: string | null; status: string },
): boolean {
  if (actor.role !== 'dispatch') return can(actor.role, 'truck.editWorking');
  if (!actor.dispatcher_id) return false;
  if (row.status === UPCOMING || row.dispatcher_id === null) return false;
  return row.dispatcher_id === actor.dispatcher_id;
}

/**
 * Check a truck-state change. Returns null if allowed, or the error code.
 * Field check comes first (PERM-001), then the group check (PERM-002).
 * A dispatch user may not set a truck to UPCOMING (that would move it out of their group).
 */
export function checkTruckEdit(
  actor: Actor,
  row: { dispatcher_id: string | null; status: string },
  fields: readonly string[],
  newStatus?: string,
): ErrorCode | null {
  for (const f of fields) {
    if (!(WORKING_FIELDS as readonly string[]).includes(f)) return 'PERM-001';
  }
  if (!canEditTruckRow(actor, row)) return 'PERM-002';
  if (actor.role === 'dispatch' && newStatus === UPCOMING) return 'PERM-001';
  return null;
}
