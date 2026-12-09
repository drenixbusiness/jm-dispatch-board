/**
 * Admin → Users: create, edit (username, name, role, groups), restrict (view-only), block,
 * reset password, delete. The server enforces every rule; this page only offers the actions.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import {
  assignableRoles,
  BUSINESS_TZ,
  canManageUser,
  formatStamp,
  type Dispatcher,
  type PublicUser,
  type Role,
} from '@jm/shared';
import { Confirm, Modal, OneTimePassword } from '../components/Modal';
import { Select } from '../components/Select';
import { ErrorState, Loading } from '../components/States';
import { api } from '../lib/api';
import { useErrorText, useMe } from '../lib/auth';
import { useToast } from '../lib/toast';

const ROLE_LABEL: Record<Role, string> = {
  dispatch: 'Dispatcher',
  update: 'Updater',
  afterhours: 'Afterhours',
  admin: 'Admin',
  ceo: 'CEO',
};

const ROLE_HELP: Record<Role, string> = {
  dispatch: 'Edits own group on the board; sees and enters Gross for own drivers only.',
  update: 'Updates Status, ETA and Notes of the groups chosen below; no Gross.',
  afterhours: 'Edits working fields of every truck at night (not the Total); no Gross.',
  admin: 'Top role: every account (CEO too), reference data, mode, metrics and logs.',
  ceo: 'Dashboard, Gross history, drivers; manages every account except admins.',
};

export function useDispatchers() {
  return useQuery({
    queryKey: ['ref', 'dispatchers'],
    queryFn: () => api<{ items: Dispatcher[] }>('GET', '/ref/dispatchers'),
  });
}

interface FormState {
  username: string;
  display_name: string;
  role: Role;
  dispatcher_id: string;
  dispatcher_ids: string[];
  read_only: boolean;
}

const EMPTY: FormState = {
  username: '',
  display_name: '',
  role: 'dispatch',
  dispatcher_id: '',
  dispatcher_ids: [],
  read_only: false,
};

function UserForm({
  initial,
  submitLabel,
  dispatchers,
  roles,
  onSubmit,
}: {
  initial: FormState;
  submitLabel: string;
  dispatchers: Dispatcher[];
  /** Roles this admin may give (a CEO cannot make admins). */
  roles: Role[];
  onSubmit: (f: FormState) => Promise<void>;
}) {
  const [f, setF] = useState(initial);
  const formatError = useErrorText();
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setErr(null);
    if (f.role === 'dispatch' && !f.dispatcher_id) return setErr('Choose the dispatcher group.');
    setBusy(true);
    try {
      await onSubmit(f);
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
          <span className="label">Username (lowercase, 3-32)</span>
          <input
            className="input"
            required
            value={f.username}
            onChange={(e) => setF({ ...f, username: e.target.value })}
          />
        </label>
        <label>
          <span className="label">Display name</span>
          <input
            className="input"
            required
            value={f.display_name}
            onChange={(e) => setF({ ...f, display_name: e.target.value })}
          />
        </label>
      </div>
      <label>
        <span className="label">Role</span>
        <Select
          label="Role"
          value={f.role}
          onChange={(v) => setF({ ...f, role: v as Role })}
          className="w-full"
          options={roles.map((r) => ({ value: r, label: ROLE_LABEL[r] }))}
        />
        <span className="mt-1 block text-[11px] text-muted">{ROLE_HELP[f.role]}</span>
      </label>
      {f.role === 'dispatch' && (
        <div>
          <label>
            <span className="label">Dispatcher group</span>
            <Select
              label="Dispatcher group"
              value={f.dispatcher_id}
              onChange={(v) => setF({ ...f, dispatcher_id: v })}
              className="w-full"
              options={dispatchers.map((d) => ({ value: d.dispatcher_id, label: d.label }))}
            />
          </label>
          <NewGroup
            suggested={f.display_name}
            onCreated={(d) => setF((cur) => ({ ...cur, dispatcher_id: d.dispatcher_id }))}
          />
        </div>
      )}
      {f.role === 'update' && (
        <fieldset>
          <legend className="label">Groups this updater looks after</legend>
          <div className="grid grid-cols-3 gap-1.5">
            {dispatchers.map((d) => (
              <label key={d.dispatcher_id} className="flex items-center gap-2 text-[13px]">
                <input
                  type="checkbox"
                  checked={f.dispatcher_ids.includes(d.dispatcher_id)}
                  onChange={(e) =>
                    setF({
                      ...f,
                      dispatcher_ids: e.target.checked
                        ? [...f.dispatcher_ids, d.dispatcher_id]
                        : f.dispatcher_ids.filter((x) => x !== d.dispatcher_id),
                    })
                  }
                />
                {d.label}
              </label>
            ))}
          </div>
          {f.dispatcher_ids.length === 0 && (
            <span className="mt-1 block text-[11px] text-warn">
              With no group chosen this updater can only look.
            </span>
          )}
        </fieldset>
      )}
      <label className="flex items-center gap-2 text-[13px]">
        <input
          type="checkbox"
          checked={f.read_only}
          onChange={(e) => setF({ ...f, read_only: e.target.checked })}
        />
        View-only (restricted): can sign in and look, cannot change anything
      </label>
      <button className="btn btn-primary justify-center" type="submit" disabled={busy}>
        {submitLabel}
      </button>
    </form>
  );
}

/**
 * A new dispatcher who has no group yet: make the group here instead of going to Reference
 * data first. The group is saved at once (it is a row in the Dispatchers tab of the sheet); its
 * trucks are moved in Reference data → Trucks.
 */
function NewGroup({
  suggested,
  onCreated,
}: {
  suggested: string;
  onCreated: (d: Dispatcher) => void;
}) {
  const qc = useQueryClient();
  const formatError = useErrorText();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [made, setMade] = useState<string | null>(null);

  const create = async () => {
    const clean = name.trim();
    if (!clean) return setErr('Type the group name.');
    setErr(null);
    setBusy(true);
    try {
      const r = await api<{ item: Dispatcher }>('POST', '/ref/dispatchers', { name: clean });
      await qc.invalidateQueries({ queryKey: ['ref', 'dispatchers'] });
      onCreated(r.item);
      setMade(r.item.label);
      setOpen(false);
      setName('');
    } catch (x) {
      setErr(formatError(x));
    } finally {
      setBusy(false);
    }
  };

  if (!open)
    return (
      <div className="mt-1 flex flex-wrap items-center gap-x-2 text-[11px] text-muted">
        {made ? (
          <span data-testid="group-created">
            Group {made} created. Move its trucks in Admin → Reference data → Trucks.
          </span>
        ) : (
          <span>Not in the list?</span>
        )}
        <button
          type="button"
          className="font-medium text-accent underline-offset-2 hover:underline"
          onClick={() => {
            setOpen(true);
            setErr(null);
            setName(suggested.trim().split(/\s+/)[0]?.toUpperCase() ?? '');
          }}
        >
          + New group
        </button>
      </div>
    );
  return (
    <div className="mt-2 flex flex-col gap-1.5 rounded-[10px] bg-[var(--chip)] p-2.5">
      <span className="label">New group name</span>
      <div className="flex gap-2">
        <input
          className="input flex-1"
          aria-label="New group name"
          placeholder="e.g. ALEX"
          maxLength={40}
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            // Enter adds the group; it must not submit the user form around it.
            if (e.key === 'Enter') {
              e.preventDefault();
              void create();
            }
          }}
        />
        <button type="button" className="btn btn-primary" disabled={busy} onClick={create}>
          Add group
        </button>
        <button type="button" className="btn" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
      {err && (
        <span className="text-[12px] text-danger" role="alert">
          {err}
        </span>
      )}
      <span className="text-[11px] text-muted">
        Usually the dispatcher&apos;s name. It shows as a group on the board and in Gross.
      </span>
    </div>
  );
}

const toBody = (f: FormState) => ({
  username: f.username.trim().toLowerCase(),
  display_name: f.display_name.trim(),
  role: f.role,
  dispatcher_id: f.role === 'dispatch' ? f.dispatcher_id || null : null,
  dispatcher_ids: f.role === 'update' ? f.dispatcher_ids : [],
  read_only: f.read_only,
});

export function UsersTab() {
  const formatError = useErrorText();
  const me = useMe();
  const qc = useQueryClient();
  const toast = useToast();
  const users = useQuery({
    queryKey: ['admin', 'users'],
    queryFn: () => api<{ items: PublicUser[] }>('GET', '/admin/users'),
  });
  const disp = useDispatchers();
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<PublicUser | null>(null);
  const [deleting, setDeleting] = useState<PublicUser | null>(null);
  const [pw, setPw] = useState<string | null>(null);
  const [filter, setFilter] = useState('');

  const refresh = () => void qc.invalidateQueries({ queryKey: ['admin', 'users'] });
  const patch = useMutation({
    mutationFn: ({ id, body }: { id: string; body: Record<string, unknown> }) =>
      api<{ user: PublicUser; temp_password?: string }>('PATCH', `/admin/users/${id}`, body),
    onSuccess: (r) => {
      refresh();
      if (r.temp_password) setPw(r.temp_password);
      else toast({ title: 'Saved', tone: 'ok' });
    },
    onError: (e) => toast({ title: 'Not saved', description: formatError(e), tone: 'error' }),
  });
  const del = useMutation({
    mutationFn: (id: string) => api('DELETE', `/admin/users/${id}`),
    onSuccess: () => {
      refresh();
      toast({ title: 'User deleted', tone: 'ok' });
    },
    onError: (e) => toast({ title: 'Not deleted', description: formatError(e), tone: 'error' }),
  });

  if (users.isLoading) return <Loading />;
  if (users.error) return <ErrorState error={users.error} />;
  const dispatchers = disp.data?.items ?? [];
  const label = (id: string | null) =>
    dispatchers.find((d) => d.dispatcher_id === id)?.label ?? id ?? '—';
  // Admin is the top role: a CEO cannot change admin accounts or make admins.
  const roles = assignableRoles(me.user.role);
  const list = (users.data?.items ?? []).filter((u) => {
    const s = filter.trim().toLowerCase();
    return !s || `${u.username} ${u.display_name} ${u.role}`.toLowerCase().includes(s);
  });

  return (
    <div className="panel">
      <div className="flex flex-wrap items-center justify-between gap-3 p-3">
        <div className="font-medium">{users.data?.items.length} users</div>
        <input
          className="input input-sm ml-auto w-[220px]"
          placeholder="Filter users…"
          aria-label="Filter users"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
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
            <th>Group(s)</th>
            <th>Status</th>
            <th>Last sign-in (CT)</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {list.map((u) => {
            const self = u.user_id === me.user.user_id;
            const locked = !canManageUser(me.user.role, u.role);
            return (
              <tr key={u.user_id} data-user={u.username}>
                <td className="mono">{u.username}</td>
                <td>{u.display_name}</td>
                <td>{ROLE_LABEL[u.role]}</td>
                <td className="text-text-2">
                  {u.role === 'dispatch'
                    ? label(u.dispatcher_id)
                    : u.role === 'update'
                      ? u.dispatcher_ids.map(label).join(', ') || 'none'
                      : 'all'}
                </td>
                <td>
                  {!u.active ? (
                    <span className="text-danger">Blocked</span>
                  ) : u.read_only ? (
                    <span className="text-warn">View-only</span>
                  ) : u.must_change_password ? (
                    <span className="text-warn">Must change password</span>
                  ) : (
                    <span className="text-ok">Active</span>
                  )}
                </td>
                <td className="mono text-muted">
                  {u.last_login_at ? formatStamp(new Date(u.last_login_at), BUSINESS_TZ) : '—'}
                </td>
                <td className="whitespace-nowrap text-right">
                  {!locked && (
                    <>
                      <button className="btn btn-sm" onClick={() => setEditing(u)}>
                        Edit
                      </button>{' '}
                      <button
                        className="btn btn-sm"
                        onClick={() =>
                          patch.mutate({ id: u.user_id, body: { reset_password: true } })
                        }
                      >
                        Reset password
                      </button>{' '}
                    </>
                  )}
                  {!self && !locked && (
                    <>
                      <button
                        className={`btn btn-sm ${u.active ? 'btn-danger' : ''}`}
                        onClick={() => patch.mutate({ id: u.user_id, body: { active: !u.active } })}
                      >
                        {u.active ? 'Block' : 'Unblock'}
                      </button>{' '}
                      <button className="btn btn-sm btn-danger" onClick={() => setDeleting(u)}>
                        Delete
                      </button>
                    </>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <Modal
        open={creating || pw !== null}
        onOpenChange={(o) => !o && (setCreating(false), setPw(null))}
        title={pw ? 'Temporary password' : 'New user'}
        wide={!pw}
      >
        {pw ? (
          <OneTimePassword pw={pw} onDone={() => (setPw(null), setCreating(false))} />
        ) : (
          <UserForm
            initial={EMPTY}
            submitLabel="Create user"
            dispatchers={dispatchers}
            roles={roles}
            onSubmit={async (f) => {
              const r = await api<{ user: PublicUser; temp_password: string }>(
                'POST',
                '/admin/users',
                toBody(f),
              );
              setPw(r.temp_password);
              refresh();
            }}
          />
        )}
      </Modal>
      <Modal
        open={editing !== null}
        onOpenChange={(o) => !o && setEditing(null)}
        title={`Edit ${editing?.username ?? ''}`}
        wide
      >
        {editing && (
          <UserForm
            initial={{
              username: editing.username,
              display_name: editing.display_name,
              role: editing.role,
              dispatcher_id: editing.dispatcher_id ?? '',
              dispatcher_ids: editing.dispatcher_ids,
              read_only: editing.read_only,
            }}
            submitLabel="Save changes"
            dispatchers={dispatchers}
            roles={roles}
            onSubmit={async (f) => {
              const b = toBody(f);
              // Send only what changed (the server checks each change).
              const body: Record<string, unknown> = {};
              if (b.username !== editing.username) body.username = b.username;
              if (b.display_name !== editing.display_name) body.display_name = b.display_name;
              if (b.role !== editing.role) body.role = b.role;
              if (b.dispatcher_id !== editing.dispatcher_id) body.dispatcher_id = b.dispatcher_id;
              if (b.dispatcher_ids.join(',') !== editing.dispatcher_ids.join(','))
                body.dispatcher_ids = b.dispatcher_ids;
              if (b.read_only !== editing.read_only) body.read_only = b.read_only;
              if (Object.keys(body).length > 0)
                await api('PATCH', `/admin/users/${editing.user_id}`, body);
              setEditing(null);
              refresh();
              toast({ title: 'Saved', tone: 'ok' });
            }}
          />
        )}
      </Modal>
      <Confirm
        open={deleting !== null}
        title={`Delete ${deleting?.username ?? ''}?`}
        action="Delete user"
        onCancel={() => setDeleting(null)}
        onConfirm={() => {
          if (deleting) del.mutate(deleting.user_id);
          setDeleting(null);
        }}
      >
        The account is removed from the Users sheet and signed out everywhere. This cannot be
        undone. To keep the account and its history, use <b>Block</b> instead.
      </Confirm>
    </div>
  );
}
