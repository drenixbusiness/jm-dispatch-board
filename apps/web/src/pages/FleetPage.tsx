/**
 * Drivers: every truck with its drivers, grouped by dispatcher.
 * Admin and CEO: add a driver (on a new truck or an existing one) and attach it to a dispatcher;
 * move a truck to another dispatcher; change a truck's EQ in place; edit a driver, move them to
 * another truck or out of the group; archive or delete a driver; archive a truck, and delete an
 * archived truck (with its drivers) for good.
 * Dispatchers and updaters: only their own groups, and only a driver's name and phone.
 * Writes go to the Trucks / Drivers tabs; the board picks the change up at once.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, UserPlus } from 'lucide-react';
import { Fragment, useRef, useState, type FormEvent } from 'react';
import {
  addDays,
  businessDay,
  can,
  formatDayUS,
  formatPhone,
  mondayOf,
  type Dispatcher,
  type Driver,
  type Truck,
} from '@jm/shared';
import { GroupTitle } from '../components/GroupTitle';
import { Confirm, Modal } from '../components/Modal';
import { Select } from '../components/Select';
import { titleCase, TopBar } from '../components/Shell';
import { ErrorState, Loading } from '../components/States';
import { api } from '../lib/api';
import { useErrorText, useMe } from '../lib/auth';
import { useLive } from '../lib/live';
import { useToast } from '../lib/toast';
import { useDispatchers } from './AdminUsers';

function useRefList<T>(kind: 'trucks' | 'drivers') {
  return useQuery({
    queryKey: ['ref', kind],
    queryFn: () => api<{ items: T[] }>('GET', `/ref/${kind}`),
  });
}

/**
 * EQ of a truck. Admin and CEO click it to change it in place: Enter or leaving the field saves,
 * Esc cancels. The board's EQ column follows.
 */
function EqCell({ truck, onSaved }: { truck: Truck; onSaved: () => Promise<unknown> }) {
  const toast = useToast();
  const formatError = useErrorText();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(truck.eq);
  const busy = useRef(false);
  const cancelled = useRef(false);
  const save = async () => {
    if (busy.current || cancelled.current) return;
    const next = value.trim();
    if (next === truck.eq) return setEditing(false);
    busy.current = true;
    try {
      await api('PATCH', `/ref/trucks/${truck.truck_id}`, { eq: next });
      await onSaved();
      toast({ title: `Unit ${truck.unit}: EQ ${next || 'cleared'}`, tone: 'ok' });
      setEditing(false);
    } catch (x) {
      toast({ title: 'EQ not saved', description: formatError(x), tone: 'error' });
    } finally {
      busy.current = false;
    }
  };
  if (!editing)
    return (
      <button
        type="button"
        className="group -mx-1.5 inline-flex min-w-[36px] items-center gap-1 rounded-[6px] px-1.5 py-0.5 text-left hover:bg-[var(--chip)]"
        aria-label={`Edit EQ of unit ${truck.unit}`}
        title="Edit EQ"
        onClick={() => {
          cancelled.current = false;
          setValue(truck.eq);
          setEditing(true);
        }}
      >
        {truck.eq || <span className="text-muted">—</span>}
        <Pencil size={11} className="shrink-0 opacity-0 group-hover:opacity-60" aria-hidden />
      </button>
    );
  return (
    <input
      className="input input-sm w-[70px]"
      aria-label={`EQ of unit ${truck.unit}`}
      list="eq-options"
      maxLength={40}
      autoFocus
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onBlur={() => void save()}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          void save();
        } else if (e.key === 'Escape') {
          cancelled.current = true;
          setEditing(false);
        }
      }}
    />
  );
}

function AddDriverForm({
  dispatchers,
  trucks,
  onDone,
}: {
  dispatchers: Dispatcher[];
  trucks: Truck[];
  onDone: () => void;
}) {
  const toast = useToast();
  const formatError = useErrorText();
  const [f, setF] = useState({
    name: '',
    phone: '',
    truckMode: 'new' as 'new' | 'existing',
    unit: '',
    eq: 'V',
    truck_id: '',
    dispatcher_id: '',
    notes: '',
  });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setErr(null);
    if (f.truckMode === 'existing' && !f.truck_id) return setErr('Choose the truck.');
    if (f.truckMode === 'new' && !f.dispatcher_id)
      return setErr('Choose the dispatcher of the new truck.');
    setBusy(true);
    try {
      let truckId = f.truck_id;
      if (f.truckMode === 'new') {
        const t = await api<{ item: Truck }>('POST', '/ref/trucks', {
          unit: f.unit,
          eq: f.eq,
          dispatcher_id: f.dispatcher_id || null,
        });
        truckId = t.item.truck_id;
      } else if (f.dispatcher_id) {
        const cur = trucks.find((t) => t.truck_id === truckId);
        if (cur && cur.dispatcher_id !== f.dispatcher_id)
          await api('PATCH', `/ref/trucks/${truckId}`, { dispatcher_id: f.dispatcher_id });
      }
      await api('POST', '/ref/drivers', {
        name: f.name,
        phone: f.phone,
        notes: f.notes.trim(),
        truck_id: truckId,
      });
      toast({ title: 'Driver added', tone: 'ok' });
      onDone();
    } catch (x) {
      setErr(formatError(x));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-3">
      {err && (
        <div className="rounded-[10px] bg-danger-soft px-3 py-2 text-danger" role="alert">
          {err}
        </div>
      )}
      <div className="grid grid-cols-2 gap-3">
        <label>
          <span className="label">Driver name</span>
          <input
            className="input"
            required
            value={f.name}
            onChange={(e) => setF({ ...f, name: e.target.value })}
          />
        </label>
        <label>
          <span className="label">Phone</span>
          <input
            className="input"
            inputMode="tel"
            value={f.phone}
            onChange={(e) => setF({ ...f, phone: e.target.value })}
          />
        </label>
      </div>
      <label>
        <span className="label">Additional information</span>
        <textarea
          className="input min-h-[60px] py-2"
          maxLength={300}
          placeholder="CDL, home city, languages, team or solo since…"
          value={f.notes}
          onChange={(e) => setF({ ...f, notes: e.target.value })}
        />
      </label>
      <fieldset className="flex gap-4 text-[13px]">
        <legend className="label">Truck</legend>
        <label className="flex items-center gap-2">
          <input
            type="radio"
            checked={f.truckMode === 'new'}
            onChange={() => setF({ ...f, truckMode: 'new' })}
          />
          New truck
        </label>
        <label className="flex items-center gap-2">
          <input
            type="radio"
            checked={f.truckMode === 'existing'}
            onChange={() => setF({ ...f, truckMode: 'existing' })}
          />
          Existing truck (team driver)
        </label>
      </fieldset>
      {f.truckMode === 'new' ? (
        <div className="grid grid-cols-2 gap-3">
          <label>
            <span className="label">Unit #</span>
            <input
              className="input mono"
              required
              value={f.unit}
              onChange={(e) => setF({ ...f, unit: e.target.value })}
            />
          </label>
          <label>
            <span className="label">EQ</span>
            <input
              className="input"
              value={f.eq}
              onChange={(e) => setF({ ...f, eq: e.target.value })}
            />
          </label>
        </div>
      ) : (
        <label>
          <span className="label">Truck</span>
          <Select
            label="Truck"
            value={f.truck_id}
            onChange={(v) => setF({ ...f, truck_id: v })}
            options={trucks
              .filter((t) => t.active)
              .map((t) => ({ value: t.truck_id, label: `Unit ${t.unit}`, hint: t.truck_id }))}
            className="w-full"
          />
        </label>
      )}
      <label>
        <span className="label">Dispatcher</span>
        <Select
          label="Dispatcher"
          value={f.dispatcher_id}
          onChange={(v) => setF({ ...f, dispatcher_id: v })}
          placeholder={f.truckMode === 'new' ? 'Choose…' : 'Keep the truck’s dispatcher'}
          options={[
            ...(f.truckMode === 'new' ? [] : [{ value: '', label: 'Keep the truck’s dispatcher' }]),
            ...dispatchers.map((d) => ({ value: d.dispatcher_id, label: titleCase(d.label) })),
          ]}
          className="w-full"
        />
        <span className="mt-1 block text-[11px] text-muted">
          A new truck starts as RE-UPDATE in this dispatcher’s group on the board.
        </span>
      </label>
      <button className="btn btn-primary justify-center" type="submit" disabled={busy}>
        Add driver
      </button>
    </form>
  );
}

/** Name, phone and notes of a driver: the same fields when editing and when adding one. */
function DriverFields({
  value,
  onChange,
}: {
  value: { name: string; phone: string; notes: string };
  onChange: (v: { name: string; phone: string; notes: string }) => void;
}) {
  return (
    <>
      <div className="grid grid-cols-2 gap-3">
        <label>
          <span className="label">Driver name</span>
          <input
            className="input"
            required
            value={value.name}
            onChange={(e) => onChange({ ...value, name: e.target.value })}
          />
        </label>
        <label>
          <span className="label">Phone</span>
          <input
            className="input"
            inputMode="tel"
            value={value.phone}
            onChange={(e) => onChange({ ...value, phone: e.target.value })}
          />
        </label>
      </div>
      <label>
        <span className="label">Additional information</span>
        <textarea
          className="input min-h-[60px] py-2"
          maxLength={300}
          placeholder="CDL, home city, languages, team or solo since…"
          value={value.notes}
          onChange={(e) => onChange({ ...value, notes: e.target.value })}
        />
      </label>
    </>
  );
}

/**
 * The second driver of a team: a new driver, or one who has no truck now (back from solo).
 */
function AddTeamDriver({
  truck,
  free,
  onAdded,
  onCancel,
}: {
  truck: Truck;
  free: Driver[];
  onAdded: (name: string) => void;
  onCancel: () => void;
}) {
  const formatError = useErrorText();
  const [mode, setMode] = useState<'new' | 'free'>(free.length > 0 ? 'free' : 'new');
  const [f, setF] = useState({ name: '', phone: '', notes: '' });
  const [pick, setPick] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const add = async () => {
    setErr(null);
    if (mode === 'new' && !f.name.trim()) return setErr('Type the driver name.');
    if (mode === 'free' && !pick) return setErr('Choose the driver.');
    setBusy(true);
    try {
      if (mode === 'new') {
        await api('POST', '/ref/drivers', {
          name: f.name.trim(),
          phone: f.phone.trim(),
          notes: f.notes.trim(),
          truck_id: truck.truck_id,
        });
        onAdded(f.name.trim());
      } else {
        await api('PATCH', `/ref/drivers/${pick}`, { truck_id: truck.truck_id });
        onAdded(free.find((d) => d.driver_id === pick)?.name ?? 'Driver');
      }
    } catch (x) {
      setErr(formatError(x));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col gap-3 rounded-[12px] bg-[var(--chip)] p-3" data-testid="add-team">
      <div className="font-medium">Add a driver to unit {truck.unit}</div>
      {free.length > 0 && (
        <fieldset className="flex gap-4 text-[13px]">
          <label className="flex items-center gap-2">
            <input type="radio" checked={mode === 'free'} onChange={() => setMode('free')} />
            Driver without a truck
          </label>
          <label className="flex items-center gap-2">
            <input type="radio" checked={mode === 'new'} onChange={() => setMode('new')} />
            New driver
          </label>
        </fieldset>
      )}
      {mode === 'new' ? (
        <DriverFields value={f} onChange={setF} />
      ) : (
        <Select
          label="Driver without a truck"
          value={pick}
          onChange={setPick}
          placeholder="Choose…"
          className="w-full"
          options={free.map((d) => ({
            value: d.driver_id,
            label: d.name,
            hint: formatPhone(d.phone),
          }))}
        />
      )}
      {err && (
        <span className="text-[12px] text-danger" role="alert">
          {err}
        </span>
      )}
      <div className="flex justify-end gap-2">
        <button type="button" className="btn" onClick={onCancel}>
          Cancel
        </button>
        <button type="button" className="btn btn-primary" disabled={busy} onClick={add}>
          Add to team
        </button>
      </div>
    </div>
  );
}

/**
 * Edit a driver. Everyone who may: name, phone, notes. Admin and CEO also: the truck, the team on
 * the unit (add a second driver, take one off so the other drives solo) and leaving the group.
 */
function EditDriverForm({
  driver,
  groupLabel,
  manage,
  trucks,
  drivers,
  onDone,
  onChanged,
}: {
  driver: Driver;
  groupLabel: string | null;
  manage: boolean;
  trucks: Truck[];
  /** All drivers (fresh after every change), to show the team and the drivers without a truck. */
  drivers: Driver[];
  onDone: () => void;
  /** A team change was saved: reload, keep the dialog open. */
  onChanged: () => void;
}) {
  const toast = useToast();
  const formatError = useErrorText();
  const [f, setF] = useState({
    name: driver.name,
    phone: formatPhone(driver.phone),
    notes: driver.notes ?? '',
  });
  const [truckId, setTruckId] = useState(driver.truck_id ?? '');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [addingMate, setAddingMate] = useState(false);
  const truck = trucks.find((t) => t.truck_id === driver.truck_id) ?? null;
  const mates = truck
    ? drivers.filter(
        (d) => d.active && d.truck_id === truck.truck_id && d.driver_id !== driver.driver_id,
      )
    : [];
  const free = drivers.filter((d) => d.active && !d.truck_id && d.driver_id !== driver.driver_id);

  const patch = async (id: string, body: Record<string, unknown>) => {
    setErr(null);
    setBusy(true);
    try {
      await api('PATCH', `/ref/drivers/${id}`, body);
      return true;
    } catch (x) {
      setErr(formatError(x));
      return false;
    } finally {
      setBusy(false);
    }
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!f.name.trim()) return setErr('Type the driver name.');
    const moved = manage && truckId !== (driver.truck_id ?? '');
    const body = {
      name: f.name.trim(),
      phone: f.phone.trim(),
      notes: f.notes.trim(),
      ...(moved ? { truck_id: truckId || null } : {}),
    };
    if (await patch(driver.driver_id, body)) {
      toast({ title: 'Driver saved', tone: 'ok' });
      onDone();
    }
  };
  const leave = async () => {
    if (await patch(driver.driver_id, { truck_id: null })) {
      toast({
        title:
          mates.length > 0
            ? `${driver.name} left the team`
            : `Removed from ${titleCase(groupLabel ?? 'the truck')}`,
        description:
          mates.length > 0 ? `${mates.map((m) => m.name).join(', ')} drives solo now.` : undefined,
        tone: 'ok',
      });
      onDone();
    }
  };
  const dropMate = async (m: Driver) => {
    if (await patch(m.driver_id, { truck_id: null })) {
      toast({
        title: `${m.name} left the team`,
        description: `${driver.name} drives solo now. ${m.name} is in "Drivers without a truck".`,
        tone: 'ok',
      });
      onChanged();
    }
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-3">
      {err && (
        <div className="rounded-[10px] bg-danger-soft px-3 py-2 text-danger" role="alert">
          {err}
        </div>
      )}
      <DriverFields value={f} onChange={setF} />
      {manage && (
        <label>
          <span className="label">Truck</span>
          <Select
            label={`Truck of ${driver.name}`}
            value={truckId}
            onChange={setTruckId}
            className="w-full"
            options={[
              { value: '', label: 'No truck' },
              ...trucks
                .filter((t) => t.active)
                .map((t) => ({ value: t.truck_id, label: `Unit ${t.unit}`, hint: t.truck_id })),
            ]}
          />
          <span className="mt-1 block text-[11px] text-muted">
            The driver joins the group of the truck they are on.
          </span>
        </label>
      )}
      <button className="btn btn-primary justify-center" type="submit" disabled={busy}>
        Save
      </button>

      {manage && truck && (
        <section
          className="flex flex-col gap-2 border-t border-line pt-3"
          aria-label={`Drivers of unit ${truck.unit}`}
          data-testid="team"
        >
          <div className="flex items-center gap-2">
            <span className="font-medium">Unit {truck.unit}</span>
            <span
              className="rounded-full bg-[var(--chip)] px-2 py-0.5 text-[11px] font-medium"
              data-testid="team-kind"
            >
              {mates.length > 0 ? 'Team' : 'Solo'}
            </span>
          </div>
          <ul className="flex flex-col gap-1.5 text-[13px]">
            <li className="flex items-center justify-between gap-2">
              <span>
                <b>{driver.name}</b> <span className="text-muted">(this driver)</span>
              </span>
            </li>
            {mates.map((m) => (
              <li key={m.driver_id} className="flex items-center justify-between gap-2">
                <span className="min-w-0 truncate">
                  {m.name}
                  {m.phone && <span className="mono text-muted"> · {formatPhone(m.phone)}</span>}
                  {m.notes && (
                    <span className="block truncate text-[11px] text-muted">{m.notes}</span>
                  )}
                </span>
                <button
                  type="button"
                  className="btn btn-sm shrink-0"
                  disabled={busy}
                  onClick={() => void dropMate(m)}
                >
                  Remove from team
                </button>
              </li>
            ))}
          </ul>
          {addingMate ? (
            <AddTeamDriver
              truck={truck}
              free={free}
              onCancel={() => setAddingMate(false)}
              onAdded={(name) => {
                setAddingMate(false);
                toast({
                  title: `${name} added to unit ${truck.unit}`,
                  description: 'They drive as a team now.',
                  tone: 'ok',
                });
                onChanged();
              }}
            />
          ) : (
            <button type="button" className="btn self-start" onClick={() => setAddingMate(true)}>
              <UserPlus size={14} /> Add driver (team)
            </button>
          )}
          <div className="flex items-center justify-between gap-3 pt-1 text-[12px] text-muted">
            <span>
              {mates.length > 0
                ? `Leaving the team? The other driver keeps unit ${truck.unit} and drives solo.`
                : `Not working${groupLabel ? ` for ${titleCase(groupLabel)}` : ''} any more? The truck stays in its group.`}
            </span>
            <button
              type="button"
              className="btn btn-sm shrink-0"
              disabled={busy}
              onClick={() => void leave()}
            >
              {mates.length > 0
                ? 'Leave the team'
                : `Remove from ${groupLabel ? titleCase(groupLabel) : 'truck'}`}
            </button>
          </div>
        </section>
      )}
    </form>
  );
}

const WEEKDAY = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/**
 * Move a truck (and its drivers) to another group, from a day of this week. Gross of the days
 * before stays with the old group; from that day the new group enters it.
 */
function MoveTruckForm({
  truck,
  from,
  to,
  onCancel,
  onMove,
}: {
  truck: Truck;
  from: string | null;
  to: string | null;
  onCancel: () => void;
  onMove: (day: string) => Promise<void>;
}) {
  const formatError = useErrorText();
  const today = businessDay();
  const monday = mondayOf(today);
  const days = Array.from({ length: 7 }, (_, i) => addDays(monday, i)).filter((d) => d <= today);
  const [day, setDay] = useState(today);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const fromName = from ? titleCase(from) : 'No dispatcher';
  const toName = to ? titleCase(to) : 'No dispatcher';
  const first = days.indexOf(day);
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        setErr(null);
        setBusy(true);
        onMove(day)
          .catch((x) => setErr(formatError(x)))
          .finally(() => setBusy(false));
      }}
    >
      {err && (
        <div className="rounded-[10px] bg-danger-soft px-3 py-2 text-danger" role="alert">
          {err}
        </div>
      )}
      <p className="text-text-2">
        From <b>{fromName}</b> to <b>{toName}</b>. Which day does the driver start working for{' '}
        {toName}?
      </p>
      <label>
        <span className="label">First day with {toName}</span>
        <Select
          label="First day with the new dispatcher"
          value={day}
          onChange={setDay}
          className="w-full"
          options={days.map((d, i) => ({
            value: d,
            label: `${WEEKDAY[i]} ${formatDayUS(d)}${d === today ? ' (today)' : ''}`,
          }))}
        />
      </label>
      <p className="rounded-[10px] bg-[var(--chip)] px-3 py-2 text-[12px] text-text-2">
        Gross this week:{' '}
        {first > 0 ? (
          <>
            <b>{WEEKDAY.slice(0, first).join(', ')}</b> stay with {fromName};{' '}
          </>
        ) : null}
        <b>{WEEKDAY.slice(first, 7).join(', ')}</b> go to {toName}.
        {first > 0 && ` ${fromName} can still enter its days; the rest shows N/A there.`}
      </p>
      <div className="flex justify-end gap-2">
        <button type="button" className="btn" onClick={onCancel}>
          Cancel
        </button>
        <button type="submit" className="btn btn-primary" disabled={busy}>
          Move unit {truck.unit}
        </button>
      </div>
    </form>
  );
}

export function FleetPage() {
  const formatError = useErrorText();
  const qc = useQueryClient();
  const toast = useToast();
  const me = useMe();
  // Admin and CEO manage everything here; dispatchers and updaters fix their own drivers.
  const manage = can(me.user.role, 'ref.manage');
  const disp = useDispatchers();
  const { board } = useLive();
  const trucks = useRefList<Truck>('trucks');
  const drivers = useRefList<Driver>('drivers');
  const [adding, setAdding] = useState(false);
  const [filter, setFilter] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const [archive, setArchive] = useState<{
    kind: 'trucks' | 'drivers';
    id: string;
    name: string;
  } | null>(null);
  const [editing, setEditing] = useState<Driver | null>(null);
  const [deleting, setDeleting] = useState<Driver | null>(null);
  // An archived truck to delete for good, with the drivers still on it.
  const [dropping, setDropping] = useState<{ truck: Truck; drivers: Driver[] } | null>(null);
  const [moving, setMoving] = useState<{ truck: Truck; to: string | null } | null>(null);

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['ref'] });
    void qc.invalidateQueries({ queryKey: ['board'] });
  };
  const eqSaved = () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ['ref', 'trucks'] }),
      qc.invalidateQueries({ queryKey: ['board'] }),
    ]);
  const patch = async (kind: 'trucks' | 'drivers', id: string, body: Record<string, unknown>) => {
    try {
      await api('PATCH', `/ref/${kind}/${id}`, body);
      toast({ title: 'Saved', tone: 'ok' });
      refresh();
    } catch (e) {
      toast({ title: 'Not saved', description: formatError(e), tone: 'error' });
    }
  };
  const remove = async (d: Driver) => {
    try {
      await api('DELETE', `/ref/drivers/${d.driver_id}`);
      toast({ title: `${d.name} deleted`, tone: 'ok' });
      refresh();
    } catch (e) {
      toast({ title: 'Not deleted', description: formatError(e), tone: 'error' });
    }
  };
  const removeTruck = async (t: Truck) => {
    try {
      await api('DELETE', `/ref/trucks/${t.truck_id}`);
      toast({ title: `Unit ${t.unit} deleted`, tone: 'ok' });
      refresh();
    } catch (e) {
      toast({ title: 'Not deleted', description: formatError(e), tone: 'error' });
    }
  };

  if (trucks.isLoading || drivers.isLoading || disp.isLoading) return <Loading />;
  if (trucks.error || drivers.error || disp.error)
    return (
      <>
        <TopBar title="Drivers" />
        <ErrorState
          error={trucks.error ?? drivers.error ?? disp.error}
          onRetry={() => {
            if (trucks.error) void trucks.refetch();
            if (drivers.error) void drivers.refetch();
            if (disp.error) void disp.refetch();
          }}
        />
      </>
    );
  const dispatchers = disp.data?.items ?? [];
  const allTrucks = trucks.data?.items ?? [];
  const allDrivers = drivers.data?.items ?? [];
  const s = filter.trim().toLowerCase();
  const visible = allTrucks.filter((t) => {
    if (!showArchived && !t.active) return false;
    if (!s) return true;
    const names = allDrivers
      .filter((d) => d.truck_id === t.truck_id)
      .map((d) => `${d.name} ${d.phone}`)
      .join(' ');
    return `${t.unit} ${names}`.toLowerCase().includes(s);
  });
  const groups: { id: string | null; label: string }[] = [
    ...[...dispatchers]
      .sort((a, b) => a.sort_order - b.sort_order)
      .map((d) => ({ id: d.dispatcher_id as string | null, label: d.label })),
    { id: null, label: 'No dispatcher (UPCOMING)' },
  ];
  // With "Show archived": also archived drivers who have no truck, so they can be deleted.
  const unassigned = allDrivers.filter((d) => (d.active || showArchived) && !d.truck_id);
  const eqOptions = [...new Set(allTrucks.map((t) => t.eq).filter(Boolean))].sort();

  return (
    <>
      <TopBar title="Drivers">
        <span className="text-muted">
          {allDrivers.filter((d) => d.active).length} drivers ·{' '}
          {allTrucks.filter((t) => t.active).length} trucks
        </span>
      </TopBar>
      <div className="mx-3 mt-2 flex flex-wrap items-center gap-2 sm:mx-6">
        <input
          className="input input-sm w-[240px]"
          placeholder="Search driver, unit, phone…"
          aria-label="Search drivers"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        {manage ? (
          <>
            <label className="flex items-center gap-2 text-[12px] text-text-2">
              <input
                type="checkbox"
                checked={showArchived}
                onChange={(e) => setShowArchived(e.target.checked)}
              />
              Show archived
            </label>
            <button className="btn btn-primary ml-auto" onClick={() => setAdding(true)}>
              <UserPlus size={14} /> Add driver
            </button>
          </>
        ) : (
          <span className="text-[12px] text-muted">
            Your groups only. To move or remove a driver, ask the CEO or an admin.
          </span>
        )}
      </div>
      <div
        className="flex min-h-0 flex-1 flex-col gap-3 overflow-auto px-3 pb-4 pt-3 sm:px-6 sm:pb-6"
        data-testid="fleet"
      >
        {manage && unassigned.length > 0 && (
          <section className="panel p-3 text-[13px]" aria-label="Drivers without a truck">
            <div className="mb-2">
              <b>Drivers without a truck</b>{' '}
              <span className="text-muted">
                (left a team or a group). Edit → Truck gives them a unit; on a unit of their own
                they drive solo.
              </span>
            </div>
            <ul className="flex flex-col gap-1">
              {unassigned.map((d) => (
                <li
                  key={d.driver_id}
                  className={`flex items-center gap-2 ${d.active ? '' : 'opacity-60'}`}
                >
                  <span className="min-w-0 flex-1 truncate">
                    <span className={`font-medium ${d.active ? '' : 'line-through'}`}>
                      {d.name}
                    </span>
                    {!d.active && <span className="text-muted"> (archived)</span>}
                    {d.phone && <span className="mono text-muted"> · {formatPhone(d.phone)}</span>}
                    {d.notes && <span className="text-muted"> · {d.notes}</span>}
                  </span>
                  {d.active ? (
                    <>
                      <button
                        className="btn btn-sm"
                        aria-label={`Edit ${d.name}`}
                        onClick={() => setEditing(d)}
                      >
                        Edit
                      </button>
                      <button
                        className="btn btn-sm"
                        onClick={() =>
                          setArchive({ kind: 'drivers', id: d.driver_id, name: d.name })
                        }
                      >
                        Archive
                      </button>
                    </>
                  ) : (
                    <button
                      className="btn btn-sm"
                      onClick={() => void patch('drivers', d.driver_id, { active: true })}
                    >
                      Restore
                    </button>
                  )}
                  <button
                    className="btn btn-sm !border-transparent !bg-transparent text-danger hover:!bg-danger-soft"
                    aria-label={`Delete ${d.name}`}
                    onClick={() => setDeleting(d)}
                  >
                    Delete
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
        {groups.map((g) => {
          const list = visible.filter((t) => (t.dispatcher_id ?? null) === g.id);
          if (list.length === 0) return null;
          return (
            <section key={g.id ?? 'none'} className="panel" aria-label={g.label}>
              {/* As the Board sheet titles a group: Main Disp, Main Upd, Afterhours. */}
              <div className="sticky left-0 flex justify-center border-b border-line px-3 py-2.5">
                <GroupTitle
                  group={
                    g.id ? (board?.groups.find((x) => x.dispatcher_id === g.id) ?? null) : null
                  }
                  label={g.id ? g.label : undefined}
                />
              </div>
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Driver</th>
                    <th className="w-[80px]">Unit</th>
                    <th className="w-[60px]">EQ</th>
                    <th className="w-[150px]">Phone Number</th>
                    <th className="w-[190px]">Dispatcher</th>
                    <th className="w-[1%]" aria-label="Driver actions" />
                    {manage && <th className="w-[1%]" aria-label="Truck actions" />}
                  </tr>
                </thead>
                <tbody>
                  {list.map((t) => {
                    const ds = allDrivers.filter(
                      (d) => d.truck_id === t.truck_id && (showArchived || d.active),
                    );
                    return (
                      <tr
                        key={t.truck_id}
                        data-truck={t.truck_id}
                        className={t.active ? '' : 'opacity-60'}
                      >
                        <td className="align-top font-medium">
                          {ds.length === 0 && (
                            <span className="font-normal text-muted">No driver</span>
                          )}
                          {ds.filter((d) => d.active).length > 1 && (
                            <span className="mr-1.5 rounded-full bg-[var(--chip)] px-2 py-0.5 text-[11px] font-medium">
                              Team
                            </span>
                          )}
                          {ds.map((d, i) => (
                            <Fragment key={d.driver_id}>
                              {i > 0 && ' & '}
                              <span
                                className={`whitespace-nowrap ${d.active ? '' : 'text-muted line-through'}`}
                              >
                                {d.name}
                              </span>
                            </Fragment>
                          ))}
                        </td>
                        <td className="mono align-top">{t.unit}</td>
                        <td className="align-top">
                          {manage && t.active ? <EqCell truck={t} onSaved={eqSaved} /> : t.eq}
                        </td>
                        <td className="mono whitespace-nowrap align-top">
                          {formatPhone(ds.find((d) => d.phone)?.phone ?? '')}
                        </td>
                        <td className="align-top">
                          {!manage ? (
                            <span>{titleCase(g.label)}</span>
                          ) : (
                            <Select
                              label={`Dispatcher of unit ${t.unit}`}
                              size="sm"
                              value={t.dispatcher_id ?? ''}
                              disabled={!t.active}
                              onChange={(v) => {
                                if ((v || null) !== (t.dispatcher_id ?? null))
                                  setMoving({ truck: t, to: v || null });
                              }}
                              className="w-full"
                              options={[
                                { value: '', label: 'No dispatcher' },
                                ...dispatchers.map((d) => ({
                                  value: d.dispatcher_id,
                                  label: titleCase(d.label),
                                })),
                              ]}
                            />
                          )}
                        </td>
                        <td className="align-top">
                          {ds.map((d) => (
                            <div
                              key={d.driver_id}
                              className="flex items-center justify-end gap-2 py-0.5"
                            >
                              {/* A team: say whose controls these are. */}
                              {ds.length > 1 && (
                                <span
                                  className="max-w-[150px] truncate text-[11px] text-muted"
                                  title={d.name}
                                >
                                  {d.name}
                                </span>
                              )}
                              {d.active && (
                                <button
                                  className="btn btn-sm"
                                  aria-label={`Edit ${d.name}`}
                                  onClick={() => setEditing(d)}
                                >
                                  Edit
                                </button>
                              )}
                              {manage &&
                                (d.active ? (
                                  <button
                                    className="btn btn-sm"
                                    onClick={() =>
                                      setArchive({ kind: 'drivers', id: d.driver_id, name: d.name })
                                    }
                                  >
                                    Archive
                                  </button>
                                ) : (
                                  <button
                                    className="btn btn-sm"
                                    onClick={() =>
                                      void patch('drivers', d.driver_id, { active: true })
                                    }
                                  >
                                    Restore
                                  </button>
                                ))}
                              {manage && (
                                <button
                                  className="btn btn-sm !border-transparent !bg-transparent text-danger hover:!bg-danger-soft"
                                  aria-label={`Delete ${d.name}`}
                                  onClick={() => setDeleting(d)}
                                >
                                  Delete
                                </button>
                              )}
                            </div>
                          ))}
                        </td>
                        {manage && (
                          <td className="whitespace-nowrap align-top text-right">
                            {t.active ? (
                              <button
                                className="btn btn-sm !border-transparent !bg-transparent text-danger hover:!bg-danger-soft"
                                onClick={() =>
                                  setArchive({
                                    kind: 'trucks',
                                    id: t.truck_id,
                                    name: `unit ${t.unit}`,
                                  })
                                }
                              >
                                Archive truck
                              </button>
                            ) : (
                              <div className="flex items-center justify-end gap-2">
                                <button
                                  className="btn btn-sm"
                                  onClick={() => void patch('trucks', t.truck_id, { active: true })}
                                >
                                  <Plus size={12} /> Restore
                                </button>
                                <button
                                  className="btn btn-sm !border-transparent !bg-transparent text-danger hover:!bg-danger-soft"
                                  aria-label={`Delete unit ${t.unit}`}
                                  onClick={() => setDropping({ truck: t, drivers: ds })}
                                >
                                  Delete
                                </button>
                              </div>
                            )}
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </section>
          );
        })}
      </div>
      <datalist id="eq-options">
        {eqOptions.map((x) => (
          <option key={x} value={x} />
        ))}
      </datalist>
      <Modal open={adding} onOpenChange={setAdding} title="Add driver" wide>
        <AddDriverForm
          dispatchers={dispatchers}
          trucks={allTrucks}
          onDone={() => {
            setAdding(false);
            refresh();
          }}
        />
      </Modal>
      <Modal
        open={editing !== null}
        onOpenChange={(o) => !o && setEditing(null)}
        title={`Edit ${editing?.name ?? 'driver'}`}
        wide
      >
        {editing && (
          <EditDriverForm
            driver={editing}
            manage={manage}
            trucks={allTrucks}
            drivers={allDrivers}
            onChanged={refresh}
            groupLabel={(() => {
              const t = allTrucks.find((x) => x.truck_id === editing.truck_id);
              return dispatchers.find((x) => x.dispatcher_id === t?.dispatcher_id)?.label ?? null;
            })()}
            onDone={() => {
              setEditing(null);
              refresh();
            }}
          />
        )}
      </Modal>
      <Modal
        open={moving !== null}
        onOpenChange={(o) => !o && setMoving(null)}
        title={moving ? `Move unit ${moving.truck.unit}` : 'Move truck'}
      >
        {moving && (
          <MoveTruckForm
            truck={moving.truck}
            from={
              dispatchers.find((d) => d.dispatcher_id === moving.truck.dispatcher_id)?.label ?? null
            }
            to={dispatchers.find((d) => d.dispatcher_id === moving.to)?.label ?? null}
            onCancel={() => setMoving(null)}
            onMove={async (day) => {
              await api('PATCH', `/ref/trucks/${moving.truck.truck_id}`, {
                dispatcher_id: moving.to,
                effective_day: day,
              });
              toast({ title: `Unit ${moving.truck.unit} moved`, tone: 'ok' });
              setMoving(null);
              refresh();
              void qc.invalidateQueries({ queryKey: ['gross'] });
            }}
          />
        )}
      </Modal>
      <Confirm
        open={deleting !== null}
        title={`Delete ${deleting?.name ?? ''}?`}
        action="Delete"
        onCancel={() => setDeleting(null)}
        onConfirm={() => {
          if (deleting) void remove(deleting);
          setDeleting(null);
        }}
      >
        The driver is removed for good and cannot be restored. Gross history keeps their name. To
        hide a driver only for a while, use Archive.
      </Confirm>
      <Confirm
        open={dropping !== null}
        title={`Delete unit ${dropping?.truck.unit ?? ''}?`}
        action="Delete"
        onCancel={() => setDropping(null)}
        onConfirm={() => {
          if (dropping) void removeTruck(dropping.truck);
          setDropping(null);
        }}
      >
        {dropping && dropping.drivers.length > 0
          ? `Unit ${dropping.truck.unit} and ${dropping.drivers.map((d) => d.name).join(' & ')} leave the Drivers page for good and cannot be restored.`
          : `Unit ${dropping?.truck.unit ?? ''} leaves the Drivers page for good and cannot be restored.`}{' '}
        Gross history keeps them.
      </Confirm>
      <Confirm
        open={archive !== null}
        title={`Archive ${archive?.name ?? ''}?`}
        action="Archive"
        onCancel={() => setArchive(null)}
        onConfirm={() => {
          if (archive) void patch(archive.kind, archive.id, { active: false });
          setArchive(null);
        }}
      >
        {archive?.kind === 'trucks'
          ? 'The truck leaves the board. Its Gross history stays. Under "Show archived" you can restore it later, or delete it for good.'
          : 'The driver is hidden from the board. You can restore them later.'}
      </Confirm>
    </>
  );
}
