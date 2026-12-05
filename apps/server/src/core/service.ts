/**
 * Write path (brief 5.1): permission + validation + version check, then ONE SQLite
 * transaction (outbox events + row state + idempotency record), then memory, then SSE.
 */
import {
  addDays,
  businessDay,
  checkGrossEdit,
  checkLoadDetails,
  checkTruckEdit,
  LOAD_DETAIL_FIELDS,
  mondayOf,
  ERRORS,
  uiText,
  validateGross,
  validateTruckChanges,
  type ErrorCode,
  type GrossDaily,
  type GrossPutInput,
  type LoadDetails,
  type LoadListRow,
  type TruckPatchInput,
  type TruckRow,
  type UserRecord,
  WORKING_FIELDS,
} from '@jm/shared';
import type { DB } from '../db.js';
import type { EventBus } from './bus.js';
import type { BoardState } from './state.js';
import { enqueue } from '../sync/outbox.js';
import { canonicalOf, cellValueOf, makeEvent, saveRow } from '../sync/engine.js';
import type { TodayCol } from '../sheets/layout.js';

export class AppError extends Error {
  constructor(
    readonly code: ErrorCode,
    readonly extra: { max?: number; field?: string; current?: unknown; message?: string } = {},
  ) {
    super(extra.message ?? uiText(code, { max: extra.max }));
  }
  get http(): number {
    return ERRORS[this.code].http ?? 500;
  }
}

export interface PatchResult {
  status: number;
  body: { row: TruckRow; warnings: { code: ErrorCode; message: string }[] };
}

type Actor = Pick<UserRecord, 'user_id' | 'username' | 'role' | 'dispatcher_id'> &
  Partial<Pick<UserRecord, 'dispatcher_ids' | 'read_only'>>;

export class BoardService {
  constructor(
    private readonly db: DB,
    private readonly state: BoardState,
    private readonly bus: EventBus,
    private readonly now: () => Date = () => new Date(),
  ) {}

  private cachedResponse(requestId: string): { status: number; body: unknown } | null {
    const r = this.db
      .prepare('SELECT status_code, body_json FROM requests WHERE request_id = ?')
      .get(requestId) as { status_code: number; body_json: string } | undefined;
    return r ? { status: r.status_code, body: JSON.parse(r.body_json) } : null;
  }

  /** PATCH /trucks/:id/state */
  patchTruck(
    actor: Actor,
    truckId: string,
    input: TruckPatchInput,
    requestId = input.request_id,
  ): PatchResult {
    const row = this.state.rows.get(truckId);
    if (row && !this.state.canSeeRow(actor.role, row)) throw new AppError('PERM-002');
    // Idempotency: a repeated request_id returns the original result.
    const cached = this.cachedResponse(input.request_id);
    if (cached) return cached as PatchResult;

    if (this.state.mode === 'SHEET') throw new AppError('MODE-001');
    if (!row) throw new AppError('VAL-004');

    const fields = Object.keys(input.changes);
    const v = validateTruckChanges(input.changes, {
      isActiveStatus: this.state.isActiveStatus,
      now: this.now(),
    });
    const perm = checkTruckEdit(actor, row, fields, v.ok ? v.value.status : undefined);
    if (perm) throw new AppError(perm);
    if (!v.ok) throw new AppError(v.code, { max: v.max, field: v.field });
    if (input.expected_version !== row.version)
      throw new AppError('VER-001', { current: this.state.rowFor(actor, { ...row }) });

    const next: TruckRow = { ...row, ...v.value };
    const loadError = checkLoadDetails(row.load, next.load, next, v.value);
    if (loadError) throw new AppError(loadError.code, { field: loadError.field });
    const changed = (WORKING_FIELDS as readonly string[]).filter(
      (f) => canonicalOf(row, f as TodayCol) !== canonicalOf(next, f as TodayCol),
    ) as TodayCol[];
    const at = this.now();
    if (changed.length > 0) {
      next.version = row.version + 1;
      next.updated_by = actor.username;
      next.updated_at_utc = at.toISOString();
    }
    const body = {
      row: next,
      warnings: v.warnings.map((code) => ({ code, message: ERRORS[code].ui })),
    };

    this.db.transaction(() => {
      changed.forEach((f, i) => {
        const cells: {
          kind: 'today';
          truck_id: string;
          col: TodayCol;
          value: ReturnType<typeof cellValueOf>;
        }[] = [{ kind: 'today', truck_id: truckId, col: f, value: cellValueOf(next, f) }];
        if (i === changed.length - 1) {
          cells.push(
            { kind: 'today', truck_id: truckId, col: 'version', value: next.version },
            { kind: 'today', truck_id: truckId, col: 'updated_by', value: next.updated_by },
            { kind: 'today', truck_id: truckId, col: 'updated_at_utc', value: next.updated_at_utc },
          );
        }
        enqueue(this.db, {
          event: makeEvent({
            at,
            request_id: requestId,
            changed_by: actor.username,
            entity_type: 'truck',
            entity_id: truckId,
            field_name: f,
            old_value: canonicalOf(row, f),
            new_value: canonicalOf(next, f),
            source: 'BOARD',
            version: next.version,
          }),
          cells,
        });
      });
      if (changed.length > 0) saveRow(this.db, next);
      this.db
        .prepare(
          'INSERT INTO requests(request_id, user_id, status_code, body_json, created_at) VALUES(?,?,?,?,?)',
        )
        .run(input.request_id, actor.user_id, 200, JSON.stringify(body), at.toISOString());
    })();

    // Only after the commit: memory, then everyone else.
    if (changed.length > 0) {
      this.state.rows.set(truckId, next);
      this.bus.publish('truck.updated', { row: next, by: actor.username, fields: changed });
    }
    return { status: 200, body };
  }

  /** PUT /gross/:day/:truckId. Last write wins; every change is an Events row. */
  putGross(
    actor: Actor,
    day: string,
    truckId: string,
    input: GrossPutInput,
  ): { status: number; body: GrossDaily } {
    const cached = this.cachedResponse(input.request_id);
    if (cached) return cached as { status: number; body: GrossDaily };
    const truck = this.state.ref.trucks.find((t) => t.truck_id === truckId);
    const live = this.state.rows.get(truckId);
    if (!truck && !live) throw new AppError('VAL-004');
    const group = this.state.grossGroupOf(truckId);
    const thisMonday = mondayOf(businessDay(this.now()));
    const perm = checkGrossEdit(actor, group, day, thisMonday);
    if (perm) throw new AppError(perm);
    if (this.state.mode === 'SHEET') throw new AppError('MODE-001');
    const v = validateGross(input);
    if (!v.ok) throw new AppError(v.code, { max: v.max, field: v.field });

    const prev = this.getGross(day, truckId);
    const at = this.now();
    const next: GrossDaily = {
      work_day: day,
      truck_id: truckId,
      amount: v.value.amount !== undefined ? v.value.amount : (prev?.amount ?? null),
      miles: prev?.miles ?? null,
      trailer_id: v.value.trailer_id ?? prev?.trailer_id ?? '',
      deadhead_miles:
        v.value.deadhead_miles !== undefined
          ? v.value.deadhead_miles
          : (prev?.deadhead_miles ?? null),
      loaded_miles:
        v.value.loaded_miles !== undefined ? v.value.loaded_miles : (prev?.loaded_miles ?? null),
      pickup_date:
        v.value.pickup_date !== undefined ? v.value.pickup_date : (prev?.pickup_date ?? null),
      delivery_date:
        v.value.delivery_date !== undefined ? v.value.delivery_date : (prev?.delivery_date ?? null),
      day_status: (v.value.day_status !== undefined
        ? v.value.day_status
        : (prev?.day_status ?? null)) as GrossDaily['day_status'],
      load_ref: v.value.load_ref !== undefined ? v.value.load_ref : (prev?.load_ref ?? ''),
      updated_by: actor.username,
      updated_at: at.toISOString(),
      // History keeps who the truck belonged to when the entry was first made.
      dispatcher_id: prev ? prev.dispatcher_id : group,
      driver: prev?.driver || (live?.driver ?? ''),
    };
    const loadError = checkLoadDetails(prev?.load_ref ?? '', next.load_ref, next, v.value);
    if (loadError) throw new AppError(loadError.code, { field: loadError.field });
    // Historical entries have only a total. Keep it until the dispatcher supplies a split.
    if (typeof next.deadhead_miles === 'number' || typeof next.loaded_miles === 'number') {
      next.miles = (next.deadhead_miles ?? 0) + (next.loaded_miles ?? 0);
    } else if (typeof prev?.deadhead_miles === 'number' || typeof prev?.loaded_miles === 'number') {
      next.miles = null;
    }
    const fields = (
      ['amount', 'miles', 'day_status', 'load_ref', ...LOAD_DETAIL_FIELDS] as const
    ).filter((f) => String(prev?.[f] ?? '') !== String(next[f] ?? ''));
    const rowVals = [
      next.work_day,
      next.truck_id,
      next.amount,
      next.miles,
      next.day_status ?? '',
      next.load_ref,
      next.updated_by,
      next.updated_at,
      next.dispatcher_id ?? '',
      next.driver,
      ...LOAD_DETAIL_FIELDS.map((f) => next[f] ?? null),
    ];
    this.db.transaction(() => {
      if (fields.length > 0) {
        this.db
          .prepare(
            `INSERT INTO gross_daily(work_day, truck_id, amount, miles, day_status, load_ref, updated_by, updated_at, dispatcher_id, driver,
                                    trailer_id, deadhead_miles, loaded_miles, pickup_date, delivery_date)
             VALUES(@work_day,@truck_id,@amount,@miles,@day_status,@load_ref,@updated_by,@updated_at,@dispatcher_id,@driver,
                    @trailer_id,@deadhead_miles,@loaded_miles,@pickup_date,@delivery_date)
             ON CONFLICT(work_day, truck_id) DO UPDATE SET amount=excluded.amount, miles=excluded.miles,
             day_status=excluded.day_status, load_ref=excluded.load_ref, updated_by=excluded.updated_by,
             updated_at=excluded.updated_at, dispatcher_id=excluded.dispatcher_id, driver=excluded.driver,
             trailer_id=excluded.trailer_id, deadhead_miles=excluded.deadhead_miles, loaded_miles=excluded.loaded_miles,
             pickup_date=excluded.pickup_date, delivery_date=excluded.delivery_date`,
          )
          .run(next);
        // A change to an archived week: its archive tab is written again.
        if (day < thisMonday)
          this.db.prepare('UPDATE gross_archive SET dirty = 1 WHERE week = ?').run(mondayOf(day));
        fields.forEach((f, i) =>
          enqueue(this.db, {
            event: makeEvent({
              at,
              request_id: input.request_id,
              changed_by: actor.username,
              entity_type: 'gross',
              entity_id: `${day}|${truckId}`,
              field_name: f,
              old_value: String(prev?.[f] ?? ''),
              new_value: String(next[f] ?? ''),
              source: 'BOARD',
              version: 0,
            }),
            cells:
              i === fields.length - 1
                ? [{ kind: 'gross', work_day: day, truck_id: truckId, row: rowVals }]
                : [],
          }),
        );
      }
      this.db
        .prepare(
          'INSERT INTO requests(request_id, user_id, status_code, body_json, created_at) VALUES(?,?,?,?,?)',
        )
        .run(input.request_id, actor.user_id, 200, JSON.stringify(next), at.toISOString());
    })();
    if (fields.length > 0)
      this.bus.publish('gross.updated', { row: next, by: actor.username, fields });
    return { status: 200, body: next };
  }

  getGross(day: string, truckId: string): GrossDaily | null {
    const r = this.db
      .prepare('SELECT * FROM gross_daily WHERE work_day = ? AND truck_id = ?')
      .get(day, truckId) as GrossDaily | undefined;
    return r ?? null;
  }

  listLoads(source: 'board' | 'gross'): LoadListRow[] {
    const dispatcher = (id: string | null) => {
      const group = this.state.dispatcher(id);
      return group?.label || group?.name || 'Unassigned';
    };
    const details = ({
      trailer_id,
      deadhead_miles,
      loaded_miles,
      pickup_date,
      delivery_date,
    }: Partial<LoadDetails>) => ({
      trailer_id,
      deadhead_miles,
      loaded_miles,
      pickup_date,
      delivery_date,
    });
    if (source === 'board') {
      return this.state
        .orderedRows()
        .filter((r) => r.load.trim())
        .map((r) => ({
          ...details(r),
          load_id: r.load,
          truck_id: r.truck_id,
          driver: r.driver,
          unit: r.unit,
          dispatcher: dispatcher(r.dispatcher_id),
        }));
    }
    const week = mondayOf(businessDay(this.now()));
    const units = new Map(this.state.ref.trucks.map((t) => [t.truck_id, t.unit]));
    return this.grossRange(week, addDays(week, 6))
      .reverse()
      .filter((row) => row.load_ref.trim())
      .map((row) => ({
        ...details(row),
        load_id: row.load_ref,
        truck_id: row.truck_id,
        work_day: row.work_day,
        driver: row.driver || this.state.rows.get(row.truck_id)?.driver || '',
        unit: units.get(row.truck_id) ?? '',
        dispatcher: dispatcher(row.dispatcher_id),
      }));
  }

  grossRange(fromDay: string, toDay: string): GrossDaily[] {
    return this.db
      .prepare(
        'SELECT * FROM gross_daily WHERE work_day >= ? AND work_day <= ? ORDER BY work_day, truck_id',
      )
      .all(fromDay, toDay) as GrossDaily[];
  }
}
