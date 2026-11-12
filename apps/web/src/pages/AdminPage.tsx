/**
 * Admin (admin/ceo): Users, Reference data, Sync and logs, Mode.
 */
import * as Dialog from '@radix-ui/react-dialog';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, Plus } from 'lucide-react';
import { useState, type FormEvent, type ReactNode } from 'react';
import {
  BUSINESS_TZ,
  formatStamp,
  ROLES,
  SHIFT_TEAMS,
  type Dispatcher,
  type PublicUser,
  type Role,
} from '@jm/shared';
import { TopBar } from '../components/Shell';
import { ErrorState, Loading } from '../components/States';
import { api, errorText } from '../lib/api';
import { useMe } from '../lib/auth';
import { useLive } from '../lib/live';
import { useToast } from '../lib/toast';

type Tab = 'users' | 'ref' | 'sync' | 'mode';

export function AdminPage() {
  const [tab, setTab] = useState<Tab>('users');
  const tabs: [Tab, string][] = [
    ['users', 'Users'],
    ['ref', 'Reference data'],
    ['sync', 'Sync and logs'],
    ['mode', 'Mode'],
  ];
  return (
    <>
      <TopBar title="Admin">
        <div role="tablist" className="flex gap-1">
          {tabs.map(([k, l]) => (
            <button
              key={k}
              role="tab"
              aria-selected={tab === k}
              data-active={tab === k}
              className="tab"
              onClick={() => setTab(k)}
            >
              {l}
            </button>
          ))}
        </div>
      </TopBar>
      <div className="m-3 flex min-h-0 flex-1 flex-col overflow-auto">
        {tab === 'users' && <UsersTab />}
        {tab === 'ref' && <RefTab />}
        {tab === 'sync' && <SyncTab />}
        {tab === 'mode' && <ModeTab />}
      </div>
    </>
  );
}

function Modal({
  open,
  onOpenChange,
  title,
  children,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  title: string;
  children: ReactNode;
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="dialog-overlay" />
        <Dialog.Content className="dialog-content panel">
          <Dialog.Title className="mb-3 font-serif text-[18px]">{title}</Dialog.Title>
          <Dialog.Description className="sr-only">{title}</Dialog.Description>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function OneTimePassword({ pw, onDone }: { pw: string; onDone: () => void }) {
  const toast = useToast();
  return (
    <div>
      <p className="mb-2 text-text-2">
        Give this temporary password to the user. It is shown only once; they must change it at
        first sign-in.
      </p>
      <div
        className="mono mb-4 flex items-center justify-between rounded-[10px] border border-line bg-surface-2 px-3 py-2 text-[15px] select-all"
        data-testid="temp-password"
      >
        {pw}
        <button
          className="btn btn-sm"
          onClick={() => {
            void navigator.clipboard?.writeText(pw);
            toast({ title: 'Copied', tone: 'ok' });
          }}
        >
          <Copy size={13} /> Copy
        </button>
      </div>
      <button className="btn btn-primary w-full justify-center" onClick={onDone}>
        Done
      </button>
    </div>
  );
}

function useDispatchers() {
  return useQuery({
    queryKey: ['ref', 'dispatchers'],
    queryFn: () => api<{ items: Dispatcher[] }>('GET', '/ref/dispatchers'),
  });
}

function UsersTab() {
  const me = useMe();
  const qc = useQueryClient();
  const toast = useToast();
  const users = useQuery({
    queryKey: ['admin', 'users'],
    queryFn: () => api<{ items: PublicUser[] }>('GET', '/admin/users'),
  });
  const disp = useDispatchers();
  const [creating, setCreating] = useState(false);
  const [pw, setPw] = useState<string | null>(null);
  const [form, setForm] = useState({
    username: '',
    display_name: '',
    role: 'dispatch' as Role,
    dispatcher_id: '',
  });
  const [err, setErr] = useState<string | null>(null);

  const refresh = () => void qc.invalidateQueries({ queryKey: ['admin', 'users'] });
  const patch = useMutation({
    mutationFn: ({ id, body }: { id: string; body: Record<string, unknown> }) =>
      api<{ user: PublicUser; temp_password?: string }>('PATCH', `/admin/users/${id}`, body),
    onSuccess: (r) => {
      refresh();
      if (r.temp_password) setPw(r.temp_password);
      else toast({ title: 'Saved', tone: 'ok' });
    },
    onError: (e) => toast({ title: 'Not saved', description: errorText(e), tone: 'error' }),
  });

  const create = async (e: FormEvent) => {
    e.preventDefault();
    setErr(null);
    try {
      const r = await api<{ user: PublicUser; temp_password: string }>('POST', '/admin/users', {
        username: form.username.trim().toLowerCase(),
        display_name: form.display_name.trim(),
        role: form.role,
        dispatcher_id: form.role === 'dispatch' ? form.dispatcher_id || null : null,
      });
      setPw(r.temp_password);
      setForm({ username: '', display_name: '', role: 'dispatch', dispatcher_id: '' });
      refresh();
    } catch (x) {
      setErr(errorText(x));
    }
  };

  if (users.isLoading) return <Loading />;
  if (users.error) return <ErrorState error={users.error} />;
  return (
    <div className="panel">
      <div className="flex items-center justify-between p-3">
        <div className="font-medium">{users.data?.items.length} users</div>
        <button className="btn btn-primary" onClick={() => setCreating(true)}>
          <Plus size={14} /> New user
        </button>
      </div>
      <table className="data-table">
        <thead>
          <tr>
            <th>Username</th>
            <th>Name</th>
            <th>Role</th>
            <th>Group</th>
            <th>Status</th>
            <th>Last sign-in (CT)</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {users.data?.items.map((u) => (
            <tr key={u.user_id} data-user={u.username}>
              <td className="mono">{u.username}</td>
              <td>{u.display_name}</td>
              <td className="capitalize">{u.role}</td>
              <td>
                {disp.data?.items.find((d) => d.dispatcher_id === u.dispatcher_id)?.label ?? '—'}
              </td>
              <td>
                {u.active ? (
                  u.must_change_password ? (
                    <span className="text-warn">Must change password</span>
                  ) : (
                    <span className="text-ok">Active</span>
                  )
                ) : (
                  <span className="text-muted">Disabled</span>
                )}
              </td>
              <td className="mono text-muted">
                {u.last_login_at ? formatStamp(new Date(u.last_login_at), BUSINESS_TZ) : '—'}
              </td>
              <td className="whitespace-nowrap text-right">
                <button
                  className="btn btn-sm"
                  onClick={() => patch.mutate({ id: u.user_id, body: { reset_password: true } })}
                >
                  Reset password
                </button>{' '}
                {u.user_id !== me.user.user_id && (
                  <button
                    className={`btn btn-sm ${u.active ? 'btn-danger' : ''}`}
                    onClick={() => patch.mutate({ id: u.user_id, body: { active: !u.active } })}
                  >
                    {u.active ? 'Disable' : 'Enable'}
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <Modal
        open={creating || pw !== null}
        onOpenChange={(o) => !o && (setCreating(false), setPw(null))}
        title={pw ? 'Temporary password' : 'New user'}
      >
        {pw ? (
          <OneTimePassword pw={pw} onDone={() => (setPw(null), setCreating(false))} />
        ) : (
          <form onSubmit={create} className="flex flex-col gap-3">
            {err && (
              <div className="rounded-[10px] bg-danger-soft px-3 py-2 text-danger" role="alert">
                {err}
              </div>
            )}
            <label>
              <span className="label">Username (lowercase, 3-32)</span>
              <input
                className="input"
                required
                value={form.username}
                onChange={(e) => setForm({ ...form, username: e.target.value })}
              />
            </label>
            <label>
              <span className="label">Display name</span>
              <input
                className="input"
                required
                value={form.display_name}
                onChange={(e) => setForm({ ...form, display_name: e.target.value })}
              />
            </label>
            <label>
              <span className="label">Role</span>
              <select
                className="input"
                value={form.role}
                onChange={(e) => setForm({ ...form, role: e.target.value as Role })}
              >
                {ROLES.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </label>
            {form.role === 'dispatch' && (
              <label>
                <span className="label">Dispatcher group</span>
                <select
                  className="input"
                  required
                  value={form.dispatcher_id}
                  onChange={(e) => setForm({ ...form, dispatcher_id: e.target.value })}
                >
                  <option value="">Choose…</option>
                  {disp.data?.items.map((d) => (
                    <option key={d.dispatcher_id} value={d.dispatcher_id}>
                      {d.label}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <button className="btn btn-primary justify-center" type="submit">
              Create user
            </button>
          </form>
        )}
      </Modal>
    </div>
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
      setErr(errorText(x));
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
                      <select
                        className="input"
                        value={String(v ?? '')}
                        disabled={ro}
                        onChange={(e) => setEdit({ ...edit, [f.key]: e.target.value })}
                      >
                        {f.options?.().map((o) => (
                          <option key={o.value} value={o.value}>
                            {o.label}
                          </option>
                        ))}
                      </select>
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
                To archive a truck, untick Active. Trucks are never deleted.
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
      <div className="panel max-h-[340px] overflow-auto">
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
    onError: (e) => toast({ title: 'Mode not changed', description: errorText(e), tone: 'error' }),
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
