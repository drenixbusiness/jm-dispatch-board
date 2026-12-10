/**
 * Admin (admin/ceo): Users, Metrics (admin), Reference data, Sync and logs, Mode.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useState, type FormEvent, type ReactNode } from 'react';
import { BUSINESS_TZ, can, formatStamp, SHIFT_TEAMS } from '@jm/shared';
import { useSearchParams } from 'react-router-dom';
import { Modal } from '../components/Modal';
import { Select } from '../components/Select';
import { TopBar } from '../components/Shell';
import { MetricsTab } from './AdminMetrics';
import { useDispatchers, UsersTab } from './AdminUsers';
import { ErrorState, Loading } from '../components/States';
import { api } from '../lib/api';
import { useErrorText, useMe } from '../lib/auth';
import { useLive } from '../lib/live';
import { useToast } from '../lib/toast';

type Tab = 'users' | 'ref' | 'sync' | 'mode' | 'metrics';

export function AdminPage() {
  const me = useMe();
  const [params, setParams] = useSearchParams();
  const requested = params.get('tab');
  const setTab = (t: Tab) => setParams({ tab: t }, { replace: true });
  const tabs: [Tab, string][] = [
    ['users', 'Users'],
    ...(can(me.user.role, 'admin.metrics') ? ([['metrics', 'Metrics']] as [Tab, string][]) : []),
    ['ref', 'Reference data'],
    ...(can(me.user.role, 'admin.details') ? ([['sync', 'Sync and logs']] as [Tab, string][]) : []),
    ['mode', 'Mode'],
  ];
  const tab = tabs.find(([key]) => key === requested)?.[0] ?? 'users';
  return (
    <>
      <TopBar title="Admin">
        <div
          role="tablist"
          aria-label="Admin sections"
          className="seg no-scrollbar max-w-full overflow-x-auto"
        >
          {tabs.map(([k, l]) => (
            <button
              key={k}
              role="tab"
              aria-selected={tab === k}
              data-active={tab === k}
              className="max-sm:!h-9"
              onClick={() => setTab(k)}
            >
              {l}
            </button>
          ))}
        </div>
      </TopBar>
      <div className="flex min-h-0 flex-1 flex-col overflow-auto px-3 pb-4 pt-2 sm:px-6 sm:pb-6">
        {tab === 'users' && <UsersTab />}
        {tab === 'metrics' && <MetricsTab />}
        {tab === 'ref' && <RefTab />}
        {tab === 'sync' && <SyncTab />}
        {tab === 'mode' && <ModeTab />}
      </div>
    </>
  );
}

// ---------------------------------------------------------------- reference data

type FieldType = 'text' | 'number' | 'bool' | 'select';
interface Field {
  key: string;
  label: string;
  type: FieldType;
  options?: () => { value: string; label: string }[];
  createOnly?: boolean;
  editOnly?: boolean;
  nullable?: boolean;
  /** Shown but never sent (ids, fixed status data). */
  ro?: boolean;
}
interface KindDef {
  kind: 'trucks' | 'drivers' | 'dispatchers' | 'shifts' | 'statuses' | 'settings';
  label: string;
  id: string;
  fields: Field[];
  canCreate: boolean;
}

function RefTab() {
  const disp = useDispatchers();
  const trucks = useQuery({
    queryKey: ['ref', 'trucks'],
    queryFn: () => api<{ items: Record<string, unknown>[] }>('GET', '/ref/trucks'),
  });
  const shifts = useQuery({
    queryKey: ['ref', 'shifts'],
    queryFn: () => api<{ items: Record<string, unknown>[] }>('GET', '/ref/shifts'),
  });
  const dOpts = () => [
    { value: '', label: '— none (UPCOMING) —' },
    ...(disp.data?.items ?? []).map((d) => ({ value: d.dispatcher_id, label: d.label })),
  ];
  const tOpts = () => [
    { value: '', label: '— none —' },
    ...(trucks.data?.items ?? []).map((t) => ({
      value: String(t.truck_id),
      label: `${t.truck_id} · ${t.unit}`,
    })),
  ];
  const sOpts = () => [
    { value: '', label: '— none —' },
    ...(shifts.data?.items ?? []).map((s) => ({
      value: String(s.shift_id),
      label: String(s.name),
    })),
  ];
  const kinds: KindDef[] = [
    {
      kind: 'trucks',
      label: 'Trucks',
      id: 'truck_id',
      canCreate: true,
      fields: [
        { key: 'truck_id', label: 'ID', type: 'text', editOnly: true, ro: true },
        { key: 'unit', label: 'Unit', type: 'text' },
        { key: 'eq', label: 'EQ', type: 'text' },
        {
          key: 'dispatcher_id',
          label: 'Dispatcher',
          type: 'select',
          options: dOpts,
          nullable: true,
        },
        { key: 'sort_order', label: 'Order', type: 'number', editOnly: true },
        { key: 'active', label: 'Active', type: 'bool', editOnly: true },
      ],
    },
    {
      kind: 'drivers',
      label: 'Drivers',
      id: 'driver_id',
      canCreate: true,
      fields: [
        { key: 'driver_id', label: 'ID', type: 'text', editOnly: true, ro: true },
        { key: 'name', label: 'Name', type: 'text' },
        { key: 'phone', label: 'Phone', type: 'text' },
        { key: 'truck_id', label: 'Truck', type: 'select', options: tOpts, nullable: true },
        { key: 'active', label: 'Active', type: 'bool', editOnly: true },
      ],
    },
    {
      kind: 'dispatchers',
      label: 'Dispatchers',
      id: 'dispatcher_id',
      canCreate: true,
      fields: [
        { key: 'dispatcher_id', label: 'ID', type: 'text', editOnly: true, ro: true },
        { key: 'name', label: 'Name', type: 'text' },
        { key: 'label', label: 'Label', type: 'text' },
        { key: 'sort_order', label: 'Dispatch #', type: 'number' },
        { key: 'shift_id', label: 'Shift', type: 'select', options: sOpts, nullable: true },
      ],
    },
    {
      kind: 'shifts',
      label: 'Shifts',
      id: 'shift_id',
      canCreate: true,
      fields: [
        { key: 'shift_id', label: 'ID', type: 'text', editOnly: true, ro: true },
        { key: 'name', label: 'Name', type: 'text' },
        {
          key: 'team',
          label: 'Team',
          type: 'select',
          options: () => SHIFT_TEAMS.map((t) => ({ value: t, label: t })),
        },
        { key: 'members', label: 'Members', type: 'text' },
        { key: 'start_local', label: 'Start (HH:MM)', type: 'text' },
        { key: 'end_local', label: 'End (HH:MM)', type: 'text' },
        { key: 'days', label: 'Days', type: 'text' },
      ],
    },
    {
      kind: 'statuses',
      label: 'Statuses',
      id: 'code',
      canCreate: false,
      fields: [
        { key: 'code', label: 'Code', type: 'text', editOnly: true, ro: true },
        { key: 'hotkey', label: 'Key', type: 'text', editOnly: true, ro: true },
        { key: 'group', label: 'Group', type: 'text', editOnly: true, ro: true },
        { key: 'color_name', label: 'Color', type: 'text' },
        { key: 'active', label: 'Active', type: 'bool' },
      ],
    },
    {
      kind: 'settings',
      label: 'Settings',
      id: 'setting_key',
      canCreate: false,
      fields: [
        { key: 'setting_key', label: 'Key', type: 'text', editOnly: true, ro: true },
        { key: 'setting_value', label: 'Value', type: 'text' },
      ],
    },
  ];
  const [k, setK] = useState(0);
  const def = kinds[k] as KindDef;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex gap-1">
        {kinds.map((x, i) => (
          <button key={x.kind} className="tab" data-active={i === k} onClick={() => setK(i)}>
            {x.label}
          </button>
        ))}
      </div>
      <RefTable def={def} />
    </div>
  );
}

function RefTable({ def }: { def: KindDef }) {
  const formatError = useErrorText();
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({
    queryKey: ['ref', def.kind],
    queryFn: () => api<{ items: Record<string, unknown>[] }>('GET', `/ref/${def.kind}`),
  });
  const [edit, setEdit] = useState<Record<string, unknown> | null>(null);
  const [isNew, setIsNew] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!edit) return;
    setErr(null);
    const body: Record<string, unknown> = {};
    for (const f of def.fields) {
      if (isNew && f.editOnly) continue;
      if (f.ro || (!isNew && f.createOnly)) continue;
      let v = edit[f.key];
      if (f.type === 'number') v = v === '' || v === undefined ? undefined : Number(v);
      if (f.nullable && v === '') v = null;
      if (v !== undefined) body[f.key] = v;
    }
    if (def.kind === 'settings') delete body.setting_key;
    try {
      if (isNew) await api('POST', `/ref/${def.kind}`, body);
      else await api('PATCH', `/ref/${def.kind}/${encodeURIComponent(String(edit[def.id]))}`, body);
      toast({ title: 'Saved', description: 'Written to the Google Sheet.', tone: 'ok' });
      setEdit(null);
      void qc.invalidateQueries({ queryKey: ['ref'] });
      void qc.invalidateQueries({ queryKey: ['board'] });
    } catch (x) {
      setErr(formatError(x));
    }
  };

  if (q.isLoading) return <Loading />;
  if (q.error) return <ErrorState error={q.error} />;
  const shownFields = def.fields;
  return (
    <div className="panel">
      <div className="flex items-center justify-between p-3">
        <div className="font-medium">
          {def.label} <span className="text-muted">({q.data?.items.length})</span>
        </div>
        {def.canCreate && (
          <button
            className="btn btn-primary"
            onClick={() => {
              setIsNew(true);
              setErr(null);
              setEdit({});
            }}
          >
            <Plus size={14} /> Add
          </button>
        )}
      </div>
      <table className="data-table">
        <thead>
          <tr>
            {shownFields.map((f) => (
              <th key={f.key}>{f.label}</th>
            ))}
            <th />
          </tr>
        </thead>
        <tbody>
          {q.data?.items.map((it) => (
            <tr key={String(it[def.id])} className={it.active === false ? 'opacity-55' : ''}>
              {shownFields.map((f) => (
                <td
                  key={f.key}
                  className={f.type === 'number' || f.key.endsWith('_id') ? 'mono' : ''}
                >
                  {f.type === 'bool' ? (it[f.key] ? 'Yes' : 'No') : String(it[f.key] ?? '')}
                </td>
              ))}
              <td className="text-right">
                <button
                  className="btn btn-sm"
                  onClick={() => {
                    setIsNew(false);
                    setErr(null);
                    setEdit({ ...it });
                  }}
                >
                  Edit
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <Modal
        open={edit !== null}
        onOpenChange={(o) => !o && setEdit(null)}
        title={`${isNew ? 'Add' : 'Edit'} ${def.label.toLowerCase().replace(/s$/, '')}`}
      >
        {edit && (
          <form onSubmit={save} className="flex flex-col gap-3">
            {err && (
              <div className="rounded-[10px] bg-danger-soft px-3 py-2 text-danger" role="alert">
                {err}
              </div>
            )}
            {shownFields
              .filter((f) => !(isNew && f.editOnly))
              .map((f) => {
                const ro = !!f.ro;
                const v = edit[f.key];
                return (
                  <label key={f.key}>
                    <span className="label">{f.label}</span>
                    {f.type === 'bool' ? (
                      <input
                        type="checkbox"
                        checked={!!v}
                        disabled={ro}
                        onChange={(e) => setEdit({ ...edit, [f.key]: e.target.checked })}
                      />
                    ) : f.type === 'select' ? (
                      <Select
                        label={f.label}
                        value={String(v ?? '')}
                        disabled={ro}
                        onChange={(val) => setEdit({ ...edit, [f.key]: val })}
                        className="w-full"
                        options={(f.options?.() ?? []).map((o) => ({
                          value: String(o.value),
                          label: o.label,
                        }))}
                      />
                    ) : (
                      <input
                        className="input"
                        type={f.type === 'number' ? 'number' : 'text'}
                        value={String(v ?? '')}
                        disabled={ro}
                        onChange={(e) => setEdit({ ...edit, [f.key]: e.target.value })}
                      />
                    )}
                  </label>
                );
              })}
            <button className="btn btn-primary justify-center" type="submit">
              Save
            </button>
            {def.kind === 'trucks' && !isNew && (
              <p className="text-[12px] text-muted">
                To archive a truck, untick Active. An archived truck can be deleted for good on the
                Drivers page (Show archived).
              </p>
            )}
          </form>
        )}
      </Modal>
    </div>
  );
}

// ---------------------------------------------------------------- sync and logs

function SyncTab() {
  const sync = useQuery({
    queryKey: ['admin', 'sync'],
    queryFn: () => api<Record<string, unknown>>('GET', '/admin/sync'),
    refetchInterval: 5000,
  });
  const events = useQuery({
    queryKey: ['admin', 'events'],
    queryFn: () =>
      api<{ items: Record<string, string | number>[] }>('GET', '/admin/events?limit=100'),
    refetchInterval: 15000,
  });
  const logs = useQuery({
    queryKey: ['admin', 'logs'],
    queryFn: () => api<{ lines: string[] }>('GET', '/admin/logs?lines=150'),
  });
  if (sync.isLoading) return <Loading />;
  if (sync.error) return <ErrorState error={sync.error} />;
  const s = sync.data as Record<string, unknown>;
  const st = s.sync as Record<string, unknown>;
  const card = (label: string, value: ReactNode) => (
    <div className="panel p-3">
      <div className="text-[11px] uppercase tracking-wider text-muted">{label}</div>
      <div className="mono mt-1 text-[15px]">{value}</div>
    </div>
  );
  const t = (v: unknown) =>
    typeof v === 'string' && v ? formatStamp(new Date(v), BUSINESS_TZ) : '—';
  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-4 gap-3">
        {card('Mode', String(s.mode))}
        {card('Sync', String(st.state))}
        {card('Pending', String(st.pending))}
        {card('Writes used (last 60 s)', `${s.budget_used}/${s.budget_max}`)}
        {card('Last read (CT)', t(st.last_read_at))}
        {card('Last write (CT)', t(st.last_write_at))}
        {card('Log rows waiting', String(s.log_buffer))}
        {card('Open streams', String(s.open_streams))}
      </div>
      {Array.isArray(s.quarantined) && s.quarantined.length > 0 && (
        <div className="panel p-3">
          <div className="mb-2 font-medium text-danger">Quarantined events (SYNC-004)</div>
          <pre className="mono overflow-auto text-[11px]">
            {JSON.stringify(s.quarantined, null, 2)}
          </pre>
        </div>
      )}
      <div className="panel table-card max-h-[340px] overflow-auto">
        <table className="data-table">
          <thead>
            <tr>
              <th>Time (CT)</th>
              <th>By</th>
              <th>Entity</th>
              <th>Field</th>
              <th>Old</th>
              <th>New</th>
              <th>Source</th>
              <th>Sheet</th>
            </tr>
          </thead>
          <tbody>
            {events.data?.items.map((e) => (
              <tr key={String(e.event_id)}>
                <td className="mono whitespace-nowrap">{String(e.at_central)}</td>
                <td>{String(e.changed_by)}</td>
                <td className="mono">{String(e.entity_id)}</td>
                <td>{String(e.field_name)}</td>
                <td className="max-w-[180px] truncate">{String(e.old_value)}</td>
                <td className="max-w-[180px] truncate">{String(e.new_value)}</td>
                <td>{String(e.source)}</td>
                <td>{String(e.sync_status)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="panel p-3">
        <div className="mb-2 font-medium">Server log (newest last)</div>
        <pre className="mono max-h-[300px] overflow-auto text-[11px] leading-relaxed whitespace-pre-wrap">
          {(logs.data?.lines ?? []).join('\n') || 'No log file.'}
        </pre>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- mode

function ModeTab() {
  const formatError = useErrorText();
  const live = useLive();
  const toast = useToast();
  const qc = useQueryClient();
  const [confirm, setConfirm] = useState<'SHEET' | 'NORMAL' | null>(null);
  const m = useMutation({
    mutationFn: (mode: 'SHEET' | 'NORMAL') =>
      api<{ mode: string }>('POST', '/admin/mode', { mode }),
    onSuccess: (r) => {
      toast({ title: `Mode: ${r.mode}`, tone: 'ok' });
      void qc.invalidateQueries({ queryKey: ['board'] });
    },
    onError: (e) =>
      toast({ title: 'Mode not changed', description: formatError(e), tone: 'error' }),
  });
  return (
    <div className="panel max-w-[640px] p-5">
      <div className="mb-1 text-muted">Current mode</div>
      <div className="mb-4 font-serif text-[26px]" data-testid="mode-value">
        {live.mode}
      </div>
      <p className="mb-4 text-text-2">
        <b>SHEET mode</b>: the board becomes read-only and the team edits the Today tab of the
        Google Sheet by hand (Status, Load, ETA, Origin, Destination, Total, Notes). The board keeps
        reading the Sheet. When you switch back to <b>NORMAL</b>, the board first reads the Sheet,
        then resumes writing.
      </p>
      {live.mode === 'SHEET' ? (
        <button className="btn btn-primary" onClick={() => setConfirm('NORMAL')}>
          Back to NORMAL
        </button>
      ) : (
        <button className="btn btn-danger" onClick={() => setConfirm('SHEET')}>
          Switch to SHEET mode
        </button>
      )}
      <Modal
        open={confirm !== null}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={`Switch to ${confirm} mode?`}
      >
        <p className="mb-4 text-text-2">
          {confirm === 'SHEET'
            ? 'Everyone will see a read-only board within seconds. Use this only when the board cannot be used.'
            : 'The board reads the Sheet first, then everyone can edit on the board again.'}
        </p>
        <div className="flex justify-end gap-2">
          <button className="btn" onClick={() => setConfirm(null)}>
            Cancel
          </button>
          <button
            className="btn btn-primary"
            onClick={() => {
              if (confirm) m.mutate(confirm);
              setConfirm(null);
            }}
          >
            Switch
          </button>
        </div>
      </Modal>
    </div>
  );
}
