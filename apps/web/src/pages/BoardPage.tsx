import { lazy, Suspense, useMemo, useState } from 'react';
import { Navigate, useSearchParams } from 'react-router-dom';
import {
  can,
  canEditTruckRow,
  editableFields,
  COUNTER_FILTERS,
  COUNTER_LABELS,
  computeCounters,
  formatDayUS,
  UPCOMING,
  type Counters,
  type TruckRow,
} from '@jm/shared';
import { GlassBoard } from '../components/GlassBoard';
import { BoardLoadDialog } from '../components/LoadDetails';
import { TopBar } from '../components/Shell';
import { ErrorState, Loading } from '../components/States';
import { useMe } from '../lib/auth';
import { useLive } from '../lib/live';

// The spreadsheet grid (and its table library) loads only when Sheet view is opened.
const BoardGrid = lazy(() =>
  import('../components/BoardGrid').then((m) => ({ default: m.BoardGrid })),
);

const ORDER: (keyof Counters)[] = [
  'ready',
  'reserved',
  'dispatched',
  'enroute',
  'shop',
  'reupdate',
  'home',
  'active',
  'total',
];

function matches(r: TruckRow, q: string): boolean {
  const s = q.toLowerCase();
  return [
    r.truck_id,
    r.driver,
    r.unit,
    r.eq,
    r.phone,
    r.status,
    r.load,
    r.trailer_id,
    r.eta_raw,
    r.origin,
    r.destination,
    r.notes,
  ]
    .join(' ')
    .toLowerCase()
    .includes(s);
}

export function BoardPage() {
  const me = useMe();
  const live = useLive();
  const [params, setParams] = useSearchParams();
  const [editingLoad, setEditingLoad] = useState<TruckRow | null>(null);
  const q = params.get('q') ?? '';
  const f = params.get('f') as keyof Counters | null;
  const group = params.get('group');
  const allowUpcoming = can(me.user.role, 'board.upcoming');

  const all = useMemo(() => live.board?.trucks ?? [], [live.board]);
  const counters = useMemo(() => computeCounters(all), [all]);
  const rows = useMemo(
    () =>
      all.filter(
        (r) => (!q || matches(r, q)) && (!f || !COUNTER_FILTERS[f] || COUNTER_FILTERS[f](r.status)),
      ),
    [all, q, f],
  );

  if (!allowUpcoming && group === UPCOMING) {
    const query = new URLSearchParams(params);
    query.delete('group');
    return <Navigate to={{ pathname: '/board', search: query.toString() }} replace />;
  }

  if (live.isLoading) return <Loading label="Loading board…" />;
  if (live.error || !live.board) return <ErrorState error={live.error} onRetry={live.refetch} />;

  // Default: the Glass board from the design. "Sheet view" is the spreadsheet grid for fast editing.
  const setView = (v: string | null) => {
    const p = new URLSearchParams(params);
    if (v) p.set('view', v);
    else p.delete('view');
    setParams(p, { replace: true });
  };
  if (params.get('view') !== 'sheet') return <GlassBoard onSheetView={() => setView('sheet')} />;

  const editingAllowed = live.mode !== 'SHEET' && live.online;
  const canEdit = (r: TruckRow) => editingAllowed && canEditTruckRow(me.user, r);

  return (
    <>
      <TopBar title="Board" subtitle={`Sheet view, ${formatDayUS(live.board.day)}`}>
        <button className="btn btn-sm" onClick={() => setView(null)}>
          Board view
        </button>
      </TopBar>
      <div
        className="mx-3 mt-2 flex flex-wrap gap-1.5 sm:mx-6"
        role="toolbar"
        aria-label="Counters"
      >
        {ORDER.map((k) => {
          const active = f === k;
          return (
            <button
              key={k}
              data-testid={`counter-${k}`}
              aria-pressed={active}
              onClick={() => {
                const p = new URLSearchParams(params);
                if (active) p.delete('f');
                else p.set('f', k);
                setParams(p, { replace: true });
              }}
              className={`focus-ring flex items-baseline gap-2 rounded-[10px] border px-3 py-1.5 ${
                active
                  ? 'border-accent bg-accent-soft text-accent'
                  : 'border-line bg-surface hover:bg-surface-2'
              }`}
            >
              <span className="text-[11px] uppercase tracking-wider text-muted">
                {COUNTER_LABELS[k]}
              </span>
              <span className="mono text-[15px] font-semibold">{counters[k]}</span>
            </button>
          );
        })}
        {(q || f) && (
          <button
            className="btn btn-sm ml-1 self-center"
            onClick={() => setParams(new URLSearchParams(), { replace: true })}
          >
            Clear filters
          </button>
        )}
      </div>
      <div className="mx-3 mb-3 mt-3 flex min-h-0 flex-1 flex-col sm:mx-6 sm:mb-6">
        <Suspense fallback={<Loading label="Loading sheet view…" />}>
          <BoardGrid
            rows={rows}
            groups={live.board.groups}
            planReachValue={live.board.plan_reach}
            canEditRow={canEdit}
            editableFields={editableFields(me.user)}
            allowUpcoming={allowUpcoming}
            cells={live.cells}
            flashes={live.flashes}
            remote={live.remote}
            onEdit={(t, field, v) => void live.editCell(t, field, v)}
            onEditLoad={setEditingLoad}
            showDatatruck={me.datatruck_links}
            focusGroup={group}
            hideGross={!can(me.user.role, 'gross.view')}
            testId="board-grid"
          />
        </Suspense>
      </div>
      {editingLoad && <BoardLoadDialog truck={editingLoad} onClose={() => setEditingLoad(null)} />}
    </>
  );
}
