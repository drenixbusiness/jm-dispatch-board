/**
 * The board grid: dispatcher groups (sticky, collapsible) + UPCOMING section,
 * 13 data columns + a row gutter. Keyboard: arrows move, Enter edits, Esc cancels,
 * Tab moves right, status hotkeys inside the status menu.
 */
import * as Popover from '@radix-ui/react-popover';
import * as Tooltip from '@radix-ui/react-tooltip';
import {
  createColumnHelper,
  getCoreRowModel,
  useReactTable,
  type ColumnDef,
} from '@tanstack/react-table';
import { Check, ChevronDown, ChevronRight, Equal, Loader2, Lock } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import {
  formatMoney,
  formatPhone,
  isUpcomingRow,
  planReach,
  relativeMinutes,
  UPCOMING,
  type GroupHeader,
  type TruckRow,
  type WorkingField,
} from '@jm/shared';
import { cellKey, type CellUi, type RemoteMark } from '../lib/live';
import { GroupTitle, useViewWidth } from './GroupTitle';
import { DatatruckLink, LoadSummary } from './LoadDetails';
import { StatusMenu } from './StatusMenu';
import { StatusPill } from './StatusPill';

type ColKey =
  | 'driver'
  | 'unit'
  | 'eq'
  | 'phone'
  | 'status'
  | 'load'
  | 'eta_raw'
  | 'origin'
  | 'destination'
  | 'total'
  | 'plan_reach'
  | 'notes'
  | 'dispatch';

interface ColMeta {
  key: ColKey;
  label: string;
  width: number;
  editable: boolean;
  computed?: boolean;
  mono?: boolean;
  align?: 'right';
}

export const COLS: ColMeta[] = [
  { key: 'driver', label: 'Driver', width: 180, editable: false },
  { key: 'unit', label: 'Unit', width: 64, editable: false, mono: true },
  { key: 'eq', label: 'EQ', width: 50, editable: false },
  { key: 'phone', label: 'Phone', width: 136, editable: false, mono: true },
  { key: 'status', label: 'Status', width: 150, editable: true },
  { key: 'load', label: 'Load', width: 112, editable: true, mono: true },
  { key: 'eta_raw', label: 'ETA', width: 150, editable: true },
  { key: 'origin', label: 'Origin', width: 140, editable: true },
  { key: 'destination', label: 'Destination', width: 140, editable: true },
  { key: 'total', label: 'Total', width: 100, editable: true, mono: true, align: 'right' },
  {
    key: 'plan_reach',
    label: 'Plan Reach',
    width: 100,
    editable: false,
    computed: true,
    mono: true,
    align: 'right',
  },
  { key: 'notes', label: 'Notes', width: 230, editable: true },
  { key: 'dispatch', label: 'Disp', width: 52, editable: false, computed: true, mono: true },
];

const helper = createColumnHelper<TruckRow>();

export interface GridProps {
  rows: TruckRow[];
  groups: GroupHeader[];
  planReachValue: number;
  canEditRow: (r: TruckRow) => boolean;
  /** Working fields this user may change (default: all editable columns). */
  editableFields?: readonly string[];
  allowUpcoming: boolean;
  cells?: Map<string, CellUi>;
  flashes?: Map<string, { kind: 'remote' | 'conflict'; at: number }>;
  remote?: Map<string, RemoteMark>;
  onEdit?: (truckId: string, field: WorkingField, value: string | number | null) => void;
  onEditLoad?: (row: TruckRow) => void;
  showDatatruck?: boolean;
  /** Group ids that must be expanded (e.g. sidebar jump). */
  focusGroup?: string | null;
  testId?: string;
  /** Hide the week's Total and Plan reach (users who do not see Gross: updaters, afterhours). */
  hideGross?: boolean;
}

interface Section {
  id: string;
  header: GroupHeader | null;
  rows: TruckRow[];
}

function display(r: TruckRow, key: ColKey, plan: number, groups: GroupHeader[]): ReactNode {
  switch (key) {
    case 'phone':
      return formatPhone(r.phone);
    case 'total':
      return formatMoney(r.total);
    case 'plan_reach': {
      const p = planReach(r.total, plan);
      return p === null ? (
        ''
      ) : (
        <span className={p < 0 ? 'text-danger' : 'text-ok'}>{formatMoney(p)}</span>
      );
    }
    case 'dispatch':
      return groups.find((g) => g.dispatcher_id === r.dispatcher_id)?.sort_order ?? '';
    case 'status':
      return <StatusPill code={r.status} />;
    case 'load':
      return <LoadSummary data={r} compact />;
    default:
      return String((r as unknown as Record<string, unknown>)[key] ?? '');
  }
}

function rawValue(r: TruckRow, key: ColKey): string {
  if (key === 'total') return r.total === null ? '' : String(r.total);
  return String((r as unknown as Record<string, unknown>)[key] ?? '');
}

export function BoardGrid(p: GridProps) {
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [focus, setFocus] = useState<{ row: number; col: number } | null>(null);
  const [editing, setEditing] = useState<{ row: number; col: number; value: string } | null>(null);
  const [menuFor, setMenuFor] = useState<number | null>(null);
  const tableRef = useRef<HTMLDivElement | null>(null);
  // Group titles stay centered on screen while the grid scrolls sideways (--view-w).
  const viewRef = useViewWidth();
  const gridRef = useCallback(
    (el: HTMLDivElement | null) => {
      tableRef.current = el;
      viewRef(el);
    },
    [viewRef],
  );
  /** Set when Enter/Esc/Tab already finished the edit, so the blur that follows does not commit twice. */
  const editDone = useRef(false);
  /** True between starting an edit and the input getting focus. */
  const editOpening = useRef(false);

  const cols = useMemo(
    () => (p.hideGross ? COLS.filter((c) => c.key !== 'total' && c.key !== 'plan_reach') : COLS),
    [p.hideGross],
  );
  const columns = useMemo<ColumnDef<TruckRow, unknown>[]>(
    () =>
      cols.map((c) => helper.display({ id: c.key, header: c.label, size: c.width })) as ColumnDef<
        TruckRow,
        unknown
      >[],
    [cols],
  );
  const table = useReactTable({
    data: p.rows,
    columns,
    getCoreRowModel: getCoreRowModel(),
    getRowId: (r) => r.truck_id,
  });

  const sections = useMemo<Section[]>(() => {
    const known = new Set(p.groups.map((g) => g.dispatcher_id));
    const all = table.getRowModel().rows.map((r) => r.original);
    const out: Section[] = p.groups.map((g) => ({
      id: g.dispatcher_id,
      header: g,
      rows: all.filter((r) => r.dispatcher_id === g.dispatcher_id && r.status !== UPCOMING),
    }));
    if (p.allowUpcoming)
      out.push({ id: UPCOMING, header: null, rows: all.filter((r) => isUpcomingRow(r, known)) });
    return out.filter((s) => s.rows.length > 0 || s.header);
  }, [table, p.groups, p.rows, p.allowUpcoming]);

  // Flat list of visible rows for keyboard navigation.
  const flat = useMemo(
    () => sections.flatMap((s) => (collapsed.has(s.id) ? [] : s.rows)),
    [sections, collapsed],
  );

  useEffect(() => {
    if (p.focusGroup) {
      setCollapsed((c) => {
        const n = new Set(c);
        n.delete(p.focusGroup as string);
        return n;
      });
      document.getElementById(`group-${p.focusGroup}`)?.scrollIntoView({ block: 'start' });
    }
  }, [p.focusGroup]);

  const cellId = (row: number, col: number) => `${p.testId ?? 'grid'}-c-${row}-${col}`;
  const focusCell = useCallback(
    (row: number, col: number) => {
      const r = Math.max(0, Math.min(flat.length - 1, row));
      const c = Math.max(0, Math.min(cols.length - 1, col));
      setFocus({ row: r, col: c });
      // Focus now if the cell exists (so the next key lands there), else after the re-render.
      const el = document.getElementById(cellId(r, c));
      if (el) el.focus();
      else requestAnimationFrame(() => document.getElementById(cellId(r, c))?.focus());
    },
    [flat.length, cols.length],
  );

  const fieldOk = (col: ColMeta) =>
    col.editable && (!p.editableFields || p.editableFields.includes(col.key));
  const isEditable = (row: TruckRow, col: ColMeta) =>
    !!p.onEdit && fieldOk(col) && p.canEditRow(row);

  const commit = (rowIdx: number, colIdx: number, value: string) => {
    const r = flat[rowIdx];
    const c = cols[colIdx];
    if (!r || !c || !p.onEdit) return;
    if (value === rawValue(r, c.key)) return;
    p.onEdit(
      r.truck_id,
      c.key as WorkingField,
      c.key === 'total' ? (value.trim() === '' ? null : value) : value,
    );
  };

  const startEdit = (rowIdx: number, colIdx: number, initial?: string) => {
    const r = flat[rowIdx];
    const c = cols[colIdx];
    if (!r || !c || !isEditable(r, c)) return;
    if (c.key === 'load') {
      p.onEditLoad?.(r);
      return;
    }
    if (c.key === 'status') {
      setMenuFor(rowIdx);
      return;
    }
    editDone.current = false;
    editOpening.current = true;
    setEditing({ row: rowIdx, col: colIdx, value: initial ?? rawValue(r, c.key) });
  };

  const onCellKey = (e: KeyboardEvent<HTMLDivElement>, rowIdx: number, colIdx: number) => {
    // Keys typed fast, before the new input has focus, belong to the edit that just started.
    if (editOpening.current) {
      if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        const ch = e.key;
        setEditing((p) => (p ? { ...p, value: p.value + ch } : p));
      }
      return;
    }
    if (editing || menuFor !== null) return;
    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        focusCell(rowIdx + 1, colIdx);
        break;
      case 'ArrowUp':
        e.preventDefault();
        focusCell(rowIdx - 1, colIdx);
        break;
      case 'ArrowLeft':
        e.preventDefault();
        focusCell(rowIdx, colIdx - 1);
        break;
      case 'ArrowRight':
        e.preventDefault();
        focusCell(rowIdx, colIdx + 1);
        break;
      case 'Tab':
        e.preventDefault();
        focusCell(rowIdx, colIdx + (e.shiftKey ? -1 : 1));
        break;
      case 'Enter':
      case 'F2':
        e.preventDefault();
        startEdit(rowIdx, colIdx);
        break;
      default:
        // Typing a character on a text cell starts editing with that character.
        if (
          e.key.length === 1 &&
          !e.ctrlKey &&
          !e.metaKey &&
          !e.altKey &&
          cols[colIdx]?.key !== 'status'
        ) {
          const r = flat[rowIdx];
          const c = cols[colIdx];
          if (r && c && isEditable(r, c)) {
            e.preventDefault();
            startEdit(rowIdx, colIdx, e.key);
          }
        }
    }
  };

  let rowCounter = -1;
  return (
    <Tooltip.Provider delayDuration={250}>
      <div
        ref={gridRef}
        className="panel table-card board-card min-h-0 flex-1 overflow-auto"
        data-testid={p.testId ?? 'board-grid'}
      >
        <table className="board-table" role="grid" aria-rowcount={flat.length}>
          <colgroup>
            <col style={{ width: 30 }} />
            {cols.map((c) => (
              <col key={c.key} style={{ width: c.width }} />
            ))}
          </colgroup>
          <thead>
            {table.getHeaderGroups().map((hg) => (
              <tr key={hg.id}>
                <th aria-label="row" />
                {hg.headers.map((h, i) => {
                  const c = cols[i] as ColMeta;
                  return (
                    <th key={h.id} className={c.align === 'right' ? 'text-right' : ''}>
                      <span className="inline-flex items-center gap-1">
                        {!fieldOk(c) && !c.computed && <Lock size={10} aria-label="read-only" />}
                        {c.computed && <Equal size={10} aria-label="computed" />}
                        {c.label}
                      </span>
                    </th>
                  );
                })}
              </tr>
            ))}
          </thead>
          <tbody>
            {sections.map((s) => {
              const isCollapsed = collapsed.has(s.id);
              const readOnly =
                s.rows.length > 0 && !!p.onEdit && s.rows.every((r) => !p.canEditRow(r));
              return [
                <tr key={`g-${s.id}`} className="group-row" id={`group-${s.id}`}>
                  <td colSpan={cols.length + 1}>
                    <button
                      className="focus-ring sticky left-0 flex items-center justify-center px-8 py-1.5"
                      style={{ width: 'var(--view-w, 100%)' }}
                      aria-expanded={!isCollapsed}
                      onClick={() =>
                        setCollapsed((c) => {
                          const n = new Set(c);
                          if (n.has(s.id)) n.delete(s.id);
                          else n.add(s.id);
                          return n;
                        })
                      }
                    >
                      <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted">
                        {isCollapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
                      </span>
                      {/* As the Board sheet titles a group: Main Disp, Main Upd, Afterhours. */}
                      <GroupTitle
                        group={s.header ?? null}
                        before={readOnly ? <Lock size={11} aria-label="read-only" /> : undefined}
                      />
                    </button>
                  </td>
                </tr>,
                ...(isCollapsed
                  ? []
                  : s.rows.map((r) => {
                      rowCounter++;
                      const rowIdx = rowCounter;
                      const rm = p.remote?.get(r.truck_id);
                      return (
                        <tr key={r.truck_id} data-truck={r.truck_id} aria-rowindex={rowIdx + 1}>
                          <td className="text-center text-[10px] text-muted">
                            {rm ? (
                              <Tooltip.Root>
                                <Tooltip.Trigger asChild>
                                  <span
                                    className="inline-block size-2 rounded-full bg-accent"
                                    aria-label={`Changed by ${rm.by}`}
                                  />
                                </Tooltip.Trigger>
                                <Tooltip.Portal>
                                  <Tooltip.Content
                                    className="panel z-50 px-2 py-1 text-[12px]"
                                    sideOffset={4}
                                  >
                                    Changed by {rm.by},{' '}
                                    {relativeMinutes(new Date(rm.at).toISOString())}
                                  </Tooltip.Content>
                                </Tooltip.Portal>
                              </Tooltip.Root>
                            ) : (
                              <span className="mono">{rowIdx + 1}</span>
                            )}
                          </td>
                          {cols.map((c, colIdx) => {
                            const editable = isEditable(r, c);
                            const key = cellKey(r.truck_id, c.key);
                            const ui = p.cells?.get(key);
                            const fl = p.flashes?.get(key);
                            const isFocus = focus?.row === rowIdx && focus.col === colIdx;
                            const isEditing = editing?.row === rowIdx && editing.col === colIdx;
                            const cls = [
                              'cell',
                              c.mono ? 'mono' : '',
                              c.align === 'right' ? 'justify-end' : '',
                              c.key === 'load' && p.showDatatruck && r.load ? 'min-w-0 flex-1' : '',
                              editable ? 'cell-editable' : 'cell-ro',
                              isFocus ? 'cell-focus' : '',
                              ui?.state === 'failed' ? 'cell-failed' : '',
                              fl ? (fl.kind === 'remote' ? 'flash-remote' : 'flash-conflict') : '',
                            ].join(' ');
                            const content = isEditing ? (
                              <input
                                autoFocus
                                onFocus={() => {
                                  editOpening.current = false;
                                }}
                                aria-label={c.label}
                                value={editing.value}
                                maxLength={c.key === 'notes' ? 200 : c.key === 'load' ? 60 : 80}
                                onChange={(e) => setEditing({ ...editing, value: e.target.value })}
                                onKeyDown={(e) => {
                                  e.stopPropagation();
                                  if (e.key === 'Enter' || e.key === 'Escape' || e.key === 'Tab')
                                    editDone.current = true;
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    commit(rowIdx, colIdx, editing.value);
                                    setEditing(null);
                                    focusCell(rowIdx, colIdx);
                                  } else if (e.key === 'Escape') {
                                    e.preventDefault();
                                    setEditing(null);
                                    focusCell(rowIdx, colIdx);
                                  } else if (e.key === 'Tab') {
                                    e.preventDefault();
                                    commit(rowIdx, colIdx, editing.value);
                                    setEditing(null);
                                    focusCell(rowIdx, colIdx + (e.shiftKey ? -1 : 1));
                                  }
                                }}
                                onBlur={() => {
                                  if (editing && !editDone.current)
                                    commit(rowIdx, colIdx, editing.value);
                                  editDone.current = true;
                                  setEditing(null);
                                }}
                              />
                            ) : (
                              <>
                                <span className="min-w-0 truncate">
                                  {display(r, c.key, p.planReachValue, p.groups)}
                                </span>
                                {ui?.state === 'saving' && (
                                  <Loader2
                                    size={12}
                                    className="spin shrink-0 text-muted"
                                    aria-label="saving"
                                  />
                                )}
                                {ui?.state === 'saved' && (
                                  <Check
                                    size={12}
                                    className="fade-tick shrink-0 text-ok"
                                    aria-label="saved"
                                  />
                                )}
                              </>
                            );
                            const cell = (
                              <div
                                id={cellId(rowIdx, colIdx)}
                                role="gridcell"
                                tabIndex={
                                  isFocus || (!focus && rowIdx === 0 && colIdx === 4) ? 0 : -1
                                }
                                aria-readonly={!editable}
                                data-col={c.key}
                                className={cls}
                                title={
                                  c.key === 'notes' || c.key === 'eta_raw'
                                    ? rawValue(r, c.key)
                                    : undefined
                                }
                                onFocus={() => setFocus({ row: rowIdx, col: colIdx })}
                                onDoubleClick={() => startEdit(rowIdx, colIdx)}
                                onClick={() => {
                                  if (editable && (c.key === 'status' || c.key === 'load'))
                                    startEdit(rowIdx, colIdx);
                                }}
                                onKeyDown={(e) => onCellKey(e, rowIdx, colIdx)}
                              >
                                {content}
                              </div>
                            );
                            return (
                              <td key={c.key} className="relative">
                                {c.key === 'status' ? (
                                  <Popover.Root
                                    open={menuFor === rowIdx}
                                    onOpenChange={(o) => !o && setMenuFor(null)}
                                  >
                                    <Popover.Anchor asChild>{cell}</Popover.Anchor>
                                    <Popover.Portal>
                                      <Popover.Content
                                        className="z-50"
                                        sideOffset={2}
                                        align="start"
                                        onOpenAutoFocus={(e) => e.preventDefault()}
                                      >
                                        <StatusMenu
                                          current={r.status}
                                          allowUpcoming={p.allowUpcoming}
                                          onClose={() => {
                                            setMenuFor(null);
                                            focusCell(rowIdx, colIdx);
                                          }}
                                          onPick={(code) => {
                                            setMenuFor(null);
                                            if (code !== r.status)
                                              p.onEdit?.(r.truck_id, 'status', code);
                                            focusCell(rowIdx, colIdx);
                                          }}
                                        />
                                      </Popover.Content>
                                    </Popover.Portal>
                                  </Popover.Root>
                                ) : c.key === 'load' && p.showDatatruck && r.load ? (
                                  <div className="flex items-center pr-1">
                                    {cell}
                                    <DatatruckLink truckId={r.truck_id} loadId={r.load} compact />
                                  </div>
                                ) : (
                                  cell
                                )}
                                {ui?.state === 'failed' && (
                                  <div
                                    role="alert"
                                    className="absolute left-0 top-full z-20 mt-0.5 max-w-[320px] rounded-md bg-danger px-2 py-1 text-[11px] text-white shadow"
                                  >
                                    {ui.message}
                                  </div>
                                )}
                              </td>
                            );
                          })}
                        </tr>
                      );
                    })),
              ];
            })}
          </tbody>
        </table>
        {flat.length === 0 && <div className="p-8 text-center text-muted">No trucks match.</div>}
      </div>
    </Tooltip.Provider>
  );
}
