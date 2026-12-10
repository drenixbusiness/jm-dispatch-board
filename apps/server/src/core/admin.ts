/**
 * Admin/CEO actions: reference data, users, settings, mode. Archive first; a driver, an account
 * or an archived truck can then be deleted for good.
 * Each change is written to its Sheet tab first (synchronously), then memory, then SSE,
 * and recorded as an Events row (entity_type ref/user/setting/mode) through the outbox.
 */
import {
  addDays,
  businessDay,
  canManageUser,
  cleanText,
  mondayOf,
  type GrossDaily,
  normalizePhone,
  normalizeUnit,
  PASSWORD_MIN_LENGTH,
  SETTING_KEYS,
  type Dispatcher,
  type Driver,
  type PublicUser,
  type Role,
  type SettableMode,
  type Shift,
  type StatusRow,
  type Truck,
  type UserRecord,
} from '@jm/shared';
import { randomUUID } from 'node:crypto';
import type { z } from 'zod';
import type {
  createUserSchema,
  dispatcherCreateSchema,
  dispatcherPatchSchema,
  driverCreateSchema,
  driverPatchSchema,
  patchUserSchema,
  shiftCreateSchema,
  shiftPatchSchema,
  statusPatchSchema,
  truckCreateSchema,
  truckPatchRefSchema,
} from '@jm/shared';
import type { DB } from '../db.js';
import { HEADERS, TABS } from '../sheets/layout.js';
import { applyProtections } from '../setup/setup.js';
import { makeEvent, saveRow, type SyncEngine } from '../sync/engine.js';
import { enqueue } from '../sync/outbox.js';
import { TRUCK_DELETED } from '../sync/parse.js';
import type { SheetOps } from '../sync/sheetops.js';
import { hashPassword, tempPassword, verifyPassword } from '../auth/passwords.js';
import type { Sessions } from '../auth/sessions.js';
import type { OpsLog } from './opslog.js';
import { AppError, grossSheetRow } from './service.js';
import type { TruckMove } from './state.js';
import type { CellValue } from '../sheets/client.js';

/** Truck moves between groups, per truck and oldest first (see BoardState.grossOwner). */
export function loadTruckMoves(db: DB): Map<string, TruckMove[]> {
  const out = new Map<string, TruckMove[]>();
  const rows = db
    .prepare('SELECT truck_id, day, from_id, to_id FROM truck_moves ORDER BY truck_id, day')
    .all() as (TruckMove & { truck_id: string })[];
  for (const { truck_id, ...m } of rows) {
    const list = out.get(truck_id) ?? [];
    list.push(m);
    out.set(truck_id, list);
  }
  return out;
}

type Actor = { user_id: string; username: string; role: Role };

const B = (v: boolean) => (v ? 'TRUE' : 'FALSE');

function nextId(prefix: string, existing: string[], pad: number): string {
  let max = 0;
  for (const id of existing) {
    const m = new RegExp(`^${prefix}(\\d+)$`).exec(id);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return prefix + String(max + 1).padStart(pad, '0');
}

export interface AdminDeps {
  db: DB;
  engine: SyncEngine;
  ops: SheetOps;
  sessions: Sessions;
  log: OpsLog;
  emails: { owner: string; service: string };
  now?: () => Date;
}

export class AdminService {
  constructor(private readonly d: AdminDeps) {}

  private get st() {
    return this.d.engine.state;
  }
  private now(): Date {
    return this.d.now?.() ?? new Date();
  }

  private audit(
    actor: Actor,
    type: 'ref' | 'user' | 'setting' | 'mode',
    id: string,
    field: string,
    oldV: string,
    newV: string,
  ): void {
    this.d.db.transaction(() =>
      enqueue(this.d.db, {
        event: makeEvent({
          at: this.now(),
          request_id: randomUUID(),
          changed_by: actor.username,
          entity_type: type,
          entity_id: id,
          field_name: field,
          old_value: oldV,
          new_value: newV,
          source: 'BOARD',
          version: 0,
        }),
        cells: [],
      }),
    )();
  }

  private changed(what: string, structural: boolean): void {
    this.d.engine.refreshIdentity();
    if (structural) this.d.engine.needsRebuild = true;
    this.d.engine.bus.publish('ref.updated', { what });
  }

  // ---------------- trucks
  async createTruck(actor: Actor, input: z.infer<typeof truckCreateSchema>): Promise<Truck> {
    if (input.dispatcher_id && !this.st.dispatcher(input.dispatcher_id))
      throw new AppError('VAL-004');
    const ids = this.st.ref.trucks.map((t) => t.truck_id);
    const truck: Truck = {
      truck_id: nextId('T', ids, 3),
      unit: normalizeUnit(input.unit),
      eq: cleanText(input.eq),
      dispatcher_id: input.dispatcher_id,
      sort_order:
        this.st.ref.trucks.filter((t) => t.dispatcher_id === input.dispatcher_id).length + 1,
      active: true,
    };
    await this.writeTruck(truck);
    this.st.ref.trucks.push(truck);
    // The row appears on Today at the next rebuild; give it a starting state now.
    this.ensureRow(truck, input.status);
    this.audit(actor, 'ref', truck.truck_id, 'created', '', truck.unit);
    this.changed('trucks', true);
    return truck;
  }

  private ensureRow(t: Truck, status?: string): void {
    if (this.st.rows.has(t.truck_id)) return;
    const s =
      status && this.st.isActiveStatus(status)
        ? status
        : t.dispatcher_id
          ? 'RE-UPDATE'
          : 'UPCOMING';
    const row = {
      truck_id: t.truck_id,
      driver: '',
      unit: t.unit,
      eq: t.eq,
      phone: '',
      status: s,
      load: '',
      eta_raw: '',
      eta_utc: null,
      eta_stop: null,
      origin: '',
      destination: '',
      total: null,
      notes: '',
      dispatcher_id: t.dispatcher_id,
      sort_order: t.sort_order,
      version: 0,
      updated_by: 'system',
      updated_at_utc: this.now().toISOString(),
    };
    this.st.rows.set(t.truck_id, row);
    saveRow(this.d.db, row);
  }

  private writeTruck(t: Truck): Promise<void> {
    return this.d.ops.upsertRow(this.d.engine.ids.board, TABS.trucks, t.truck_id, [
      t.truck_id,
      t.unit,
      t.eq,
      t.dispatcher_id ?? '',
      t.sort_order,
      t.deleted ? TRUCK_DELETED : B(t.active),
    ]);
  }

  /** A truck the app still works with (a deleted one is only kept for Gross history). */
  private truck(id: string): Truck | undefined {
    return this.st.ref.trucks.find((t) => t.truck_id === id && !t.deleted);
  }

  async patchTruck(
    actor: Actor,
    id: string,
    input: z.infer<typeof truckPatchRefSchema>,
  ): Promise<Truck> {
    const cur = this.truck(id);
    if (!cur) throw new AppError('VAL-004');
    if (input.dispatcher_id && !this.st.dispatcher(input.dispatcher_id))
      throw new AppError('VAL-004');
    // Another group: from which day of this week (today unless chosen). The days before stay
    // with the old group in Gross.
    const moving =
      input.dispatcher_id !== undefined &&
      (input.dispatcher_id ?? null) !== (cur.dispatcher_id ?? null);
    let move: { day: string; from: string | null } | null = null;
    if (moving) {
      const today = businessDay(this.now());
      const day = input.effective_day ?? today;
      if (day < mondayOf(today) || day > today)
        throw new AppError('VAL-002', {
          field: 'effective_day',
          message: 'Choose a day of this week, up to today.',
        });
      move = { day, from: this.st.grossOwner(id, addDays(day, -1)) };
    }
    const next: Truck = {
      ...cur,
      ...(input.unit !== undefined ? { unit: normalizeUnit(input.unit) } : {}),
      ...(input.eq !== undefined ? { eq: cleanText(input.eq) } : {}),
      ...(input.dispatcher_id !== undefined ? { dispatcher_id: input.dispatcher_id } : {}),
      ...(input.sort_order !== undefined ? { sort_order: input.sort_order } : {}),
      ...(input.active !== undefined ? { active: input.active } : {}),
    };
    await this.writeTruck(next);
    for (const k of Object.keys(input) as (keyof typeof input)[]) {
      if (k === 'effective_day') continue;
      this.audit(actor, 'ref', id, `truck.${k}`, String(cur[k] ?? ''), String(next[k] ?? ''));
    }
    Object.assign(cur, next);
    if (!next.active) {
      this.st.rows.delete(id);
      this.d.db.prepare('DELETE FROM trucks_state WHERE truck_id = ?').run(id);
    } else this.ensureRow(next);
    if (move) this.recordMove(actor, id, move.day, move.from, next.dispatcher_id ?? null);
    this.changed('trucks', true);
    return next;
  }

  /**
   * Remember that the truck belongs to `to` from `day` on (moves after that day are replaced)
   * and give that group the Gross already entered for those days.
   */
  private recordMove(
    actor: Actor,
    truckId: string,
    day: string,
    from: string | null,
    to: string | null,
  ): void {
    const db = this.d.db;
    const kept = (this.st.moves.get(truckId) ?? []).filter((m) => m.day < day);
    const at = this.now();
    db.transaction(() => {
      db.prepare('DELETE FROM truck_moves WHERE truck_id = ? AND day >= ?').run(truckId, day);
      if (from !== to) {
        db.prepare(
          'INSERT INTO truck_moves(truck_id, day, from_id, to_id, at, by) VALUES(?, ?, ?, ?, ?, ?)',
        ).run(truckId, day, from, to, at.toISOString(), actor.username);
        kept.push({ day, from_id: from, to_id: to });
      }
      const rows = db
        .prepare('SELECT * FROM gross_daily WHERE truck_id = ? AND work_day >= ?')
        .all(truckId, day) as GrossDaily[];
      for (const r of rows) {
        if ((r.dispatcher_id ?? null) === to) continue;
        db.prepare(
          'UPDATE gross_daily SET dispatcher_id = ? WHERE work_day = ? AND truck_id = ?',
        ).run(to, r.work_day, truckId);
        enqueue(db, {
          event: makeEvent({
            at,
            request_id: randomUUID(),
            changed_by: actor.username,
            entity_type: 'gross',
            entity_id: `${r.work_day}|${truckId}`,
            field_name: 'dispatcher_id',
            old_value: r.dispatcher_id ?? '',
            new_value: to ?? '',
            source: 'BOARD',
            version: 0,
          }),
          cells: [
            {
              kind: 'gross',
              work_day: r.work_day,
              truck_id: truckId,
              row: grossSheetRow({ ...r, dispatcher_id: to }),
            },
          ],
        });
      }
    })();
    this.st.moves.set(truckId, kept);
  }

  /**
   * Delete an archived truck for good, with the drivers still on it: they leave the Drivers page.
   * The Trucks row stays, marked DELETED, so Gross history keeps the unit and a new truck never
   * gets this id; the drivers' rows are cleared (Gross history keeps their names).
   */
  async deleteTruck(actor: Actor, id: string): Promise<void> {
    const cur = this.truck(id);
    if (!cur) throw new AppError('VAL-004');
    if (cur.active)
      throw new AppError('VAL-002', {
        field: 'active',
        message: 'Archive the truck first. Only an archived truck can be deleted.',
      });
    const next: Truck = { ...cur, active: false, deleted: true };
    await this.writeTruck(next);
    Object.assign(cur, next);
    this.st.rows.delete(id);
    this.d.db.prepare('DELETE FROM trucks_state WHERE truck_id = ?').run(id);
    const drivers = this.st.ref.drivers.filter((d) => d.truck_id === id);
    for (const d of drivers) await this.clearDriver(actor, d);
    const names = drivers.map((d) => d.name).join(', ');
    this.audit(actor, 'ref', id, 'deleted', `unit ${cur.unit}${names ? ` (${names})` : ''}`, '');
    this.changed('trucks', true);
  }

  // ---------------- drivers
  private writeDriver(d: Driver): Promise<void> {
    return this.d.ops.upsertRow(
      this.d.engine.ids.board,
      TABS.drivers,
      d.driver_id,
      [d.driver_id, d.name, d.phone, d.truck_id ?? '', B(d.active), d.notes],
      // An older Drivers tab has no "notes" header yet: add it, or the notes would be lost.
      HEADERS.Drivers,
    );
  }

  async createDriver(actor: Actor, input: z.infer<typeof driverCreateSchema>): Promise<Driver> {
    if (input.truck_id && !this.truck(input.truck_id)) throw new AppError('VAL-004');
    const d: Driver = {
      driver_id: nextId(
        'DR',
        this.st.ref.drivers.map((x) => x.driver_id),
        3,
      ),
      name: cleanText(input.name),
      phone: normalizePhone(input.phone),
      truck_id: input.truck_id,
      active: true,
      notes: cleanText(input.notes),
    };
    await this.writeDriver(d);
    this.st.ref.drivers.push(d);
    this.audit(actor, 'ref', d.driver_id, 'created', '', d.name);
    this.changed('drivers', true);
    return d;
  }

  async patchDriver(
    actor: Actor,
    id: string,
    input: z.infer<typeof driverPatchSchema>,
  ): Promise<Driver> {
    const cur = this.st.ref.drivers.find((d) => d.driver_id === id);
    if (!cur) throw new AppError('VAL-004');
    if (input.truck_id && !this.truck(input.truck_id)) throw new AppError('VAL-004');
    const next: Driver = {
      ...cur,
      ...(input.name !== undefined ? { name: cleanText(input.name) } : {}),
      ...(input.phone !== undefined ? { phone: normalizePhone(input.phone) } : {}),
      ...(input.truck_id !== undefined ? { truck_id: input.truck_id } : {}),
      ...(input.active !== undefined ? { active: input.active } : {}),
      ...(input.notes !== undefined ? { notes: cleanText(input.notes) } : {}),
    };
    await this.writeDriver(next);
    for (const k of Object.keys(input) as (keyof Driver)[]) {
      this.audit(actor, 'ref', id, `driver.${k}`, String(cur[k] ?? ''), String(next[k] ?? ''));
    }
    Object.assign(cur, next);
    this.changed('drivers', true);
    return next;
  }

  /** Removes the driver's row (blanked, like a deleted user). Gross history keeps the name. */
  async deleteDriver(actor: Actor, id: string): Promise<void> {
    const cur = this.st.ref.drivers.find((d) => d.driver_id === id);
    if (!cur) throw new AppError('VAL-004');
    await this.clearDriver(actor, cur);
    this.changed('drivers', true);
  }

  private async clearDriver(actor: Actor, d: Driver): Promise<void> {
    await this.d.ops.upsertRow(
      this.d.engine.ids.board,
      TABS.drivers,
      d.driver_id,
      HEADERS.Drivers.map(() => ''),
    );
    const i = this.st.ref.drivers.findIndex((x) => x.driver_id === d.driver_id);
    if (i >= 0) this.st.ref.drivers.splice(i, 1);
    const truck = d.truck_id ? ` (${d.truck_id})` : '';
    this.audit(actor, 'ref', d.driver_id, 'deleted', `${d.name}${truck}`, '');
  }

  // ---------------- dispatchers
  private writeDispatcher(d: Dispatcher): Promise<void> {
    return this.d.ops.upsertRow(this.d.engine.ids.board, TABS.dispatchers, d.dispatcher_id, [
      d.dispatcher_id,
      d.name,
      d.label,
      d.sort_order,
      d.shift_id ?? '',
    ]);
  }

  async createDispatcher(
    actor: Actor,
    input: z.infer<typeof dispatcherCreateSchema>,
  ): Promise<Dispatcher> {
    const name = cleanText(input.name).toUpperCase();
    const label = cleanText(input.label) || name;
    // Two groups with one name would make the board, Gross and the user form ambiguous.
    const taken = this.st.ref.dispatchers.some(
      (x) => x.name.toUpperCase() === name || x.label.toUpperCase() === label.toUpperCase(),
    );
    if (taken)
      throw new AppError('VAL-002', { field: 'name', message: 'This group already exists.' });
    const last = Math.max(0, ...this.st.ref.dispatchers.map((x) => x.sort_order));
    const d: Dispatcher = {
      dispatcher_id: nextId(
        'D',
        this.st.ref.dispatchers.map((x) => x.dispatcher_id),
        1,
      ),
      name,
      label,
      // No number given: the new group goes after the others.
      sort_order: input.sort_order ?? Math.min(99, last + 1),
      shift_id: input.shift_id,
    };
    await this.writeDispatcher(d);
    this.st.ref.dispatchers.push(d);
    this.audit(actor, 'ref', d.dispatcher_id, 'created', '', d.name);
    this.changed('dispatchers', true);
    return d;
  }

  async patchDispatcher(
    actor: Actor,
    id: string,
    input: z.infer<typeof dispatcherPatchSchema>,
  ): Promise<Dispatcher> {
    const cur = this.st.ref.dispatchers.find((d) => d.dispatcher_id === id);
    if (!cur) throw new AppError('VAL-004');
    const rename = [input.name, input.label]
      .filter((v): v is string => !!v)
      .map((v) => cleanText(v).toUpperCase());
    const clash = this.st.ref.dispatchers.some(
      (x) =>
        x.dispatcher_id !== id &&
        rename.some((v) => v === x.name.toUpperCase() || v === x.label.toUpperCase()),
    );
    if (clash)
      throw new AppError('VAL-002', { field: 'name', message: 'This group already exists.' });
    const next: Dispatcher = {
      ...cur,
      ...input,
      shift_id: input.shift_id !== undefined ? input.shift_id : cur.shift_id,
    };
    await this.writeDispatcher(next);
    this.audit(actor, 'ref', id, 'dispatcher', JSON.stringify(cur), JSON.stringify(next));
    Object.assign(cur, next);
    this.changed('dispatchers', true);
    return next;
  }

  // ---------------- shifts
  private writeShift(s: Shift): Promise<void> {
    return this.d.ops.upsertRow(this.d.engine.ids.board, TABS.shifts, s.shift_id, [
      s.shift_id,
      s.name,
      s.team,
      s.members,
      s.start_local,
      s.end_local,
      s.days,
    ]);
  }

  async createShift(actor: Actor, input: z.infer<typeof shiftCreateSchema>): Promise<Shift> {
    const s: Shift = {
      shift_id: nextId(
        'S',
        this.st.ref.shifts.map((x) => x.shift_id),
        1,
      ),
      ...input,
    };
    await this.writeShift(s);
    this.st.ref.shifts.push(s);
    this.audit(actor, 'ref', s.shift_id, 'created', '', s.name);
    this.changed('shifts', true);
    return s;
  }

  async patchShift(
    actor: Actor,
    id: string,
    input: z.infer<typeof shiftPatchSchema>,
  ): Promise<Shift> {
    const cur = this.st.ref.shifts.find((s) => s.shift_id === id);
    if (!cur) throw new AppError('VAL-004');
    const next: Shift = { ...cur, ...input };
    await this.writeShift(next);
    this.audit(actor, 'ref', id, 'shift', JSON.stringify(cur), JSON.stringify(next));
    Object.assign(cur, next);
    this.changed('shifts', true);
    return next;
  }

  // ---------------- statuses (color / active only; the 17 codes are fixed)
  async patchStatus(
    actor: Actor,
    code: string,
    input: z.infer<typeof statusPatchSchema>,
  ): Promise<StatusRow> {
    const cur = this.st.ref.statuses.find((s) => s.code === code);
    if (!cur) throw new AppError('VAL-001');
    const next = { ...cur, ...input };
    await this.d.ops.upsertRow(this.d.engine.ids.board, TABS.statuses, code, [
      next.code,
      next.hotkey,
      next.color_name,
      next.group,
      next.sort_order,
      B(next.active),
    ]);
    this.audit(actor, 'ref', code, 'status', JSON.stringify(cur), JSON.stringify(next));
    Object.assign(cur, next);
    this.changed('statuses', false);
    return next;
  }

  // ---------------- settings
  async patchSetting(actor: Actor, key: string, value: string): Promise<void> {
    if (!(SETTING_KEYS as readonly string[]).includes(key) || key === 'mode')
      throw new AppError('PERM-001');
    if (key === 'plan_reach' && !/^\d{1,7}(\.\d{1,2})?$/.test(value.trim()))
      throw new AppError('VAL-003');
    const v = cleanText(value);
    const old = this.st.setting(key);
    await this.writeSetting(actor, key, v);
    this.audit(actor, 'setting', key, key, old, v);
    this.changed('settings', key !== 'plan_reach' && key !== 'tz');
  }

  private writeSetting(actor: Actor, key: string, value: string): Promise<void> {
    return this.d.ops
      .upsertRow(this.d.engine.ids.board, TABS.settings, key, [
        key,
        value,
        actor.username,
        this.now().toISOString(),
      ])
      .then(() => {
        this.st.ref.settings.set(key, value);
      });
  }

  // ---------------- mode
  async setMode(actor: Actor, mode: SettableMode): Promise<void> {
    const old = this.st.modeSetting;
    await this.writeSetting(actor, 'mode', mode);
    try {
      await applyProtections(
        this.d.engine.client,
        this.d.engine.ids.board,
        null,
        { dryRun: false, ownerEmail: this.d.emails.owner, serviceEmail: this.d.emails.service },
        () => undefined,
        { sheetMode: mode === 'SHEET' },
      );
    } catch (err) {
      this.d.log.warn(
        null,
        'admin.mode',
        "Rejim o'zgardi, lekin Sheet himoyasini (warning protection) yangilab bo'lmadi: sheet-mode vositasi bilan tekshiring.",
        {
          actor: actor.username,
          detail: err,
        },
      );
    }
    this.d.engine.applyModeSetting(mode);
    this.audit(actor, 'mode', 'mode', 'mode', old, mode);
    // Back to NORMAL: read first (ingest manual edits), then the writer resumes.
    if (mode === 'NORMAL') await this.d.engine.readOnce();
  }

  // ---------------- users
  publicUser(u: UserRecord): PublicUser {
    const { password_hash: _h, ...rest } = u;
    const last = this.d.db
      .prepare('SELECT last_login_at FROM logins WHERE user_id = ?')
      .get(u.user_id) as { last_login_at: string } | undefined;
    return { ...rest, last_login_at: last?.last_login_at ?? null };
  }

  listUsers(): PublicUser[] {
    return [...this.st.users.values()]
      .sort((a, b) => a.username.localeCompare(b.username))
      .map((u) => this.publicUser(u));
  }

  private writeUser(u: UserRecord): Promise<void> {
    const row: CellValue[] = HEADERS.Users.map((h) => {
      const v = u[h as keyof UserRecord];
      if (Array.isArray(v)) return v.join(',');
      if (typeof v === 'boolean') return B(v);
      return v === null || v === undefined ? '' : String(v);
    });
    return this.d.ops.upsertRow(this.d.engine.ids.users, TABS.users, u.user_id, row);
  }

  private checkDispatcher(role: Role, dispatcherId: string | null | undefined): string | null {
    if (role !== 'dispatch') return null;
    if (!dispatcherId || !this.st.dispatcher(dispatcherId)) throw new AppError('VAL-004');
    return dispatcherId;
  }

  /** Update role: the dispatcher groups the updater looks after (all must exist). */
  private checkDispatcherIds(role: Role, ids: readonly string[] | undefined): string[] {
    if (role !== 'update') return [];
    const list = [...new Set(ids ?? [])];
    if (list.some((id) => !this.st.dispatcher(id)))
      throw new AppError('VAL-004', { field: 'dispatcher_ids', message: 'Unknown dispatcher.' });
    return list;
  }

  /**
   * Guards for changing another account: nobody blocks, restricts, demotes or deletes themselves,
   * admin is the top role (only an admin changes an admin account), and the last active admin
   * stays.
   */
  private guardTarget(
    actor: Actor,
    target: UserRecord,
    change: { removesAccess: boolean; selfAllowed?: boolean },
  ): void {
    if (!canManageUser(actor.role, target.role))
      throw new AppError('PERM-003', { message: 'Only an admin can change an admin account.' });
    if (!change.removesAccess) return;
    if (target.user_id === actor.user_id && !change.selfAllowed)
      throw new AppError('PERM-003', { message: "You can't do this to your own account." });
    if (target.role === 'admin') {
      const others = [...this.st.users.values()].filter(
        (u) => u.user_id !== target.user_id && u.active && !u.read_only && u.role === 'admin',
      );
      if (others.length === 0)
        throw new AppError('PERM-003', {
          message: 'This is the last active admin account. Create another admin first.',
        });
    }
  }

  async createUser(
    actor: Actor,
    input: z.infer<typeof createUserSchema>,
  ): Promise<{ user: PublicUser; temp_password: string }> {
    if (!canManageUser(actor.role, input.role))
      throw new AppError('PERM-003', { message: 'Only an admin can create an admin account.' });
    if (this.st.users.has(input.username)) {
      throw new AppError('VAL-002', {
        field: 'username',
        message: 'This username is already taken.',
      });
    }
    const pw = tempPassword();
    const now = this.now().toISOString();
    const ids = [...this.st.users.values()].map((u) => u.user_id);
    const u: UserRecord = {
      user_id: nextId('U', ids, 3),
      username: input.username,
      display_name: cleanText(input.display_name),
      password_hash: await hashPassword(pw),
      role: input.role,
      dispatcher_id: this.checkDispatcher(input.role, input.dispatcher_id),
      dispatcher_ids: this.checkDispatcherIds(input.role, input.dispatcher_ids),
      active: true,
      read_only: input.read_only ?? false,
      must_change_password: true,
      created_at: now,
      updated_at: now,
    };
    await this.writeUser(u);
    this.st.users.set(u.username, u);
    this.audit(actor, 'user', u.user_id, 'created', '', `${u.username} (${u.role})`);
    this.d.log.info(
      'admin.user_create',
      `Yangi foydalanuvchi yaratildi: ${u.username} (${u.role}).`,
      { actor: actor.username, upload: true },
    );
    return { user: this.publicUser(u), temp_password: pw };
  }

  async patchUser(
    actor: Actor,
    userId: string,
    input: z.infer<typeof patchUserSchema>,
  ): Promise<{ user: PublicUser; temp_password?: string }> {
    const cur = this.st.userById(userId);
    if (!cur) throw new AppError('VAL-004');
    const role = input.role ?? cur.role;
    const demoted = role !== cur.role && (cur.role === 'admin' || cur.role === 'ceo');
    this.guardTarget(actor, cur, {
      removesAccess: input.active === false || input.read_only === true || demoted,
    });
    if (!canManageUser(actor.role, role))
      throw new AppError('PERM-003', { message: 'Only an admin can make an admin account.' });
    if (input.username !== undefined && input.username !== cur.username) {
      if (this.st.users.has(input.username))
        throw new AppError('VAL-002', {
          field: 'username',
          message: 'This username is already taken.',
        });
    }
    const next: UserRecord = {
      ...cur,
      ...(input.username !== undefined ? { username: input.username } : {}),
      ...(input.display_name !== undefined ? { display_name: cleanText(input.display_name) } : {}),
      role,
      dispatcher_id: this.checkDispatcher(
        role,
        input.dispatcher_id !== undefined ? input.dispatcher_id : cur.dispatcher_id,
      ),
      dispatcher_ids: this.checkDispatcherIds(
        role,
        input.dispatcher_ids !== undefined ? input.dispatcher_ids : cur.dispatcher_ids,
      ),
      ...(input.active !== undefined ? { active: input.active } : {}),
      ...(input.read_only !== undefined ? { read_only: input.read_only } : {}),
      updated_at: this.now().toISOString(),
    };
    let temp: string | undefined;
    if (input.reset_password) {
      temp = tempPassword();
      next.password_hash = await hashPassword(temp);
      next.must_change_password = true;
    }
    await this.writeUser(next);
    if (next.username !== cur.username) this.st.users.delete(cur.username);
    this.st.users.set(next.username, next);
    if (!next.active || input.reset_password || input.role !== undefined)
      this.d.sessions.revokeAllForUser(next.user_id);
    for (const k of Object.keys(input)) {
      this.audit(
        actor,
        'user',
        userId,
        k,
        k === 'reset_password' ? '' : String(cur[k as keyof UserRecord] ?? ''),
        k === 'reset_password' ? 'reset' : String(next[k as keyof UserRecord] ?? ''),
      );
    }
    this.d.log.info(
      'admin.user_update',
      `Foydalanuvchi o'zgartirildi: ${next.username} (${Object.keys(input).join(', ')}).`,
      {
        actor: actor.username,
        upload: true,
      },
    );
    return { user: this.publicUser(next), ...(temp ? { temp_password: temp } : {}) };
  }

  /**
   * Delete an account for good: its row in the Users sheet is cleared and its sessions end.
   * (Blocking with active=false keeps the account and its history; prefer it.)
   */
  async deleteUser(actor: Actor, userId: string): Promise<void> {
    const cur = this.st.userById(userId);
    if (!cur) throw new AppError('VAL-004');
    this.guardTarget(actor, cur, { removesAccess: true });
    await this.d.ops.upsertRow(
      this.d.engine.ids.users,
      TABS.users,
      cur.user_id,
      HEADERS.Users.map(() => ''),
    );
    this.st.users.delete(cur.username);
    this.d.sessions.revokeAllForUser(cur.user_id);
    this.audit(actor, 'user', cur.user_id, 'deleted', `${cur.username} (${cur.role})`, '');
    this.d.log.info('admin.user_delete', `Foydalanuvchi o'chirildi: ${cur.username}.`, {
      actor: actor.username,
      upload: true,
    });
  }

  /** The user changes their own password (also the forced change at first login). */
  async changeOwnPassword(
    userId: string,
    current: string,
    next: string,
    keepToken: string,
  ): Promise<UserRecord> {
    const u = this.st.userById(userId);
    if (!u) throw new AppError('AUTH-003');
    if (!(await verifyPassword(u.password_hash, current))) throw new AppError('AUTH-001');
    if (next.length < PASSWORD_MIN_LENGTH || next === current) {
      throw new AppError('AUTH-005', {
        field: 'new_password',
        message: `Use at least ${PASSWORD_MIN_LENGTH} characters, different from the current password.`,
      });
    }
    const updated: UserRecord = {
      ...u,
      password_hash: await hashPassword(next),
      must_change_password: false,
      updated_at: this.now().toISOString(),
    };
    await this.writeUser(updated);
    this.st.users.set(updated.username, updated);
    this.d.sessions.revokeAllForUser(u.user_id, keepToken);
    this.audit(
      { user_id: u.user_id, username: u.username, role: u.role },
      'user',
      u.user_id,
      'password',
      '',
      'changed',
    );
    return updated;
  }
}
