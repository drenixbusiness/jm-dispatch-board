/**
 * Save board (owner's request, 2026-12-09). Per load: the booked rate, what the driver gets, the
 * difference ("Saved" when the company kept money, "Added" when it paid the driver more) and a
 * note. A dispatcher sees and changes only own group's rows; admin and CEO see every dispatcher
 * in one table. Each dispatcher's rows also go to their own tab in the Save board spreadsheet.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { FileUp, Pencil, Plus, Trash2 } from 'lucide-react';
import { memo, useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  businessDay,
  canEditSave,
  formatDayUS,
  formatMoney,
  isAdmin,
  saveAmount,
  saveKind,
  type SaveBoardResponse,
  type SaveImportReport,
  type SaveEntry,
} from '@jm/shared';
import { DateField } from '../components/DateField';
import { Confirm, Modal } from '../components/Modal';
import { Select } from '../components/Select';
import { titleCase, TopBar } from '../components/Shell';
import { Empty, ErrorState, Loading } from '../components/States';
import { api } from '../lib/api';
import { useErrorText, useMe } from '../lib/auth';
import { PHONE, useMedia } from '../lib/media';
import { useToast } from '../lib/toast';

const usd = (n: number) => formatMoney(n);
const signed = (n: number) => (n < 0 ? `-${formatMoney(-n)}` : formatMoney(n));

/** Rows brought from the old board may have no date. */
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
const showDay = (d: string) => (d ? formatDayUS(d) : '—');

/**
 * A load's driver is the name chosen, or a team load names that driver ("DARREN DAILEY & DAVID
 * RECOTTA" is a load of both). `name` is upper case.
 */
const hasDriver = (driver: string, name: string) => {
  const d = driver.trim().toUpperCase();
  return d === name || d.split(/[&/,]/).some((p) => p.trim() === name);
};

function KindChip({ kind }: { kind: SaveEntry['kind'] }) {
  return (
    <span
      className={`inline-block min-w-[64px] rounded-full px-2.5 py-0.5 text-center text-[11.5px] font-semibold text-white ${
        kind === 'Saved' ? 'bg-[#1e7e4a]' : 'bg-[#c5221f]'
      }`}
      data-kind={kind}
    >
      {kind}
    </span>
  );
}

const amountCls = (n: number) => (n < 0 ? 'text-danger' : 'text-ok');

type FormState = {
  dispatcher_id: string;
  load_id: string;
  driver: string;
  day: string;
  booked_rate: string;
  driver_rate: string;
  note: string;
};

function SaveForm({
  data,
  admin,
  entry,
  onDone,
}: {
  data: SaveBoardResponse;
  admin: boolean;
  entry: SaveEntry | null;
  onDone: () => void;
}) {
  const toast = useToast();
  const formatError = useErrorText();
  const [f, setF] = useState<FormState>(() => ({
    dispatcher_id:
      entry?.dispatcher_id ?? (data.groups.length === 1 ? data.groups[0]!.dispatcher_id : ''),
    load_id: entry?.load_id ?? '',
    driver: entry?.driver ?? '',
    day: entry?.day ?? businessDay(),
    booked_rate: entry ? String(entry.booked_rate) : '',
    driver_rate: entry ? String(entry.driver_rate) : '',
    note: entry?.note ?? '',
  }));
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const num = (s: string) => (s.trim() === '' ? NaN : Number(s.replace(/[$,\s]/g, '')));
  const booked = num(f.booked_rate);
  const driverRate = num(f.driver_rate);
  const amount =
    Number.isFinite(booked) && Number.isFinite(driverRate) ? saveAmount(booked, driverRate) : null;
  const drivers = useMemo(
    () =>
      [
        ...new Set(
          data.drivers
            .filter((d) => !f.dispatcher_id || d.dispatcher_id === f.dispatcher_id)
            .map((d) => d.name.toUpperCase()),
        ),
      ].sort(),
    [data.drivers, f.dispatcher_id],
  );
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setErr(null);
    if (admin && !f.dispatcher_id) return setErr('Choose the dispatcher.');
    if (!f.day) return setErr('Choose the date.');
    if (!Number.isFinite(booked) || booked < 0 || (booked === 0 && !(driverRate > 0)))
      return setErr('Enter the booked rate.');
    if (!Number.isFinite(driverRate) || driverRate < 0) return setErr("Enter the driver's rate.");
    setBusy(true);
    const body = {
      load_id: f.load_id.trim(),
      driver: f.driver.trim(),
      day: f.day,
      booked_rate: booked,
      driver_rate: driverRate,
      note: f.note.trim(),
      ...(admin ? { dispatcher_id: f.dispatcher_id } : {}),
    };
    try {
      if (entry) await api('PATCH', `/save/${entry.id}`, body);
      else await api('POST', '/save', body);
      toast({ title: entry ? 'Load updated' : 'Load added', tone: 'ok' });
      onDone();
    } catch (x) {
      setErr(formatError(x));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-3" aria-label="Save board load">
      {err && (
        <div className="rounded-[10px] bg-danger-soft px-3 py-2 text-danger" role="alert">
          {err}
        </div>
      )}
      {admin && (
        <label>
          <span className="label">Dispatcher</span>
          <Select
            label="Dispatcher"
            value={f.dispatcher_id}
            onChange={(v) => setF({ ...f, dispatcher_id: v })}
            className="w-full"
            options={[
              { value: '', label: 'Choose…' },
              ...data.groups.map((g) => ({ value: g.dispatcher_id, label: titleCase(g.label) })),
            ]}
          />
        </label>
      )}
      <div className="grid grid-cols-2 gap-3">
        <label>
          <span className="label">Load ID</span>
          <input
            className="input mono"
            required
            maxLength={40}
            autoFocus
            value={f.load_id}
            onChange={(e) => setF({ ...f, load_id: e.target.value })}
          />
        </label>
        <div className="flex flex-col">
          <span className="label">Date</span>
          <DateField label="Load date" value={f.day} onChange={(day) => setF({ ...f, day })} />
        </div>
      </div>
      <label>
        <span className="label">Driver name</span>
        <input
          className="input"
          required
          maxLength={80}
          list="save-drivers"
          placeholder="Start typing or pick a driver"
          value={f.driver}
          onChange={(e) => setF({ ...f, driver: e.target.value })}
        />
        <datalist id="save-drivers">
          {drivers.map((n) => (
            <option key={n} value={n} />
          ))}
        </datalist>
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label>
          <span className="label">Booked rate ($)</span>
          <input
            className="input mono"
            required
            inputMode="decimal"
            placeholder="1200.00"
            value={f.booked_rate}
            onChange={(e) => setF({ ...f, booked_rate: e.target.value })}
          />
        </label>
        <label>
          <span className="label">Driver&apos;s rate ($)</span>
          <input
            className="input mono"
            required
            inputMode="decimal"
            placeholder="1150.00"
            value={f.driver_rate}
            onChange={(e) => setF({ ...f, driver_rate: e.target.value })}
          />
        </label>
      </div>
      <div
        className="flex items-center justify-between rounded-[10px] bg-[var(--chip)] px-3 py-2"
        aria-live="polite"
      >
        <span className="text-text-2">Amount</span>
        {amount === null ? (
          <span className="text-faint">—</span>
        ) : (
          <span className="flex items-center gap-2">
            <b className={`mono ${amountCls(amount)}`} data-testid="save-amount">
              {signed(amount)}
            </b>
            <KindChip kind={saveKind(amount)} />
          </span>
        )}
      </div>
      <label>
        <span className="label">Note</span>
        <textarea
          className="input min-h-[60px] py-2"
          maxLength={300}
          value={f.note}
          onChange={(e) => setF({ ...f, note: e.target.value })}
        />
      </label>
      <div className="flex justify-end gap-2">
        <button type="button" className="btn" onClick={onDone}>
          Cancel
        </button>
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {entry ? 'Save changes' : 'Add load'}
        </button>
      </div>
    </form>
  );
}

const NO_FILTERS = { driver: '', load: '', from: '', to: '', kind: '', dispatcher: '' };
/** Rows drawn at first and added by "Show more". */
const PAGE = 100;

interface RowsProps {
  rows: SaveEntry[];
  groupName: (id: string) => string;
  editable: (e: SaveEntry) => boolean;
  onEdit: (e: SaveEntry) => void;
  onDelete: (e: SaveEntry) => void;
}

/** The table (tablet and desktop). Memoized: a dialog or a toast does not redraw the rows. */
const SaveTable = memo(function SaveTable({
  rows,
  groupName,
  editable,
  onEdit,
  onDelete,
}: RowsProps) {
  return (
    <div className="panel table-card overflow-x-auto">
      <table className="data-table" aria-label="Save board">
        <thead>
          <tr>
            {[
              'Load ID',
              'Driver Name',
              'Dispatcher',
              'Date',
              'Booked Rate',
              "Driver's rate",
              'Amount',
              'Save/Add',
              'Note',
              '',
            ].map((h, i) => (
              <th key={h || i} scope="col">
                {h ? h : <span className="sr-only">Actions</span>}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((e) => (
            <tr key={e.id} data-save={e.load_id}>
              <td className="mono">{e.load_id}</td>
              <td className="whitespace-nowrap">{e.driver.toUpperCase()}</td>
              <td>{groupName(e.dispatcher_id)}</td>
              <td className="mono whitespace-nowrap">{showDay(e.day)}</td>
              <td className="mono text-right">{usd(e.booked_rate)}</td>
              <td className="mono text-right">{usd(e.driver_rate)}</td>
              <td className={`mono text-right font-semibold ${amountCls(e.amount)}`}>
                {signed(e.amount)}
              </td>
              <td>
                <KindChip kind={e.kind} />
              </td>
              <td className="max-w-[320px] text-text-2">
                <span className="line-clamp-2" title={e.note}>
                  {e.note}
                </span>
              </td>
              <td className="whitespace-nowrap text-right">
                {editable(e) && (
                  <>
                    <button
                      className="btn btn-sm"
                      aria-label={`Edit load ${e.load_id}`}
                      onClick={() => onEdit(e)}
                    >
                      <Pencil size={13} />
                    </button>{' '}
                    <button
                      className="btn btn-sm text-danger"
                      aria-label={`Delete load ${e.load_id}`}
                      onClick={() => onDelete(e)}
                    >
                      <Trash2 size={13} />
                    </button>
                  </>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
});

/** One card per load (phones). */
const SaveCards = memo(function SaveCards({
  rows,
  admin,
  groupName,
  editable,
  onEdit,
  onDelete,
}: RowsProps & { admin: boolean }) {
  return (
    <div className="flex flex-col gap-2">
      {rows.map((e) => (
        <article key={e.id} className="panel p-3" data-save={e.load_id}>
          <div className="flex items-center justify-between gap-2">
            <span className="mono font-semibold">{e.load_id}</span>
            <span className="flex items-center gap-2">
              <b className={`mono ${amountCls(e.amount)}`}>{signed(e.amount)}</b>
              <KindChip kind={e.kind} />
            </span>
          </div>
          <dl className="mt-1 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-[13px]">
            <dt className="text-muted">Driver</dt>
            <dd>{e.driver.toUpperCase()}</dd>
            {admin && (
              <>
                <dt className="text-muted">Dispatcher</dt>
                <dd>{groupName(e.dispatcher_id)}</dd>
              </>
            )}
            <dt className="text-muted">Date</dt>
            <dd className="mono">{showDay(e.day)}</dd>
            <dt className="text-muted">Booked / Driver</dt>
            <dd className="mono">
              {usd(e.booked_rate)} / {usd(e.driver_rate)}
            </dd>
            {e.note && (
              <>
                <dt className="text-muted">Note</dt>
                <dd>{e.note}</dd>
              </>
            )}
          </dl>
          {editable(e) && (
            <div className="mt-2 flex justify-end gap-2">
              <button className="btn btn-sm" onClick={() => onEdit(e)}>
                <Pencil size={13} /> Edit
              </button>
              <button className="btn btn-sm text-danger" onClick={() => onDelete(e)}>
                <Trash2 size={13} /> Delete
              </button>
            </div>
          )}
        </article>
      ))}
    </div>
  );
});

export function SaveBoardPage() {
  const me = useMe();
  const qc = useQueryClient();
  const toast = useToast();
  const formatError = useErrorText();
  // No useLive here: the page needs no board data, and a board update anywhere would redraw
  // the whole table (Save board changes still come in: the app refreshes ['save']).
  const phone = useMedia(PHONE);
  const user = me.user;
  const admin = isAdmin(user.role);
  const q = useQuery({
    queryKey: ['save'],
    queryFn: () => api<SaveBoardResponse>('GET', '/save'),
  });
  const [filters, setFilters] = useState(NO_FILTERS);
  const [loadInput, setLoadInput] = useState('');
  const [form, setForm] = useState<{ entry: SaveEntry | null } | null>(null);
  const [deleting, setDeleting] = useState<SaveEntry | null>(null);
  const [importing, setImporting] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setFilters((f) => ({ ...f, load: loadInput.trim() })), 200);
    return () => clearTimeout(t);
  }, [loadInput]);
  const data = q.data;
  const labels = useMemo(
    () => new Map((data?.groups ?? []).map((g) => [g.dispatcher_id, titleCase(g.label)])),
    [data],
  );
  const groupName = useCallback((id: string) => labels.get(id) ?? titleCase(id), [labels]);
  const mayAdd = admin
    ? !user.read_only && (data?.groups.length ?? 0) > 0
    : canEditSave(user, user.dispatcher_id);
  const rows = useMemo(() => {
    const all = data?.entries ?? [];
    const load = filters.load.toLowerCase();
    return all.filter(
      (e) =>
        (!filters.driver || hasDriver(e.driver, filters.driver)) &&
        (!load || e.load_id.toLowerCase().includes(load)) &&
        (!filters.from || e.day >= filters.from) &&
        (!filters.to || e.day <= filters.to) &&
        (!filters.kind || e.kind === filters.kind) &&
        (!filters.dispatcher || e.dispatcher_id === filters.dispatcher),
    );
  }, [data, filters]);
  const totals = useMemo(() => {
    let saved = 0;
    let added = 0;
    for (const e of rows) {
      if (e.amount >= 0) saved += e.amount;
      else added += -e.amount;
    }
    return {
      saved: Math.round(saved * 100) / 100,
      added: Math.round(added * 100) / 100,
      net: Math.round((saved - added) * 100) / 100,
    };
  }, [rows]);
  // The Driver name list. A dispatcher chosen (or a dispatcher's own page): only the drivers on
  // that dispatcher's trucks today, not every name in its old loads (a driver who moved to
  // another team is not listed). A dispatcher with no trucks now (archived) lists the names in
  // its loads. All dispatchers: every driver on the board and every name in the Save board.
  const namesBy = useMemo(() => {
    const all = new Set<string>();
    const team = new Map<string, Set<string>>();
    const loads = new Map<string, Set<string>>();
    const add = (m: Map<string, Set<string>>, id: string, n: string) => {
      let s = m.get(id);
      if (!s) m.set(id, (s = new Set()));
      s.add(n);
    };
    for (const d of data?.drivers ?? []) {
      const n = d.name.trim().toUpperCase();
      if (!n) continue;
      all.add(n);
      add(team, d.dispatcher_id, n);
    }
    for (const e of data?.entries ?? []) {
      const n = e.driver.trim().toUpperCase();
      if (!n) continue;
      all.add(n);
      add(loads, e.dispatcher_id, n);
    }
    return { all, team, loads };
  }, [data]);
  const scope = admin ? filters.dispatcher : (user.dispatcher_id ?? '');
  const namesOf = useCallback(
    (dispatcher: string) =>
      !dispatcher
        ? namesBy.all
        : (namesBy.team.get(dispatcher) ?? namesBy.loads.get(dispatcher) ?? new Set<string>()),
    [namesBy],
  );
  const driverOptions = useMemo(
    () => [
      { value: '', label: 'All drivers' },
      ...[...namesOf(scope)]
        .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
        .map((n) => ({ value: n, label: n })),
    ],
    [namesOf, scope],
  );
  const filtered = Object.values(filters).some(Boolean) || !!loadInput;
  const remove = async (e: SaveEntry) => {
    try {
      await api('DELETE', `/save/${e.id}`);
      toast({ title: `Load ${e.load_id} deleted`, tone: 'ok' });
      void qc.invalidateQueries({ queryKey: ['save'] });
    } catch (x) {
      toast({ title: formatError(x), tone: 'error' });
    }
  };
  const editable = useCallback((e: SaveEntry) => canEditSave(user, e.dispatcher_id), [user]);
  const openEdit = useCallback((e: SaveEntry) => setForm({ entry: e }), []);
  // A page of rows at a time (a slow phone draws 100 rows at once, not 2,000). New filters start
  // from the first page again.
  const [paged, setPaged] = useState({ filters, limit: PAGE });
  const limit = paged.filters === filters ? paged.limit : PAGE;
  const visible = useMemo(() => rows.slice(0, limit), [rows, limit]);
  const sheet = data?.sheet;
  return (
    <>
      <TopBar title="Save board">
        {admin && !user.read_only && (
          <button className="btn" onClick={() => setImporting(true)}>
            <FileUp size={15} /> Import old board
          </button>
        )}
        {mayAdd && (
          <button className="btn btn-primary" onClick={() => setForm({ entry: null })}>
            <Plus size={15} /> Add load
          </button>
        )}
      </TopBar>
      <div
        className="min-h-0 flex-1 overflow-y-auto px-3 pb-4 pt-2 sm:px-6 sm:pb-6"
        data-testid="save-board"
      >
        <p className="mb-2 text-[12.5px] text-muted">
          {admin
            ? 'Every dispatcher in one table. Each dispatcher also has a tab in the Save board sheet.'
            : 'Your loads only. Other dispatchers do not see them.'}{' '}
          {sheet &&
            (!sheet.connected
              ? 'The Save board sheet is not connected yet.'
              : sheet.error
                ? 'The sheet could not be updated; it will try again.'
                : sheet.pending > 0
                  ? 'Writing to the sheet…'
                  : 'The sheet is up to date.')}
        </p>
        {sheet?.hint && (
          <div
            className="mb-3 rounded-[10px] bg-danger-soft px-3 py-2 text-[13px] text-danger"
            role="alert"
            data-testid="save-sheet-hint"
          >
            {sheet.hint}
          </div>
        )}
        {/* The fields share the whole width: each grows by its weight (driver names are long,
            Save/Add is short) and wraps to the next line on a narrow screen. Every weight is 1 or
            more, so a field alone on a line fills it. */}
        <section
          className="panel mb-3 flex flex-wrap items-end gap-x-3 gap-y-2.5 p-3"
          role="search"
          aria-label="Save board filters"
        >
          <label className="flex min-w-0 flex-[1.4_1_10rem] flex-col gap-1">
            <span className="label !mb-0">Load ID</span>
            <input
              className="input mono h-9 w-full min-w-0 max-sm:h-11"
              type="search"
              placeholder="Any load"
              maxLength={40}
              value={loadInput}
              onChange={(e) => setLoadInput(e.target.value)}
            />
          </label>
          <div className="flex min-w-0 flex-[2.2_1_13rem] flex-col gap-1">
            <span className="label !mb-0" aria-hidden>
              Driver name
            </span>
            <Select
              label="Driver name"
              searchable
              listMinWidth={240}
              value={filters.driver}
              onChange={(v) => setFilters({ ...filters, driver: v })}
              options={driverOptions}
            />
          </div>
          <div className="grid min-w-0 flex-[2.8_1_17rem] grid-cols-2 gap-3">
            <div className="flex min-w-0 flex-col gap-1">
              <span className="label !mb-0" aria-hidden>
                Date from
              </span>
              <DateField
                label="Date from"
                placeholder="Any date"
                value={filters.from}
                max={filters.to || undefined}
                onChange={(v) => setFilters({ ...filters, from: v })}
              />
            </div>
            <div className="flex min-w-0 flex-col gap-1">
              <span className="label !mb-0" aria-hidden>
                Date to
              </span>
              <DateField
                label="Date to"
                placeholder="Any date"
                value={filters.to}
                min={filters.from || undefined}
                onChange={(v) => setFilters({ ...filters, to: v })}
              />
            </div>
          </div>
          <div className="flex min-w-0 flex-[1_1_8rem] flex-col gap-1">
            <span className="label !mb-0" aria-hidden>
              Save/Add
            </span>
            <Select
              label="Save or Add"
              value={filters.kind}
              onChange={(v) => setFilters({ ...filters, kind: v })}
              options={[
                { value: '', label: 'All' },
                { value: 'Saved', label: 'Saved' },
                { value: 'Added', label: 'Added' },
              ]}
            />
          </div>
          {admin && (
            <div className="flex min-w-0 flex-[1.6_1_11rem] flex-col gap-1">
              <span className="label !mb-0" aria-hidden>
                Dispatcher
              </span>
              <Select
                label="Dispatcher"
                value={filters.dispatcher}
                onChange={(v) =>
                  // A driver of another dispatcher is no longer in the list: show all drivers.
                  setFilters({
                    ...filters,
                    dispatcher: v,
                    driver: filters.driver && !namesOf(v).has(filters.driver) ? '' : filters.driver,
                  })
                }
                options={[
                  { value: '', label: 'All dispatchers' },
                  ...(data?.groups ?? []).map((g) => ({
                    value: g.dispatcher_id,
                    label: titleCase(g.label),
                  })),
                ]}
              />
            </div>
          )}
          {filtered && (
            <button
              type="button"
              className="btn h-9 flex-none max-sm:h-11"
              onClick={() => {
                setFilters(NO_FILTERS);
                setLoadInput('');
              }}
            >
              Clear filters
            </button>
          )}
        </section>
        {q.error ? (
          <ErrorState error={q.error} onRetry={() => void q.refetch()} />
        ) : !data ? (
          <Loading />
        ) : (
          <>
            <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-4" data-testid="save-totals">
              {[
                ['Loads', String(rows.length), ''],
                ['Saved', usd(totals.saved), 'text-ok'],
                ['Added', usd(totals.added), 'text-danger'],
                ['Net', signed(totals.net), amountCls(totals.net)],
              ].map(([k, v, cls]) => (
                <div key={k} className="panel flex flex-col px-3 py-2">
                  <span className="text-[12px] text-muted">{k}</span>
                  <b className={`mono text-[17px] ${cls}`}>{v}</b>
                </div>
              ))}
            </div>
            {rows.length === 0 ? (
              <Empty title={filtered ? 'No matching loads' : 'No loads yet'}>
                {!filtered && sheet?.hint
                  ? 'The rows already in the Save board sheet come in once the board can open it.'
                  : !filtered && mayAdd
                    ? 'Add a load to record what you saved or added for the driver.'
                    : null}
              </Empty>
            ) : (
              <>
                {phone ? (
                  <SaveCards
                    rows={visible}
                    admin={admin}
                    groupName={groupName}
                    editable={editable}
                    onEdit={openEdit}
                    onDelete={setDeleting}
                  />
                ) : (
                  <SaveTable
                    rows={visible}
                    groupName={groupName}
                    editable={editable}
                    onEdit={openEdit}
                    onDelete={setDeleting}
                  />
                )}
                {rows.length > visible.length && (
                  <div
                    className="mt-3 flex flex-wrap items-center justify-center gap-3 text-[12.5px] text-muted"
                    data-testid="save-more"
                  >
                    <span>
                      {visible.length} of {rows.length} loads shown
                    </span>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => setPaged({ filters, limit: limit + PAGE })}
                    >
                      Show {Math.min(PAGE, rows.length - visible.length)} more
                    </button>
                  </div>
                )}
              </>
            )}
          </>
        )}
      </div>
      <Modal
        open={form !== null}
        onOpenChange={(o) => !o && setForm(null)}
        title={form?.entry ? `Edit load ${form.entry.load_id}` : 'Add load'}
        wide
      >
        {form && data && (
          <SaveForm
            data={data}
            admin={admin}
            entry={form.entry}
            onDone={() => {
              setForm(null);
              void qc.invalidateQueries({ queryKey: ['save'] });
            }}
          />
        )}
      </Modal>
      <Modal
        open={importing}
        onOpenChange={(o) => !o && setImporting(false)}
        title="Import the old Save Board"
        wide
      >
        {importing && (
          <ImportOld
            onDone={() => {
              setImporting(false);
              void qc.invalidateQueries({ queryKey: ['save'] });
            }}
          />
        )}
      </Modal>
      <Confirm
        open={deleting !== null}
        title={`Delete load ${deleting?.load_id ?? ''}?`}
        action="Delete"
        onCancel={() => setDeleting(null)}
        onConfirm={() => {
          if (deleting) void remove(deleting);
          setDeleting(null);
        }}
      >
        The row is removed from the Save board and from the sheet.
      </Confirm>
    </>
  );
}

/** Admin and CEO: bring the old "Save Board" tab in, each dispatcher's rows to own group. */
function ImportOld({ onDone }: { onDone: () => void }) {
  const toast = useToast();
  const formatError = useErrorText();
  const [link, setLink] = useState('');
  const [file, setFile] = useState<{ name: string; text: string } | null>(null);
  const [report, setReport] = useState<SaveImportReport | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const source = file ? { csv: file.text } : { spreadsheet: link.trim() };
  const run = async (dry: boolean) => {
    setErr(null);
    if (!file && link.trim().length < 10)
      return setErr('Paste the link of the old board, or choose its CSV file.');
    setBusy(true);
    try {
      const r = await api<SaveImportReport>('POST', '/save/import', { ...source, dry_run: dry });
      if (dry) setReport(r);
      else {
        toast({
          title: r.imported ? `${plural(r.imported, 'row')} imported` : 'Nothing new to import',
          tone: 'ok',
        });
        onDone();
      }
    } catch (x) {
      setErr(formatError(x));
    } finally {
      setBusy(false);
    }
  };
  const fresh = report ? report.rows - report.already : 0;
  return (
    <div className="flex flex-col gap-3">
      {err && (
        <div className="rounded-[10px] bg-danger-soft px-3 py-2 text-danger" role="alert">
          {err}
        </div>
      )}
      <p className="text-muted">
        Every row goes to its dispatcher&rsquo;s group and tab. Rows already imported are not added
        twice.
      </p>
      <label>
        <span className="label">Link of the old board</span>
        <input
          className="input"
          placeholder="https://docs.google.com/spreadsheets/d/…"
          value={link}
          disabled={!!file}
          onChange={(e) => {
            setLink(e.target.value);
            setReport(null);
          }}
        />
        <span className="text-xs text-muted">
          The board&rsquo;s service account needs Viewer access to it.
        </span>
      </label>
      <label>
        <span className="label">Or its &ldquo;Save Board&rdquo; tab as CSV</span>
        <input
          type="file"
          accept=".csv,text/csv"
          className="input"
          aria-label="CSV file"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            setReport(null);
            setFile(f ? { name: f.name, text: await f.text() } : null);
          }}
        />
        <span className="text-xs text-muted">
          In the old sheet: open the Save Board tab, File → Download → CSV.
        </span>
      </label>
      {report && (
        <div className="rounded-[12px] border border-line p-3" data-import-report>
          <div className="font-semibold">
            {report.tab}: {plural(report.rows, 'row')}, {fresh} new
            {report.already ? `, ${report.already} already here` : ''}
          </div>
          <ul className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 sm:grid-cols-3">
            {report.by_dispatcher.map((d) => (
              <li key={`${d.name}|${d.label}`} className="flex justify-between gap-2">
                <span>
                  {d.name}
                  {d.name.toLowerCase() !== d.label.toLowerCase() && (
                    <span className="text-muted"> → {titleCase(d.label)}</span>
                  )}
                </span>
                <span className="mono">{d.new_rows}</span>
              </li>
            ))}
          </ul>
          {report.skipped.length > 0 && (
            <details className="mt-2">
              <summary className="cursor-pointer text-warn">
                {plural(report.skipped.length, 'row')} left out
              </summary>
              <ul className="mt-1 text-sm text-muted">
                {report.skipped.map((s) => (
                  <li key={s.row}>
                    Row {s.row}: {s.reason}
                  </li>
                ))}
              </ul>
            </details>
          )}
          {report.fixed.length > 0 && (
            <details className="mt-1">
              <summary className="cursor-pointer text-muted">
                {plural(report.fixed.length, 'row')} brought in with a fix
              </summary>
              <ul className="mt-1 text-sm text-muted">
                {report.fixed.map((s, i) => (
                  <li key={i}>
                    Row {s.row}: {s.what}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}
      <div className="flex justify-end gap-2">
        <button className="btn" disabled={busy} onClick={() => void run(true)}>
          Check
        </button>
        <button
          className="btn btn-primary"
          disabled={busy || !report || fresh === 0}
          onClick={() => void run(false)}
        >
          Import {report ? fresh : ''} rows
        </button>
      </div>
    </div>
  );
}
