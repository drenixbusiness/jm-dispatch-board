/**
 * Permission matrix (brief section 6.6, with the owner's changes of 2026-11-12, see DECISIONS.md).
 * Enforced on the server for every request; the client uses the same functions only to show
 * read-only cues.
 *
 * Board rows (working fields):
 * - dispatch: own group only, all working fields.
 * - update: only the groups assigned to the updater (`dispatcher_ids`), only Status, ETA, Notes.
 * - afterhours: assigned, active-board rows, except Gross fields.
 * - admin, ceo: every truck, all working fields, including UPCOMING.
 * Gross (owner, 2026-12-03): dispatch sees and edits only own group's trucks (edits in the current
 * week); admin and ceo see and edit every truck in any week; update and afterhours do not see
 * Gross at all. Gross history: admin and ceo only.
 * Users: admin is the top role. A CEO manages every account except admin accounts and cannot
 * give anyone the admin role; only an admin changes an admin account.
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
  | 'board.upcoming'
  | 'yesterday.view'
  | 'yesterday.edit'
  | 'truck.editWorking'
  | 'truck.editIdentity'
  | 'truck.manage'
  | 'gross.view'
  | 'gross.edit'
  | 'gross.history'
  | 'loads.view'
  | 'ceo.dashboard'
  | 'ref.manage'
  | 'drivers.edit'
  | 'save.view'
  | 'save.edit'
  | 'users.manage'
  | 'mode.switch'
  | 'admin.details'
  | 'admin.metrics';

const ALL: readonly Role[] = ['dispatch', 'update', 'afterhours', 'admin', 'ceo'];
const ADMINS: readonly Role[] = ['admin', 'ceo'];

const MATRIX: Record<Action, readonly Role[]> = {
  'board.view': ALL,
  'board.upcoming': ADMINS,
  'yesterday.view': ALL,
  'yesterday.edit': [],
  // dispatch: own group; update: assigned groups. Checked in canEditTruckRow.
  'truck.editWorking': ALL,
  'truck.editIdentity': ADMINS,
  'truck.manage': ADMINS,
  // dispatch: own group only. Checked in canSeeGross.
  'gross.view': ['dispatch', 'admin', 'ceo'],
  // dispatch: own group, current week. Checked in checkGrossEdit.
  'gross.edit': ['dispatch', 'admin', 'ceo'],
  'gross.history': ADMINS,
  'loads.view': ADMINS,
  'ceo.dashboard': ADMINS,
  'ref.manage': ADMINS,
  // Name and phone of a driver. dispatch: own group; update: assigned groups. canEditDriver.
  // Moving, archiving and deleting drivers stays with ref.manage (admin, CEO).
  'drivers.edit': ['dispatch', 'update', 'admin', 'ceo'],
  // Save board (owner, 2026-12-09): a dispatcher sees and changes own group's rows only;
  // admin and CEO see every group in one table and change any row. canEditSave.
  'save.view': ['dispatch', 'admin', 'ceo'],
  'save.edit': ['dispatch', 'admin', 'ceo'],
  'users.manage': ADMINS,
  'mode.switch': ADMINS,
  'admin.details': ['admin'],
  'admin.metrics': ['admin'],
};

export function can(role: Role, action: Action): boolean {
  return MATRIX[action].includes(role);
}

export function isAdmin(role: Role): boolean {
  return ADMINS.includes(role);
}

/** The board groups upcoming and unassigned trucks in the same section. */
export function isUpcomingRow(
  row: { dispatcher_id: string | null; status: string },
  knownDispatchers?: ReadonlySet<string>,
): boolean {
  return (
    row.status === UPCOMING ||
    !row.dispatcher_id ||
    knownDispatchers?.has(row.dispatcher_id) === false
  );
}

/** May this actor see the Gross of a truck in this group? Dispatch: own group only. */
export function canSeeGross(
  actor: Pick<Actor, 'role' | 'dispatcher_id'>,
  truckDispatcherId: string | null,
): boolean {
  if (!can(actor.role, 'gross.view')) return false;
  if (actor.role === 'dispatch')
    return !!actor.dispatcher_id && truckDispatcherId === actor.dispatcher_id;
  return true;
}

/**
 * May this actor edit (name, phone) a driver whose truck is in this group?
 * Admin and CEO: every driver. Dispatch: own group. Update: assigned groups. Not view-only.
 */
export function canEditDriver(
  actor: Pick<Actor, 'role' | 'dispatcher_id' | 'dispatcher_ids' | 'read_only'>,
  truckDispatcherId: string | null,
): boolean {
  if (actor.read_only || !can(actor.role, 'drivers.edit')) return false;
  if (isAdmin(actor.role)) return true;
  if (!truckDispatcherId) return false;
  if (actor.role === 'dispatch') return actor.dispatcher_id === truckDispatcherId;
  return (actor.dispatcher_ids ?? []).includes(truckDispatcherId);
}

/** May this actor add or change a Save board row of this group? */
export function canEditSave(
  actor: Pick<Actor, 'role' | 'dispatcher_id' | 'read_only'>,
  groupId: string | null,
): boolean {
  if (actor.read_only || !can(actor.role, 'save.edit')) return false;
  if (isAdmin(actor.role)) return true;
  return !!actor.dispatcher_id && actor.dispatcher_id === groupId;
}

/** Save board amount and its kind: 0 or more is "Saved", less is "Added". */
export function saveAmount(bookedRate: number, driverRate: number): number {
  return Math.round((bookedRate - driverRate) * 100) / 100;
}
export function saveKind(amount: number): 'Saved' | 'Added' {
  return amount >= 0 ? 'Saved' : 'Added';
}

/** May an account with this role change (edit, reset, block, delete) an account of that role? */
export function canManageUser(actorRole: Role, targetRole: Role): boolean {
  if (!can(actorRole, 'users.manage')) return false;
  return actorRole === 'admin' || targetRole !== 'admin';
}

/** Roles this actor may give to an account (a CEO cannot make admins). */
export function assignableRoles(actorRole: Role): Role[] {
  if (!can(actorRole, 'users.manage')) return [];
  return ALL.filter((r) => canManageUser(actorRole, r));
}

/** Working fields of the board an updater may change. */
export const UPDATE_FIELDS = ['status', 'eta_raw', 'notes'] as const;

/** Working fields this actor may change at all (on rows they may edit). */
export function editableFields(actor: Actor): readonly string[] {
  if (actor.read_only) return [];
  if (actor.role === 'update') return UPDATE_FIELDS;
  // The board's Total is the week's Gross: only those who see Gross change it.
  if (!can(actor.role, 'gross.view')) return WORKING_FIELDS.filter((f) => f !== 'total');
  return WORKING_FIELDS;
}

/** Can this actor edit working fields of this row (ignoring which fields)? */
export function canEditTruckRow(
  actor: Actor,
  row: { dispatcher_id: string | null; status: string },
): boolean {
  if (actor.read_only) return false;
  if (!can(actor.role, 'board.upcoming') && isUpcomingRow(row)) return false;
  if (actor.role === 'dispatch' || actor.role === 'update') {
    if (actor.role === 'dispatch') return row.dispatcher_id === actor.dispatcher_id;
    return row.dispatcher_id !== null && (actor.dispatcher_ids ?? []).includes(row.dispatcher_id);
  }
  return can(actor.role, 'truck.editWorking');
}

/**
 * Check a truck-state change. Returns null if allowed, or the error code.
 * Read-only account first (PERM-004), then fields (PERM-001), then the group (PERM-002).
 * Only admin and CEO may set a truck to UPCOMING.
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
  if (!can(actor.role, 'board.upcoming') && newStatus === UPCOMING) return 'PERM-001';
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
