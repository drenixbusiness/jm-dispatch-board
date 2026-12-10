/**
 * Live board data: TanStack Query for /board, one SSE stream for the whole app,
 * optimistic cell edits with rollback, and the per-cell UI states of the design
 * (saving, saved, failed, conflict, remote change).
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  can,
  loadWarningDays,
  type BoardResponse,
  type GrossDaily,
  type Mode,
  type SyncStatus,
  type TruckChangesInput,
  type TruckRow,
  type WorkingField,
} from '@jm/shared';
import { api, ApiError } from './api';
import { takeEarlyBoard } from './boot';
import { StreamClient } from './sse';
import { useDiagnostics, useErrorText, useMe } from './auth';
import { useToast } from './toast';

export type CellState = 'saving' | 'saved' | 'failed' | 'conflict';
export interface CellUi {
  state: CellState;
  message?: string;
  at: number;
}
export interface RemoteMark {
  by: string;
  at: number;
  fields: string[];
}

interface LiveCtx {
  board: BoardResponse | undefined;
  isLoading: boolean;
  error: unknown;
  connected: boolean;
  online: boolean;
  mode: Mode;
  sync: SyncStatus | undefined;
  cells: Map<string, CellUi>;
  remote: Map<string, RemoteMark>;
  /** Cells that should flash now (remote or conflict), key truck|field -> kind. */
  flashes: Map<string, { kind: 'remote' | 'conflict'; at: number }>;
  /** Resolves true when the server took the value, false when it did not (the cell says why). */
  editCell: (
    truckId: string,
    field: WorkingField,
    value: string | number | null,
  ) => Promise<boolean>;
  saveLoad: (truck: TruckRow, changes: TruckChangesInput) => Promise<void>;
  refetch: () => void;
}

const Ctx = createContext<LiveCtx | null>(null);

export const cellKey = (truck: string, field: string) => `${truck}|${field}`;

function useOnline(): boolean {
  const [online, setOnline] = useState(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine,
  );
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  return online;
}

export function LiveProvider({ children }: { children: ReactNode }) {
  const me = useMe();
  const diagnostics = useDiagnostics();
  const formatError = useErrorText();
  const qc = useQueryClient();
  const toast = useToast();
  const online = useOnline();
  const [connected, setConnected] = useState(false);
  const [cells, setCells] = useState<Map<string, CellUi>>(new Map());
  const [remote, setRemote] = useState<Map<string, RemoteMark>>(new Map());
  const [flashes, setFlashes] = useState<Map<string, { kind: 'remote' | 'conflict'; at: number }>>(
    new Map(),
  );
  const [modeOverride, setModeOverride] = useState<Mode | null>(null);

  const q = useQuery({
    queryKey: ['board'],
    // The first load uses the request started at boot; later loads ask the API.
    queryFn: async () => (await takeEarlyBoard()) ?? api<BoardResponse>('GET', '/board'),
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });

  const setCell = useCallback((key: string, ui: CellUi | null) => {
    setCells((m) => {
      const n = new Map(m);
      if (ui) n.set(key, ui);
      else n.delete(key);
      return n;
    });
  }, []);

  const flash = useCallback((keys: string[], kind: 'remote' | 'conflict') => {
    const at = Date.now();
    setFlashes((m) => {
      const n = new Map(m);
      keys.forEach((k) => n.set(k, { kind, at }));
      return n;
    });
    setTimeout(
      () =>
        setFlashes((m) => {
          const n = new Map(m);
          keys.forEach((k) => n.get(k)?.at === at && n.delete(k));
          return n;
        }),
      2600,
    );
  }, []);

  const replaceRow = useCallback(
    (row: TruckRow, opts: { force?: boolean } = {}) => {
      const known = serverRows.current.get(row.truck_id);
      if (!opts.force && known && known.version > row.version) return;
      serverRows.current.set(row.truck_id, row);
      // Keep this user's not-yet-confirmed edits visible on top of the server row.
      const overlay = pending.current.get(row.truck_id);
      const shown = overlay ? ({ ...row, ...overlay } as TruckRow) : row;
      qc.setQueryData<BoardResponse>(['board'], (b) => {
        if (!b) return b;
        return { ...b, trucks: b.trucks.map((t) => (t.truck_id === row.truck_id ? shown : t)) };
      });
    },
    [qc],
  );

  // Server rows as last confirmed (for rollback), pending optimistic fields, per-truck queues.
  const serverRows = useRef(new Map<string, TruckRow>());
  const pending = useRef(new Map<string, Record<string, unknown>>());
  const chains = useRef(new Map<string, Promise<void>>());
  useEffect(() => {
    if (!q.data) return;
    for (const t of q.data.trucks) {
      const known = serverRows.current.get(t.truck_id);
      if (!known || known.version <= t.version) {
        const overlay = pending.current.get(t.truck_id);
        if (!overlay) serverRows.current.set(t.truck_id, t);
      }
    }
  }, [q.data]);

  // SSE
  const lastStreamId = q.data?.stream_id ?? null;
  const started = useRef(false);
  const lastLoadWarning = useRef('');
  const seesLoads = can(me.user.role, 'loads.view');
  useEffect(() => {
    if (lastStreamId === null || started.current) return;
    started.current = true;
    const warnOnLoadChange = (row: TruckRow | GrossDaily, data: Record<string, unknown> | null) => {
      if (!seesLoads || data?.by === me.user.username) return;
      const fields = (data?.fields as string[] | undefined) ?? [];
      if (
        !fields.some(
          (f) => f === 'pickup_date' || f === 'delivery_date' || f === 'load' || f === 'load_ref',
        )
      )
        return;
      const days = loadWarningDays(row);
      const load = 'load' in row ? row.load : row.load_ref;
      if (days === null || !load) return;
      const stamp = 'updated_at_utc' in row ? row.updated_at_utc : row.updated_at;
      const warning = `${row.truck_id}|${load}|${stamp}`;
      if (lastLoadWarning.current === warning) return;
      lastLoadWarning.current = warning;
      toast({
        title: `Load ${load} spans ${days} days`,
        description: row.trailer_id ? `Trailer ${row.trailer_id}` : undefined,
        tone: 'error',
      });
    };
    const client = new StreamClient(
      (type, data) => {
        const d = data as Record<string, unknown> | null;
        switch (type) {
          case 'truck.updated': {
            const row = d?.row as TruckRow | undefined;
            if (!row) return;
            const by = String(d?.by ?? '');
            const fields = (d?.fields as string[] | undefined) ?? [];
            warnOnLoadChange(row, d);
            replaceRow(row);
            // A truck returning from Upcoming was absent from this viewer's board.
            if (
              !qc
                .getQueryData<BoardResponse>(['board'])
                ?.trucks.some((t) => t.truck_id === row.truck_id)
            )
              void qc.invalidateQueries({ queryKey: ['board'] });
            if (by !== me.user.username) {
              flash(
                fields.map((f) => cellKey(row.truck_id, f)),
                'remote',
              );
              setRemote((m) => new Map(m).set(row.truck_id, { by, at: Date.now(), fields }));
            }
            break;
          }
          case 'sync.status':
            qc.setQueryData<BoardResponse>(['board'], (b) =>
              b ? { ...b, sync: d as unknown as SyncStatus } : b,
            );
            break;
          case 'mode': {
            const mode = d?.mode as Mode | undefined;
            if (mode) {
              setModeOverride(mode);
              qc.setQueryData<BoardResponse>(['board'], (b) => (b ? { ...b, mode } : b));
            }
            break;
          }
          case 'ref.updated':
          case 'resync':
            void qc.invalidateQueries({ queryKey: ['board'] });
            void qc.invalidateQueries({ queryKey: ['loads'] });
            break;
          case 'gross.updated': {
            void qc.invalidateQueries({ queryKey: ['gross'] });
            if (seesLoads) void qc.invalidateQueries({ queryKey: ['loads'] });
            if (seesLoads) void qc.invalidateQueries({ queryKey: ['dashboard'] });
            const row = d?.row as GrossDaily | undefined;
            if (row) warnOnLoadChange(row, d);
            break;
          }
          case 'alert':
            void qc.invalidateQueries({ queryKey: ['alerts'] });
            break;
          case 'save.updated':
            void qc.invalidateQueries({ queryKey: ['save'] });
            break;
        }
      },
      (ok) => {
        setConnected(ok);
        if (ok) void qc.invalidateQueries({ queryKey: ['board'] });
      },
    );
    client.start(lastStreamId);
    return () => {
      client.stop();
      started.current = false;
    };
  }, [lastStreamId, me.user.username, qc, replaceRow, flash, seesLoads, toast]);

  // Expire remote dots after 2 minutes.
  useEffect(() => {
    const t = setInterval(() => {
      const cutoff = Date.now() - 120_000;
      setRemote((m) => {
        let changed = false;
        const n = new Map(m);
        for (const [k, v] of n) {
          if (v.at < cutoff) {
            n.delete(k);
            changed = true;
          }
        }
        return changed ? n : m;
      });
    }, 10_000);
    return () => clearInterval(t);
  }, []);

  const editCell = useCallback(
    async (truckId: string, field: WorkingField, value: string | number | null) => {
      const base = serverRows.current.get(truckId);
      if (!base) return false;
      const key = cellKey(truckId, field);
      // Optimistic: show the value at once.
      pending.current.set(truckId, { ...pending.current.get(truckId), [field]: value });
      replaceRow(base, { force: true });
      setCell(key, { state: 'saving', at: Date.now() });

      const clearPending = () => {
        const p = { ...pending.current.get(truckId) };
        delete p[field];
        if (Object.keys(p).length > 0) pending.current.set(truckId, p);
        else pending.current.delete(truckId);
      };

      // One request at a time per truck, each with the latest confirmed version.
      const run = async (): Promise<boolean> => {
        const cur = serverRows.current.get(truckId) ?? base;
        try {
          const res = await api<{ row: TruckRow; warnings: { code: string; message: string }[] }>(
            'PATCH',
            `/trucks/${encodeURIComponent(truckId)}/state`,
            {
              request_id: crypto.randomUUID(),
              expected_version: cur.version,
              changes: { [field]: value },
            },
          );
          clearPending();
          replaceRow(res.row, { force: true });
          setCell(key, { state: 'saved', at: Date.now() });
          setTimeout(
            () =>
              setCells((m) => (m.get(key)?.state === 'saved' ? (m.delete(key), new Map(m)) : m)),
            1700,
          );
          if (diagnostics)
            for (const w of res.warnings)
              toast({
                title: w.message,
                description: `${truckId}: "${String(value)}"`,
                tone: 'info',
              });
          return true;
        } catch (e) {
          clearPending();
          if (e instanceof ApiError && e.code === 'VER-001' && e.body?.current) {
            replaceRow(e.body.current as TruckRow, { force: true });
            setCell(key, null);
            flash([key], 'conflict');
            toast({ title: formatError(e), tone: 'warn' });
            return false;
          }
          // Roll back to the last confirmed row.
          replaceRow(serverRows.current.get(truckId) ?? cur, { force: true });
          const msg = e instanceof ApiError ? formatError(e) : 'Could not save.';
          setCell(key, { state: 'failed', message: msg, at: Date.now() });
          setTimeout(
            () =>
              setCells((m) => (m.get(key)?.state === 'failed' ? (m.delete(key), new Map(m)) : m)),
            5000,
          );
          if (e instanceof ApiError && e.code === 'MODE-001')
            void qc.invalidateQueries({ queryKey: ['board'] });
          return false;
        }
      };
      const next = (chains.current.get(truckId) ?? Promise.resolve()).then(run);
      chains.current.set(
        truckId,
        next.then(() => undefined),
      );
      return next;
    },
    [qc, replaceRow, setCell, flash, toast, diagnostics, formatError],
  );

  const mode = q.data?.mode ?? modeOverride ?? 'NORMAL';
  const saveLoad = useCallback(
    async (truck: TruckRow, changes: TruckChangesInput) => {
      const truckId = truck.truck_id;
      const request = (chains.current.get(truckId) ?? Promise.resolve()).then(async () => {
        const res = await api<{ row: TruckRow }>(
          'PATCH',
          `/trucks/${encodeURIComponent(truckId)}/state`,
          {
            request_id: crypto.randomUUID(),
            expected_version: truck.version,
            changes,
          },
        );
        replaceRow(res.row);
      });
      // Failed saves should leave the form open and must never block the next queued edit.
      chains.current.set(
        truckId,
        request.catch(() => undefined),
      );
      try {
        await request;
      } catch (e) {
        if (e instanceof ApiError && e.code === 'VER-001' && e.body?.current)
          replaceRow(e.body.current as TruckRow);
        throw e;
      }
    },
    [replaceRow],
  );
  const value = useMemo<LiveCtx>(
    () => ({
      board: q.data,
      isLoading: q.isLoading,
      error: q.error,
      connected,
      online,
      mode,
      sync: q.data?.sync,
      cells,
      remote,
      flashes,
      editCell,
      saveLoad,
      refetch: () => void q.refetch(),
    }),
    [
      q.data,
      q.isLoading,
      q.error,
      connected,
      online,
      mode,
      cells,
      remote,
      flashes,
      editCell,
      saveLoad,
      q,
    ],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useLive(): LiveCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error('LiveProvider missing');
  return c;
}
