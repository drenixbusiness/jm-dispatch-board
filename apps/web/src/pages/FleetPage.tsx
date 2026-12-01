/**
 * Drivers (admin and CEO): every truck with its drivers, grouped by dispatcher.
 * Add a driver (on a new truck or an existing one) and attach it to a dispatcher; move a truck
 * to another dispatcher; move a driver to another truck; archive a driver or a truck.
 * Writes go to the Trucks / Drivers tabs; the board picks the change up at once.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, UserPlus } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { formatPhone, type Dispatcher, type Driver, type Truck } from '@jm/shared';
import { Confirm, Modal } from '../components/Modal';
import { TopBar } from '../components/Shell';
import { ErrorState, Loading } from '../components/States';
import { api, errorText } from '../lib/api';
import { useToast } from '../lib/toast';
import { useDispatchers } from './AdminUsers';

function useRef<T>(kind: 'trucks' | 'drivers') {
  return useQuery({
    queryKey: ['ref', kind],
    queryFn: () => api<{ items: T[] }>('GET', `/ref/${kind}`),
  });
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
  const [f, setF] = useState({
    name: '',
    phone: '',
    truckMode: 'new' as 'new' | 'existing',
    unit: '',
    eq: 'V',
    truck_id: '',
    dispatcher_id: '',
  });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setErr(null);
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
      await api('POST', '/ref/drivers', { name: f.name, phone: f.phone, truck_id: truckId });
      toast({ title: 'Driver added', tone: 'ok' });
      onDone();
    } catch (x) {
      setErr(errorText(x));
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
          <select
            className="input"
            required
            value={f.truck_id}
            onChange={(e) => setF({ ...f, truck_id: e.target.value })}
          >
            <option value="">Choose…</option>
            {trucks
              .filter((t) => t.active)
              .map((t) => (
                <option key={t.truck_id} value={t.truck_id}>
                  #{t.unit} ({t.truck_id})
                </option>
              ))}
          </select>
        </label>
      )}
      <label>
        <span className="label">Dispatcher</span>
        <select
          className="input"
          value={f.dispatcher_id}
          required={f.truckMode === 'new'}
          onChange={(e) => setF({ ...f, dispatcher_id: e.target.value })}
        >
          <option value="">
            {f.truckMode === 'new' ? 'Choose…' : 'Keep the truck’s dispatcher'}
          </option>
          {dispatchers.map((d) => (
            <option key={d.dispatcher_id} value={d.dispatcher_id}>
              {d.label}
            </option>
          ))}
        </select>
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

export function FleetPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const disp = useDispatchers();
  const trucks = useRef<Truck>('trucks');
  const drivers = useRef<Driver>('drivers');
  const [adding, setAdding] = useState(false);
  const [filter, setFilter] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const [archive, setArchive] = useState<{
    kind: 'trucks' | 'drivers';
    id: string;
    name: string;
  } | null>(null);

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['ref'] });
    void qc.invalidateQueries({ queryKey: ['board'] });
  };
  const patch = async (kind: 'trucks' | 'drivers', id: string, body: Record<string, unknown>) => {
    try {
      await api('PATCH', `/ref/${kind}/${id}`, body);
      toast({ title: 'Saved', tone: 'ok' });
      refresh();
    } catch (e) {
      toast({ title: 'Not saved', description: errorText(e), tone: 'error' });
    }
  };

  if (trucks.isLoading || drivers.isLoading || disp.isLoading) return <Loading />;
  if (trucks.error || drivers.error) return <ErrorState error={trucks.error ?? drivers.error} />;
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
    return `${t.unit} ${t.truck_id} ${names}`.toLowerCase().includes(s);
  });
  const groups: { id: string | null; label: string }[] = [
    ...[...dispatchers]
      .sort((a, b) => a.sort_order - b.sort_order)
      .map((d) => ({ id: d.dispatcher_id as string | null, label: d.label })),
    { id: null, label: 'No dispatcher (UPCOMING)' },
  ];
  const unassigned = allDrivers.filter((d) => d.active && !d.truck_id);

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
      </div>
      <div
        className="flex min-h-0 flex-1 flex-col gap-3 overflow-auto px-3 pb-4 pt-3 sm:px-6 sm:pb-6"
        data-testid="fleet"
      >
        {unassigned.length > 0 && (
          <div className="panel p-3 text-[13px]">
            <b>Drivers without a truck:</b> {unassigned.map((d) => d.name).join(', ')}. Choose a
            truck for them below.
          </div>
        )}
        {groups.map((g) => {
          const list = visible.filter((t) => (t.dispatcher_id ?? null) === g.id);
          if (list.length === 0) return null;
          return (
            <section key={g.id ?? 'none'} className="panel" aria-label={g.label}>
              <div className="border-b border-line px-3 py-2 font-medium">
                {g.label} <span className="text-muted">· {list.length}</span>
              </div>
              <table className="data-table">
                <thead>
                  <tr>
                    <th className="w-[90px]">Unit</th>
                    <th>Driver(s)</th>
                    <th className="w-[200px]">Dispatcher</th>
                    <th className="w-[1%]" />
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
                        <td className="mono align-top">
                          #{t.unit}
                          <div className="text-[10px] text-muted">
                            {t.truck_id} · {t.eq}
                          </div>
                        </td>
                        <td className="align-top">
                          {ds.length === 0 && <span className="text-muted">No driver</span>}
                          {ds.map((d) => (
                            <div key={d.driver_id} className="flex items-center gap-2 py-0.5">
                              <span
                                className={`whitespace-nowrap ${d.active ? '' : 'line-through'}`}
                              >
                                {d.name}
                              </span>
                              <span className="mono whitespace-nowrap text-[11px] text-muted">
                                {d.phone ? formatPhone(d.phone) : ''}
                              </span>
                              <select
                                aria-label={`Move ${d.name} to truck`}
                                className="input input-sm ml-auto w-[120px]"
                                title="Move to another truck"
                                value={d.truck_id ?? ''}
                                onChange={(e) =>
                                  void patch('drivers', d.driver_id, {
                                    truck_id: e.target.value || null,
                                  })
                                }
                              >
                                <option value="">No truck</option>
                                {allTrucks
                                  .filter((x) => x.active)
                                  .map((x) => (
                                    <option key={x.truck_id} value={x.truck_id}>
                                      #{x.unit}
                                    </option>
                                  ))}
                              </select>
                              {d.active ? (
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
                              )}
                            </div>
                          ))}
                        </td>
                        <td className="align-top">
                          <select
                            aria-label={`Dispatcher of #${t.unit}`}
                            className="input input-sm"
                            value={t.dispatcher_id ?? ''}
                            disabled={!t.active}
                            onChange={(e) =>
                              void patch('trucks', t.truck_id, {
                                dispatcher_id: e.target.value || null,
                              })
                            }
                          >
                            <option value="">No dispatcher</option>
                            {dispatchers.map((d) => (
                              <option key={d.dispatcher_id} value={d.dispatcher_id}>
                                {d.label}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="whitespace-nowrap align-top text-right">
                          {t.active ? (
                            <button
                              className="btn btn-sm !border-transparent !bg-transparent text-danger hover:!bg-danger-soft"
                              onClick={() =>
                                setArchive({ kind: 'trucks', id: t.truck_id, name: `#${t.unit}` })
                              }
                            >
                              Archive truck
                            </button>
                          ) : (
                            <button
                              className="btn btn-sm"
                              onClick={() => void patch('trucks', t.truck_id, { active: true })}
                            >
                              <Plus size={12} /> Restore
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </section>
          );
        })}
      </div>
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
          ? 'The truck leaves the board. Its Gross history stays. You can restore it later.'
          : 'The driver is hidden from the board. You can restore them later.'}
      </Confirm>
    </>
  );
}
