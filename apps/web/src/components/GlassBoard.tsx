/**
 * The board in the owner's Glass design (JM-Board-Glass / -Dark): a hero card with the trucks
 * that need attention and the "on the road" ring with dispatcher bubbles, a "Waiting for load"
 * card, four stat cards, the Trucks list (tabs All / Attention / On the road / Waiting /
 * Off duty, in the board's status order) and a floating truck panel with the status picker (press a letter),
 * the working fields and notes. Saving goes through the same optimistic write path as the grid.
 */
import { ArrowUpRight, Check, Loader2, Plus, X } from 'lucide-react';
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  boardStatusRank,
  bucketOf,
  can,
  canEditTruckRow,
  COUNTER_FILTERS,
  COUNTER_LABELS,
  editableFields,
  formatMoney,
  formatPhone,
  GROUP_PALETTE,
  isAdmin,
  isUpcomingRow,
  STATUS_COLORS,
  STATUSES,
  UPCOMING,
  type Bucket,
  type Counters,
  type GroupHeader,
  type TruckRow,
  type WorkingField,
} from '@jm/shared';
import { cellKey, useLive } from '../lib/live';
import { useMe } from '../lib/auth';
import { PHONE, useMedia, useSizeClass } from '../lib/media';
import { useTheme } from '../lib/theme';
import { initialsOf, titleCase, TopBar } from './Shell';
import { StatusPill } from './StatusPill';
import { BoardLoadDialog, DatatruckLink, LoadDateWarning, LoadSummary } from './LoadDetails';

type Tab = 'all' | 'att' | 'roll' | 'ready' | 'off';
const TABS: [Tab, string][] = [
  ['all', 'All'],
  ['att', 'Attention'],
  ['roll', 'On the road'],
  ['ready', 'Waiting'],
  ['off', 'Off duty'],
];

function matches(r: TruckRow, q: string): boolean {
  const s = q.toLowerCase();
  return [
    r.driver,
    r.unit,
    r.load,
    r.trailer_id,
    r.origin,
    r.destination,
    r.notes,
    r.phone,
    r.status,
  ]
    .join(' ')
    .toLowerCase()
    .includes(s);
}

function greeting(): string {
  const h = Number(
    new Intl.DateTimeFormat('en-US', {
      hour: 'numeric',
      hour12: false,
      timeZone: 'America/Chicago',
    }).format(new Date()),
  );
  return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
}

const todayLong = () =>
  new Intl.DateTimeFormat('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    timeZone: 'America/Chicago',
  }).format(new Date());

const card = 'panel'; // rgba glass card, radius 22, blur 20

export function GlassBoard({ onSheetView }: { onSheetView: () => void }) {
  const me = useMe();
  const live = useLive();
  // Updaters and afterhours do not see Gross: no Gross booked card (the server blanks their totals too).
  const seesGross = can(me.user.role, 'gross.view');
  const allowUpcoming = can(me.user.role, 'board.upcoming');
  const { resolved } = useTheme();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const q = params.get('q') ?? '';
  const view = params.get('group'); // dispatcher id, 'UPCOMING' or null (all)
  const f = params.get('f') as keyof Counters | null;
  const tab = (params.get('tab') as Tab | null) ?? 'all';
  const [sel, setSel] = useState<string | null>(null);
  const listRef = useRef<HTMLElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const palette = GROUP_PALETTE[resolved];
  const phone = useMedia(PHONE);
  // The 7-column list needs about 860 px; narrower lists show each truck as a two-line card.
  // From 1000 px there is room for the Notes column.
  const size = useSizeClass(
    listRef,
    (w) => (w < 860 ? 'compact' : w < 1000 ? 'grid' : 'wide'),
    () => {
      // First guess from the window (sidebar from 1024 px), so the first frame is right.
      const vw = typeof window === 'undefined' ? 1440 : window.innerWidth;
      const w = vw >= 1024 ? vw - 236 - 42 - 52 : vw - (vw >= 640 ? 76 : 44);
      return w < 860 ? 'compact' : w < 1000 ? 'grid' : 'wide';
    },
  );
  const compact = size === 'compact';
  const wideList = size === 'wide';

  const set = (patch: Record<string, string | null>) => {
    const p = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) {
      if (v === null) p.delete(k);
      else p.set(k, v);
    }
    setParams(p, { replace: true });
  };

  const board = live.board;
  const all = useMemo(() => board?.trucks ?? [], [board]);
  const groups = board?.groups ?? [];
  const gIdx = new Map(groups.map((g, i) => [g.dispatcher_id, i]));
  const known = new Set(groups.map((g) => g.dispatcher_id));
  const isUp = (t: TruckRow) => isUpcomingRow(t, known);

  const base = all.filter(
    (t) =>
      (view === 'UPCOMING' ? isUp(t) : view ? !isUp(t) && t.dispatcher_id === view : !isUp(t)) &&
      (!q || matches(t, q)) &&
      (!f || !COUNTER_FILTERS[f] || COUNTER_FILTERS[f](t.status)),
  );
  const cnt: Record<Bucket, number> = { att: 0, roll: 0, ready: 0, off: 0, up: 0 };
  for (const t of base) cnt[bucketOf(t.status)]++;
  const shown = base
    .filter((t) => tab === 'all' || bucketOf(t.status) === tab)
    .slice()
    // Status order (Reserved, Ready, Covered, …, Upcoming); the same status keeps the
    // dispatcher's truck order (the sort is stable).
    .sort((a, b) => boardStatusRank(a.status) - boardStatusRank(b.status));
  const ids = shown.map((t) => t.truck_id);
  const selT = sel ? all.find((t) => t.truck_id === sel && (allowUpcoming || !isUp(t))) : undefined;

  const editingAllowed = live.mode !== 'SHEET' && live.online;
  const fields = editableFields(me.user);
  const canEdit = (t: TruckRow, field: WorkingField) =>
    editingAllowed && fields.includes(field) && canEditTruckRow(me.user, t);

  // Keyboard: arrows move, a letter sets the status, Esc closes the panel.
  const stateRef = useRef({ ids, sel, selT });
  stateRef.current = { ids, sel, selT };
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const typing =
        t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT');
      if (
        typing ||
        e.defaultPrevented ||
        document.querySelector('[data-load-editor]') ||
        e.metaKey ||
        e.ctrlKey ||
        e.altKey
      )
        return;
      const s = stateRef.current;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const i = s.sel ? s.ids.indexOf(s.sel) : -1;
        const ni = e.key === 'ArrowDown' ? Math.min(s.ids.length - 1, i + 1) : Math.max(0, i - 1);
        const id = s.ids[ni];
        if (id) setSel(id);
        return;
      }
      if (e.key === 'Escape') {
        setSel(null);
        return;
      }
      if (e.key.length !== 1 || !s.selT) return;
      const st = STATUSES.find((x) => x.hotkey === e.key.toLowerCase());
      if (st && canEdit(s.selT, 'status')) {
        if (st.code === UPCOMING && !allowUpcoming) return;
        e.preventDefault();
        void live.editCell(s.selT.truck_id, 'status', st.code);
      }
    };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  });

  const toList = (t: Tab) => {
    set({ tab: t === 'all' ? null : t });
    const l = listRef.current;
    const sc = scrollRef.current;
    if (l && sc) sc.scrollTo({ top: l.offsetTop - 12, behavior: 'smooth' });
  };

  const g: GroupHeader | undefined = view
    ? groups.find((x) => x.dispatcher_id === view)
    : undefined;
  const firstName = me.user.display_name.split(' ')[0] ?? me.user.display_name;
  const title = g
    ? titleCase(g.label)
    : view === 'UPCOMING'
      ? 'Upcoming'
      : `${greeting()}, ${firstName}`;
  const subtitle = g
    ? `Dispatch team · ${base.length} trucks`
    : view === 'UPCOMING'
      ? `${base.length} drivers starting soon`
      : `${todayLong()} · ${cnt.att ? `${cnt.att} ${cnt.att === 1 ? 'truck needs' : 'trucks need'} your attention` : 'nothing needs your attention'}`;

  // Hero
  const total = base.length || 1;
  const pct = Math.round((cnt.roll / total) * 100);
  const C = 2 * Math.PI * 62;
  const byStatus: Record<string, number> = {};
  for (const t of base)
    if (bucketOf(t.status) === 'att') byStatus[t.status] = (byStatus[t.status] ?? 0) + 1;
  const breakdown = Object.entries(byStatus)
    .map(([k, n]) => `${n} ${(STATUS_COLORS[k]?.label ?? k).toLowerCase()}`)
    .join(', ');
  const bubbleGroups =
    view && view !== 'UPCOMING' ? groups.filter((x) => x.dispatcher_id === view) : groups;

  // Waiting for load: READY / HOLD FOR LOAD, longest since the last change first.
  const waiting = base
    .filter((t) => bucketOf(t.status) === 'ready')
    .sort((a, b) => a.updated_at_utc.localeCompare(b.updated_at_utc));

  const gross = base.reduce((a, t) => a + (t.total ?? 0), 0);
  const loads = base.filter((t) => t.load).length;
  const showDisp = !view || view === 'UPCOMING';

  if (!board) return null;

  const statCard = (k: Tab, label: string, n: number, sub: string, dot: string) => {
    const on = tab === k;
    return (
      <button
        key={k}
        onClick={() => toList(on ? 'all' : k)}
        aria-pressed={on}
        className={`focus-ring flex min-w-0 flex-col gap-3 rounded-[20px] border p-3.5 text-left transition-transform duration-200 hover:-translate-y-1 active:translate-y-0 sm:gap-3.5 sm:p-4 ${
          on ? 'border-line-strong bg-row-sel' : 'border-[var(--card-border)] bg-card'
        } shadow-[var(--shadow)]`}
        data-stat={k}
      >
        <span className="flex w-full items-center justify-between">
          <span className="grid size-8 place-items-center rounded-full bg-[var(--row-sel)]">
            <span className="size-[9px] rounded-full" style={{ background: dot }} />
          </span>
          {on && (
            <span className="flex h-[22px] items-center rounded-[11px] bg-[var(--seg)] px-[9px] text-[11px] font-semibold">
              Filtered
            </span>
          )}
        </span>
        <span className="text-[26px] font-semibold leading-none tracking-[-0.03em] tabular-nums sm:text-[30px]">
          {n}
        </span>
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="text-[13px] font-semibold">{label}</span>
          <span className="text-[11.5px] text-muted">{sub}</span>
        </span>
      </button>
    );
  };

  return (
    <>
      <TopBar
        title={title}
        subtitle={subtitle}
        meta={
          g ? (
            <>
              <span className="chip !h-[26px] !px-[11px] !text-[12px]">
                <span className="text-muted">Update</span>
                <span className="font-semibold">{g.main_upd ? titleCase(g.main_upd) : '—'}</span>
              </span>
              <span className="chip !h-[26px] !px-[11px] !text-[12px]">
                <span className="text-muted">Afterhours</span>
                <span className="font-semibold">
                  {g.afterhours ? g.afterhours.split('/').join(', ') : '—'}
                </span>
              </span>
            </>
          ) : undefined
        }
      >
        {isAdmin(me.user.role) && (
          <button className="btn btn-primary" onClick={() => navigate('/fleet')}>
            <Plus size={14} strokeWidth={2.4} /> Add truck
          </button>
        )}
      </TopBar>

      <div
        ref={scrollRef}
        className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden"
        data-testid="glass-board"
      >
        <div className="flex flex-col gap-3 px-3 pb-4 pt-2 sm:gap-4 sm:px-6 sm:pb-6">
          {f && (
            <div className="flex items-center gap-2 text-[12px]">
              <span className="chip !h-8 !pr-1.5">
                Filter: {COUNTER_LABELS[f]}
                <button
                  aria-label="Clear filter"
                  onClick={() => set({ f: null })}
                  className="focus-ring grid size-6 place-items-center rounded-full hover:bg-row-hover"
                >
                  <X size={12} />
                </button>
              </span>
            </div>
          )}
          {view !== 'UPCOMING' && (
            <>
              <div className="grid grid-cols-1 gap-3 sm:gap-3.5 xl:grid-cols-[minmax(0,1.9fr)_minmax(250px,1fr)]">
                <section
                  className="relative flex flex-wrap justify-center gap-5 overflow-hidden rounded-[22px] px-5 py-5 text-white sm:justify-start sm:px-6 sm:py-[22px]"
                  style={{
                    background: 'var(--hero)',
                    boxShadow: 'var(--hero-shadow)',
                    border: '1px solid var(--hero-border)',
                  }}
                  data-testid="hero"
                >
                  <div
                    className="absolute -right-[60px] -top-20 size-[280px] rounded-full"
                    style={{ background: 'var(--hero-circle)' }}
                  />
                  <div className="relative flex min-w-0 flex-[1_1_280px] flex-col gap-3.5">
                    <span className="flex h-[26px] items-center gap-[7px] self-start rounded-[13px] border border-white/30 bg-white/20 px-[11px] text-[12px] font-medium">
                      <span className="size-1.5 rounded-full bg-white" />
                      {g ? titleCase(g.label) : 'All teams'}, {base.length} trucks
                    </span>
                    <h2 className="m-0 text-[26px] font-semibold leading-[1.1] sm:text-[30px] tracking-[-0.025em]">
                      {cnt.att
                        ? `${cnt.att} ${cnt.att === 1 ? 'truck needs' : 'trucks need'}`
                        : 'Every truck is'}{' '}
                      <span className="font-serif font-normal italic">
                        {cnt.att ? 'attention' : 'rolling'}
                      </span>
                    </h2>
                    <span className="max-w-[440px] text-[13px] leading-[1.45] text-white/90">
                      {cnt.att
                        ? `${breakdown.charAt(0).toUpperCase()}${breakdown.slice(1)}. Open a truck to call the driver or change its status.`
                        : 'Nothing is blocked right now.'}
                    </span>
                    <div className="flex gap-4 pt-1 sm:gap-[22px]">
                      {(
                        [
                          [cnt.roll, 'On the road'],
                          [cnt.ready, 'Waiting'],
                          [cnt.off, 'Off duty'],
                        ] as const
                      ).map(([n, l]) => (
                        <span
                          key={l}
                          className="flex flex-col gap-0.5 border-r border-white/25 pr-4 sm:pr-[22px]"
                        >
                          <span className="text-[22px] font-semibold tracking-[-0.02em] tabular-nums">
                            {n}
                          </span>
                          <span className="text-[11.5px] text-white/80">{l}</span>
                        </span>
                      ))}
                    </div>
                    <div className="flex gap-2 pt-1">
                      <button
                        onClick={() => toList('att')}
                        className="flex h-[34px] items-center gap-1.5 rounded-[17px] px-4 text-[12.5px] font-semibold"
                        style={{ background: 'var(--hero-btn-bg)', color: 'var(--hero-btn-fg)' }}
                      >
                        Show issues <ArrowUpRight size={13} strokeWidth={2.2} />
                      </button>
                      <button
                        onClick={() => toList('all')}
                        className="flex h-[34px] items-center rounded-[17px] border border-white/55 px-4 text-[12.5px] font-medium hover:bg-white/15"
                      >
                        All trucks
                      </button>
                    </div>
                  </div>
                  <div className="relative size-[200px] flex-none self-center">
                    <svg
                      width="200"
                      height="200"
                      viewBox="0 0 200 200"
                      className="absolute inset-0"
                      aria-hidden
                    >
                      <circle
                        cx="100"
                        cy="100"
                        r="62"
                        fill="none"
                        stroke="rgba(255,255,255,0.22)"
                        strokeWidth="10"
                      />
                      <circle
                        cx="100"
                        cy="100"
                        r="62"
                        fill="none"
                        stroke="var(--hero-ring)"
                        strokeWidth="10"
                        strokeLinecap="round"
                        strokeDasharray={`${((C * pct) / 100).toFixed(1)} ${C.toFixed(1)}`}
                        transform="rotate(-90 100 100)"
                      />
                    </svg>
                    <div className="absolute inset-0 flex flex-col items-center justify-center">
                      <span className="text-[30px] font-semibold tracking-[-0.03em]">{pct}%</span>
                      <span className="text-[11.5px] text-white/85">on the road</span>
                    </div>
                    {bubbleGroups.map((bg, i) => {
                      const ang =
                        ((-90 + (360 / Math.max(bubbleGroups.length, 1)) * i) * Math.PI) / 180;
                      const mine = all.filter(
                        (t) => !isUp(t) && t.dispatcher_id === bg.dispatcher_id,
                      );
                      const a = mine.filter((t) => bucketOf(t.status) === 'att').length;
                      return (
                        <button
                          key={bg.dispatcher_id}
                          onClick={() => set({ group: bg.dispatcher_id, tab: null })}
                          title={`${titleCase(bg.label)}, ${mine.length} trucks`}
                          className="absolute grid size-[30px] place-items-center rounded-full border-2 text-[10px] font-semibold text-white shadow-[0_4px_10px_rgba(5,50,42,0.25)] hover:scale-110"
                          style={{
                            left: Math.round(100 + 88 * Math.cos(ang) - 15),
                            top: Math.round(100 + 88 * Math.sin(ang) - 15),
                            background: palette[(gIdx.get(bg.dispatcher_id) ?? 0) % palette.length],
                            borderColor: 'var(--bubble-border)',
                          }}
                        >
                          {initialsOf(bg.label)}
                          {a > 0 && (
                            <span
                              className="absolute -right-[3px] -top-[3px] size-2.5 rounded-full border-2 bg-[#ffd166]"
                              style={{ borderColor: 'var(--bubble-alert-border)' }}
                            />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </section>

                <section
                  className={`${card} flex min-w-0 flex-col gap-3 p-[18px]`}
                  data-testid="waiting"
                >
                  <div className="flex items-center gap-2.5">
                    <span className="text-[36px] font-semibold leading-none tracking-[-0.04em] text-accent tabular-nums">
                      {waiting.length}
                    </span>
                    <span className="flex min-w-0 flex-col leading-[1.25]">
                      <span className="text-[14px] font-semibold">Waiting for load</span>
                      <span className="text-[11.5px] text-muted">
                        Ready or holding, longest wait first
                      </span>
                    </span>
                  </div>
                  {waiting.length === 0 && (
                    <span className="rounded-[12px] bg-[var(--chip)] px-2.5 py-3.5 text-[12px] text-muted">
                      Every truck has a load.
                    </span>
                  )}
                  <div className="flex flex-col gap-1.5">
                    {waiting.slice(0, 4).map((t) => (
                      <button
                        key={t.truck_id}
                        onClick={() => setSel(t.truck_id)}
                        className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2.5 gap-y-1 rounded-[12px] border border-[var(--card-border)] bg-[var(--chip)] px-[11px] py-[9px] text-left hover:bg-row-hover"
                      >
                        <span className="flex min-w-0 items-center gap-[7px]">
                          <span
                            className="size-1.5 flex-none rounded-full"
                            style={{
                              // Design: READY = ink dot, HOLD FOR LOAD = white dot, both ringed.
                              background:
                                t.status === 'READY' ? 'var(--text)' : 'rgba(255,255,255,0.9)',
                              boxShadow: '0 0 0 1px var(--wait-dot-ring)',
                            }}
                          />
                          <span className="truncate text-[12.5px] font-semibold">
                            Unit {t.unit}, {titleCase(t.driver)}
                          </span>
                        </span>
                        <span className="mono text-[11.5px] font-medium text-accent">
                          {STATUS_COLORS[t.status]?.label}
                        </span>
                        <span className="col-span-2 truncate pl-[13px] text-[11px] text-muted">
                          {[t.origin, t.eq, t.notes].filter(Boolean).join('  ·  ') ||
                            STATUS_COLORS[t.status]?.label}
                        </span>
                      </button>
                    ))}
                  </div>
                  {waiting.length > 4 && (
                    <button
                      onClick={() => toList('ready')}
                      className="flex h-[30px] items-center self-start rounded-[15px] border border-[rgba(2,131,111,0.35)] bg-[var(--chip)] px-3 text-[12px] font-medium text-accent hover:bg-row-hover"
                    >
                      Show all {waiting.length}
                    </button>
                  )}
                </section>
              </div>

              <div
                className={`grid grid-cols-2 gap-3.5 ${seesGross ? 'lg:grid-cols-4' : 'lg:grid-cols-3'}`}
              >
                {statCard(
                  'roll',
                  'On the road',
                  cnt.roll,
                  'Dispatched through delivery',
                  '#2f7de1',
                )}
                {statCard(
                  'ready',
                  'Waiting for load',
                  cnt.ready,
                  'Ready or holding',
                  resolved === 'dark' ? '#e3ece9' : '#13302a',
                )}
                {statCard('off', 'Off duty', cnt.off, 'Rest, shop or home', '#7c8c87')}
                {seesGross && (
                  <div
                    className="flex flex-col gap-3.5 rounded-[20px] border border-white/35 p-4 text-white"
                    style={{
                      background: 'linear-gradient(140deg, #13a088, #02836f)',
                      boxShadow: '0 12px 28px rgba(2,131,111,0.30)',
                    }}
                    data-stat="gross"
                  >
                    <span className="grid size-8 place-items-center rounded-full bg-white/20">
                      <span className="size-[9px] rounded-full bg-white" />
                    </span>
                    <span className="text-[30px] font-semibold leading-none tracking-[-0.03em] tabular-nums">
                      {formatMoney(gross).replace(/\.\d\d$/, '')}
                    </span>
                    <span className="flex flex-col gap-0.5">
                      <span className="text-[13px] font-semibold">Gross booked</span>
                      <span className="text-[11.5px] opacity-75">Across {loads} loads</span>
                    </span>
                  </div>
                )}
              </div>
            </>
          )}

          <section ref={listRef} className={`${card} flex flex-col`} data-testid="truck-list">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2.5 px-3.5 pb-3 pt-4 sm:px-[18px]">
              <span className="flex flex-col gap-0.5">
                <span className="text-[15px] font-semibold">Trucks</span>
                <span className="text-[11.5px] text-muted">
                  {shown.length} of {base.length} shown, by status
                </span>
              </span>
              <div
                className="seg no-scrollbar ml-auto max-w-full overflow-x-auto max-sm:ml-0 max-sm:w-full"
                role="tablist"
                aria-label="Filter trucks"
              >
                {TABS.map(([k, l]) => (
                  <button
                    key={k}
                    role="tab"
                    aria-selected={tab === k}
                    onClick={() => set({ tab: k === 'all' ? null : k })}
                    className="max-sm:!h-9 max-sm:flex-1 max-sm:!px-1.5"
                  >
                    {l}
                  </button>
                ))}
              </div>
              {!phone && (
                <button
                  className="btn btn-sm"
                  onClick={onSheetView}
                  title="Spreadsheet view for fast editing"
                >
                  Sheet view
                </button>
              )}
            </div>
            {!compact && (
              <div
                className="grid items-center gap-3.5 px-[18px] pb-2 text-[11px] font-medium text-faint"
                style={{ gridTemplateColumns: cols(showDisp, wideList) }}
                aria-hidden
              >
                <span>Unit</span>
                <span>Driver</span>
                {showDisp && <span>Dispatch</span>}
                <span>Status</span>
                <span>Route</span>
                <span>ETA</span>
                {wideList && <span>Notes</span>}
              </div>
            )}
            <div className="flex flex-col gap-1 px-2 pb-2.5">
              {shown.map((t) => {
                const isSel = sel === t.truck_id;
                const att = bucketOf(t.status) === 'att';
                const flash = live.flashes.get(cellKey(t.truck_id, 'status'));
                const disp = isUp(t)
                  ? 'Not assigned'
                  : titleCase(groups.find((x) => x.dispatcher_id === t.dispatcher_id)?.label ?? '');
                const route = `${t.origin}${t.destination ? `  →  ${t.destination}` : ''}`;
                const rowCls = `focus-ring cursor-pointer rounded-[14px] transition-colors hover:bg-row-hover ${
                  isSel
                    ? 'bg-row-sel shadow-[inset_0_0_0_1.5px_var(--accent)]'
                    : att
                      ? 'bg-row-att'
                      : 'bg-row'
                } ${flash ? (flash.kind === 'conflict' ? 'flash-conflict' : 'flash-remote') : ''}`;
                const rowProps = {
                  role: 'button',
                  tabIndex: 0,
                  'data-truck': t.truck_id,
                  'aria-label': `${titleCase(t.driver)}, unit ${t.unit}, ${STATUS_COLORS[t.status]?.label ?? t.status}`,
                  onClick: () => setSel(t.truck_id),
                  onKeyDown: (e: { key: string }) => e.key === 'Enter' && setSel(t.truck_id),
                };
                if (compact)
                  return (
                    <div
                      key={t.truck_id}
                      {...rowProps}
                      className={`${rowCls} flex min-h-[60px] flex-col justify-center gap-1 px-3 py-2.5 [contain-intrinsic-size:auto_78px] [content-visibility:auto]`}
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <span className="min-w-0 flex-1 truncate font-semibold" title={t.driver}>
                          {titleCase(t.driver)}
                        </span>
                        <StatusPill code={t.status} label />
                      </span>
                      <span className="flex min-w-0 items-center gap-1.5 text-[12px] text-muted">
                        <span className="whitespace-nowrap">
                          Unit <span className="mono font-medium text-text">{t.unit}</span>
                        </span>
                        {showDisp && <span className="truncate">· {disp}</span>}
                        {t.eta_raw && (
                          <span className="mono ml-auto flex-none text-[11.5px] text-text-2">
                            {t.eta_raw}
                          </span>
                        )}
                      </span>
                      {route && <span className="truncate text-[12.5px]">{route}</span>}
                      <LoadDateWarning data={t} />
                    </div>
                  );
                return (
                  <div
                    key={t.truck_id}
                    {...rowProps}
                    className={`${rowCls} grid min-h-[52px] items-center gap-3.5 px-2.5 py-1.5 [contain-intrinsic-size:auto_52px] [content-visibility:auto]`}
                    style={{ gridTemplateColumns: cols(showDisp, wideList) }}
                  >
                    <span className="whitespace-nowrap text-[12px] text-muted">
                      Unit: <span className="mono font-medium text-text">{t.unit}</span>
                    </span>
                    <span className="truncate font-semibold" title={t.driver}>
                      {titleCase(t.driver)}
                    </span>
                    {showDisp && <span className="truncate text-[12.5px] text-muted">{disp}</span>}
                    <span className="min-w-0">
                      <StatusPill code={t.status} label wide />
                    </span>
                    <span className="truncate text-[12.5px]" title={route}>
                      {route}
                    </span>
                    <span className="mono flex min-w-0 items-center gap-1.5 text-[11.5px] text-text-2">
                      <span className="truncate">{t.eta_raw || '—'}</span>
                      <LoadDateWarning data={t} brief />
                    </span>
                    {wideList && (
                      <span className="truncate text-[12px] text-muted" title={t.notes}>
                        {t.notes}
                      </span>
                    )}
                  </div>
                );
              })}
              {shown.length === 0 && (
                <div className="px-3 py-8 text-center text-muted">
                  No trucks match. Clear the search or the filter.
                </div>
              )}
            </div>
          </section>
        </div>
      </div>

      {selT && (
        <TruckPanel
          key={selT.truck_id}
          t={selT}
          sheet={phone}
          group={
            isUp(selT)
              ? 'not assigned'
              : titleCase(groups.find((x) => x.dispatcher_id === selT.dispatcher_id)?.label ?? '')
          }
          canEdit={(field) => canEdit(selT, field)}
          allowUpcoming={allowUpcoming}
          onClose={() => setSel(null)}
        />
      )}
    </>
  );
}

const cols = (showDisp: boolean, notes: boolean) =>
  [
    '96px',
    'minmax(130px, 1.2fr)',
    ...(showDisp ? ['minmax(80px, 0.6fr)'] : []),
    '136px',
    'minmax(150px, 1.5fr)',
    'minmax(90px, 0.7fr)',
    ...(notes ? ['minmax(130px, 1.2fr)'] : []),
  ].join(' ');

function FieldState({ truck, field }: { truck: string; field: string }) {
  const { cells } = useLive();
  const c = cells.get(cellKey(truck, field));
  if (!c) return null;
  if (c.state === 'saving')
    return <Loader2 size={11} className="spin text-muted" aria-label="saving" />;
  if (c.state === 'saved')
    return (
      <span className="fade-tick inline-flex text-ok" aria-label="saved">
        <Check size={12} strokeWidth={2.6} />
      </span>
    );
  if (c.state === 'failed')
    return (
      <span className="text-[11px] text-danger" role="alert">
        {c.message}
      </span>
    );
  return null;
}

/**
 * The truck panel's text fields (owner's request, 2026-12-10): typed in their own boxes and
 * written together by Save, which then closes the panel. Enter saves (Ctrl+Enter in Notes);
 * Esc puts the field back as it was. Status still changes at once (a click or a letter).
 */
const PANEL_TEXT = ['origin', 'destination', 'eta_raw', 'notes'] as const;
type PanelText = (typeof PANEL_TEXT)[number];

function TruckPanel({
  t,
  sheet,
  group,
  canEdit,
  allowUpcoming,
  onClose,
}: {
  t: TruckRow;
  /** Phones: a bottom sheet over a scrim instead of the floating side panel. */
  sheet: boolean;
  group: string;
  canEdit: (f: WorkingField) => boolean;
  allowUpcoming: boolean;
  onClose: () => void;
}) {
  const live = useLive();
  const [drafts, setDrafts] = useState<Partial<Record<PanelText, string>>>({});
  const [saving, setSaving] = useState(false);
  const [editingLoad, setEditingLoad] = useState(false);
  const statusOk = canEdit('status');
  const textOk = PANEL_TEXT.some((f) => canEdit(f));
  const changedIn = (d: Partial<Record<PanelText, string>>, row: TruckRow) =>
    PANEL_TEXT.filter((f) => d[f] !== undefined && d[f] !== row[f] && canEdit(f));
  const changed = changedIn(drafts, t);
  const setText = (f: PanelText, v: string) => setDrafts((d) => ({ ...d, [f]: v }));
  const revert = (f: PanelText) =>
    setDrafts((d) => {
      const n = { ...d };
      delete n[f];
      return n;
    });

  // Closing the panel without Save (X, Esc, another truck) still keeps what was typed, as the
  // fields did before there was a Save button.
  const latest = useRef({ drafts, t, changedIn, editCell: live.editCell, open: true, sent: false });
  latest.current = { ...latest.current, drafts, t, changedIn, editCell: live.editCell };
  useEffect(() => {
    const l = latest;
    l.current.open = true;
    return () => {
      const c = l.current;
      c.open = false;
      if (c.sent) return;
      for (const f of c.changedIn(c.drafts, c.t))
        void c.editCell(c.t.truck_id, f, c.drafts[f] ?? '');
    };
  }, []);

  /** Save: write what changed, then close; the board shows the new values at once. */
  const save = async () => {
    if (saving) return;
    const todo = changed;
    if (todo.length === 0) return onClose();
    setSaving(true);
    latest.current.sent = true;
    const ok = await Promise.all(todo.map((f) => live.editCell(t.truck_id, f, drafts[f] ?? '')));
    // Another truck was opened meanwhile: leave that one open.
    if (!latest.current.open) return;
    if (ok.every(Boolean)) return onClose();
    // Something was not saved: stay open with the text typed (the field says why).
    latest.current.sent = false;
    setSaving(false);
  };
  const keys =
    (f: PanelText) => (e: ReactKeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      if (e.key === 'Enter' && (f !== 'notes' || e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        void save();
      } else if (e.key === 'Escape') {
        revert(f);
        e.currentTarget.blur();
      }
    };
  const field = (f: PanelText, label: string, placeholder: string) => (
    <label className="flex min-w-0 flex-col gap-1">
      <span className="flex min-h-4 items-center gap-1.5 text-[11.5px] text-muted">
        {label} <FieldState truck={t.truck_id} field={f} />
      </span>
      <input
        aria-label={`${label} ${t.truck_id}`}
        className="input h-9 min-w-0 font-medium max-sm:h-11 max-sm:text-[16px]"
        value={drafts[f] ?? t[f]}
        placeholder={canEdit(f) ? placeholder : '—'}
        disabled={!canEdit(f) || saving}
        maxLength={200}
        autoComplete="off"
        onChange={(e) => setText(f, e.target.value)}
        onKeyDown={keys(f)}
      />
    </label>
  );
  const tile = 'flex min-w-0 flex-col gap-[3px] rounded-[14px] bg-[var(--chip)] px-3 py-2.5';
  const panel = (
    <aside
      className={
        sheet
          ? 'glass-float sheet-in fixed inset-x-0 bottom-0 z-50 flex max-h-[88dvh] flex-col gap-4 overflow-y-auto overscroll-contain !rounded-b-none px-4 pb-[max(16px,env(safe-area-inset-bottom))] pt-2'
          : 'glass-float absolute bottom-6 right-6 top-6 z-30 flex w-[360px] flex-col gap-4 overflow-auto p-[18px]'
      }
      aria-label={`Truck ${t.unit}`}
      role={sheet ? 'dialog' : undefined}
      aria-modal={sheet || undefined}
      data-testid="truck-panel"
    >
      {sheet && (
        <span className="mx-auto mb-[-6px] h-1 w-10 flex-none rounded-full bg-[var(--line-strong)]" />
      )}
      <div className="flex items-start gap-3">
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="text-[12px] text-muted">
            Unit: <span className="mono font-medium text-text">{t.unit}</span>
          </span>
          <span className="text-[20px] font-semibold leading-[1.15] tracking-[-0.02em]">
            {titleCase(t.driver)}
          </span>
          <span className="text-[12px] text-muted">Dispatch: {group}</span>
        </span>
        <button
          onClick={onClose}
          title="Close (Esc)"
          aria-label="Close"
          autoFocus={sheet}
          className="focus-ring grid size-9 flex-none place-items-center rounded-full bg-[var(--seg)] hover:bg-row-hover max-sm:size-10"
        >
          <X size={14} />
        </button>
      </div>
      <div className="flex flex-col gap-2">
        <span className={tile}>
          <span className="text-[11px] text-muted">Phone</span>
          {t.phone ? (
            <a
              href={`tel:${t.phone.replace(/[^0-9+]/g, '')}`}
              className="mono text-[12.5px] text-accent underline-offset-2 hover:underline"
            >
              {formatPhone(t.phone)}
            </a>
          ) : (
            <span className="mono text-[12.5px]">—</span>
          )}
        </span>
        <span className={tile}>
          <span className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-muted">Load details</span>
            {canEdit('load') && (
              <button
                type="button"
                className="btn btn-sm max-sm:min-h-11"
                onClick={() => setEditingLoad(true)}
              >
                Edit load details
              </button>
            )}
          </span>
          <LoadSummary data={t} />
          <DatatruckLink truckId={t.truck_id} loadId={t.load} />
        </span>
      </div>
      {editingLoad && <BoardLoadDialog truck={t} onClose={() => setEditingLoad(false)} />}
      {/* Where the truck is and where it goes: each in its own box, so it is clear where to
          type. The label follows the saved row, not the text being typed. */}
      <div className="flex flex-col gap-3 rounded-[16px] bg-[var(--chip)] p-3.5">
        {field('origin', t.destination ? 'Pickup' : 'Current location', 'City, ST')}
        <div className="grid grid-cols-[minmax(0,1fr)_116px] gap-2.5">
          {field('destination', 'Delivery', 'City, ST')}
          {field('eta_raw', 'ETA', '06 5 PM')}
        </div>
      </div>
      <div className="flex flex-col gap-2">
        <span className="flex justify-between text-[11.5px] text-muted">
          <span className="flex items-center gap-1.5">
            Status <FieldState truck={t.truck_id} field="status" />
          </span>
          <span>{!statusOk ? 'Read-only' : sheet ? 'Tap to change' : 'Press a letter'}</span>
        </span>
        <div className="grid grid-cols-2 gap-1.5" role="listbox" aria-label="Status">
          {STATUSES.filter((s) => allowUpcoming || s.code !== UPCOMING).map((s) => {
            const cur = t.status === s.code;
            return (
              <button
                key={s.code}
                role="option"
                aria-selected={cur}
                disabled={!statusOk}
                onClick={() => void live.editCell(t.truck_id, 'status', s.code)}
                className={`focus-ring flex min-w-0 items-center gap-1.5 rounded-[17px] border text-left enabled:hover:bg-row-hover disabled:cursor-not-allowed ${
                  sheet ? 'min-h-11 px-1.5' : 'p-[3px]'
                } ${cur ? 'border-accent bg-row-sel' : 'border-transparent'}`}
              >
                <span className="mono grid size-5 flex-none place-items-center rounded-full bg-[var(--seg)] text-[10px] text-text-2">
                  {s.hotkey.toUpperCase()}
                </span>
                <StatusPill code={s.code} label />
              </button>
            );
          })}
        </div>
      </div>
      <div className="flex flex-col gap-2">
        <span className="flex items-center gap-1.5 text-[11.5px] text-muted">
          Notes <FieldState truck={t.truck_id} field="notes" />
        </span>
        <textarea
          aria-label={`Notes ${t.truck_id}`}
          value={drafts.notes ?? t.notes}
          disabled={!canEdit('notes') || saving}
          onChange={(e) => setText('notes', e.target.value)}
          onKeyDown={keys('notes')}
          placeholder="Add a note for the team"
          className="min-h-[84px] resize-y rounded-[14px] border border-[var(--field-border)] bg-[var(--field)] px-3 py-2.5 leading-[1.45] text-text outline-none focus:border-accent focus:bg-[var(--field-focus)] focus:shadow-[0_0_0_3px_var(--accent-soft)] max-sm:text-[16px]"
        />
      </div>
      {textOk && (
        <div className="flex items-center justify-end gap-3">
          <span className="mr-auto text-[11.5px] text-muted" aria-live="polite">
            {saving
              ? 'Saving…'
              : changed.length > 0
                ? `${changed.length === 1 ? '1 change' : `${changed.length} changes`} not saved yet`
                : ''}
          </span>
          <button
            type="button"
            className="btn btn-primary min-w-[96px] max-sm:min-h-11 max-sm:flex-1"
            disabled={saving}
            onClick={() => void save()}
          >
            {saving ? <Loader2 size={14} className="spin" aria-hidden /> : <Check size={14} />}
            Save
          </button>
        </div>
      )}
    </aside>
  );
  if (!sheet) return panel;
  // The main pane has a backdrop filter (a containing block for fixed elements): render the
  // sheet at the document root so it covers the whole screen.
  return createPortal(
    <>
      <div className="scrim scrim-in fixed inset-0 z-40" onClick={onClose} aria-hidden />
      {panel}
    </>,
    document.body,
  );
}
