/**
 * Permission matrix (brief section 6.6, with the owner's changes of 2026-11-12, see DECISIONS.md).
 * Enforced on the server for every request; the client uses the same functions only to show
 * read-only cues.
 *
 * Board rows (working fields):
 * - dispatch: own group only, all working fields.
 * - update: only the groups assigned to the updater (`dispatcher_ids`), only Status, ETA, Notes.
 * - afterhours, admin, ceo: every truck, all working fields.
 * Gross: everyone sees everything; dispatch edits only own group's trucks in the current week;
 * admin and ceo edit any truck in any week; update and afterhours only look.
 * A read-only (restricted) account changes nothing.
 */
import type { Role } from '../enums.js';
import { WORKING_FIELDS } from '../enums.js';
import type { ErrorCode } from '../errors.js';
import { UPCOMING } from '../statuses.js';

export interface Actor {
  role: Role;
  dispatcher_id: string | null;
  /** Update role: assigned dispatcher groups. */
  dispatcher_ids?: readonly string[];
  read_only?: boolean;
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
  | 'gross.history'
  | 'ceo.dashboard'
  | 'ref.manage'
  | 'users.manage'
  | 'mode.switch'
  | 'admin.details'
  | 'admin.metrics'
  | 'alerts.basic';

const ALL: readonly Role[] = ['dispatch', 'update', 'afterhours', 'admin', 'ceo'];
const ADMINS: readonly Role[] = ['admin', 'ceo'];

const MATRIX: Record<Action, readonly Role[]> = {
  'board.view': ALL,
  'yesterday.view': ALL,
  'yesterday.edit': [],
  // dispatch: own group; update: assigned groups. Checked in canEditTruckRow.
  'truck.editWorking': ALL,
  'truck.editIdentity': ADMINS,
  'truck.manage': ADMINS,
  'gross.view': ALL,
  // dispatch: own group, current week. Checked in checkGrossEdit.
  'gross.edit': ['dispatch', 'admin', 'ceo'],
  'gross.history': ADMINS,
  'ceo.dashboard': ADMINS,
  'ref.manage': ADMINS,
  'users.manage': ADMINS,
  'mode.switch': ADMINS,
  'admin.details': ADMINS,
  'admin.metrics': ['admin'],
  'alerts.basic': ALL,
};

export function can(role: Role, action: Action): boolean {
  return MATRIX[action].includes(role);
}

export function isAdmin(role: Role): boolean {
  return ADMINS.includes(role);
}

/** Working fields of the board an updater may change. */
export const UPDATE_FIELDS = ['status', 'eta_raw', 'notes'] as const;

/** Working fields this actor may change at all (on rows they may edit). */
export function editableFields(actor: Actor): readonly string[] {
  if (actor.read_only) return [];
  if (actor.role === 'update') return UPDATE_FIELDS;
  return WORKING_FIELDS;
}

/** Can this actor edit working fields of this row (ignoring which fields)? */
export function canEditTruckRow(
  actor: Actor,
  row: { dispatcher_id: string | null; status: string },
): boolean {
  if (actor.read_only) return false;
  if (actor.role === 'dispatch' || actor.role === 'update') {
    if (row.status === UPCOMING || row.dispatcher_id === null) return false;
    if (actor.role === 'dispatch') return row.dispatcher_id === actor.dispatcher_id;
    return (actor.dispatcher_ids ?? []).includes(row.dispatcher_id);
  }
  return can(actor.role, 'truck.editWorking');
}

/**
 * Check a truck-state change. Returns null if allowed, or the error code.
 * Read-only account first (PERM-004), then fields (PERM-001), then the group (PERM-002).
 * Dispatch and update users may not set a truck to UPCOMING (that would move it out of the group).
 */
export function checkTruckEdit(
  actor: Actor,
  row: { dispatcher_id: string | null; status: string },
  fields: readonly string[],
  newStatus?: string,
): ErrorCode | null {
  if (actor.read_only) return 'PERM-004';
  const allowed = editableFields(actor);
  for (const f of fields) {
    if (!allowed.includes(f)) return 'PERM-001';
  }
  if (!canEditTruckRow(actor, row)) return 'PERM-002';
  if ((actor.role === 'dispatch' || actor.role === 'update') && newStatus === UPCOMING)
    return 'PERM-001';
  return null;
}

/**
 * Check a Gross change. `truckDispatcherId` is the truck's current group, `day` the work day,
 * `currentMonday` the Monday (Central) of this week.
 */
export function checkGrossEdit(
  actor: Actor,
  truckDispatcherId: string | null,
  day: string,
  currentMonday: string,
): ErrorCode | null {
  if (actor.read_only) return 'PERM-004';
  if (!can(actor.role, 'gross.edit')) return 'PERM-003';
  if (isAdmin(actor.role)) return null;
  // dispatch
  if (!actor.dispatcher_id || truckDispatcherId !== actor.dispatcher_id) return 'PERM-002';
  if (day < currentMonday) return 'PERM-005';
  return null;
}
