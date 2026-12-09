/**
 * App chrome from the owner's Glass design: blurred color fields, a glass sidebar (brand,
 * search, Main nav, Dispatch team with colored avatars, Upcoming, user card) and one large
 * glass main panel with a 30 px page header. Below 1024 px the sidebar opens as a drawer from
 * the menu button in the page header.
 */
import { useQuery } from '@tanstack/react-query';
import {
  Bell,
  CalendarClock,
  Check,
  ChevronDown,
  Clock,
  DollarSign,
  Gauge,
  History,
  Home,
  LogOut,
  Menu,
  Monitor,
  Moon,
  Package,
  PiggyBank,
  Search,
  Settings2,
  Sun,
  Users,
  UsersRound,
  X,
} from 'lucide-react';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import { NavLink, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { bucketOf, can, GROUP_PALETTE, isUpcomingRow, UPCOMING, type AlertItem } from '@jm/shared';
import { api } from '../lib/api';
import { useAuth, useDiagnostics, useMe } from '../lib/auth';
import { useLive } from '../lib/live';
import { DESKTOP, useMedia } from '../lib/media';
import { useTheme } from '../lib/theme';
import { OfflineBar, SheetModeBanner, SyncBanner } from './Indicators';
import { JmMark } from './JmMark';

export function useAlerts() {
  return useQuery({
    queryKey: ['alerts'],
    queryFn: () => api<{ items: AlertItem[] }>('GET', '/alerts'),
    refetchInterval: 60_000,
  });
}

export const titleCase = (s: string) =>
  (s || '')
    .toLowerCase()
    .replace(/(^|[ /&(-])([a-z])/g, (_m, a: string, b: string) => a + b.toUpperCase());

/** "John Smith" -> "JS", "Bob/George" -> "BG", "Owner (local check)" -> "O". */
export const initialsOf = (s: string) =>
  (s || '')
    .replace(/\([^)]*\)/g, ' ')
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0])
    .join('')
    .toUpperCase();

/** Opens the phone menu; the page header shows the button below 1024 px. */
const NavCtx = createContext<{ open: () => void; desktop: boolean }>({
  open: () => undefined,
  desktop: true,
});

const navCls = (active: boolean) =>
  `focus-ring flex h-9 flex-none items-center gap-2.5 rounded-[12px] px-2.5 text-left font-medium text-text max-lg:h-11 ${
    active ? 'bg-row-sel shadow-[0_2px_8px_rgba(10,60,50,0.10)]' : 'hover:bg-row-hover'
  }`;

const sectionCls =
  'flex-none px-2 py-1 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-faint';

function NavItem({
  to,
  icon,
  children,
  count,
  onNavigate,
}: {
  to: string;
  icon: ReactNode;
  children: ReactNode;
  count?: number;
  onNavigate?: () => void;
}) {
  return (
    <NavLink to={to} end className={({ isActive }) => navCls(isActive)} onClick={onNavigate}>
      {icon}
      <span className="flex-1">{children}</span>
      {count !== undefined && <span className="mono text-[11px] text-muted">{count}</span>}
    </NavLink>
  );
}

function Sidebar({ onNavigate, className = '' }: { onNavigate?: () => void; className?: string }) {
  const me = useMe();
  const { board } = useLive();
  const { resolved } = useTheme();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const loc = useLocation();
  const search = useRef<HTMLInputElement>(null);
  const [teamOpen, setTeamOpen] = useState(true);
  const go = (to: string) => {
    navigate(to);
    onNavigate?.();
  };

  // "/" focuses search from anywhere (not while typing in a field).
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (
        e.key === '/' &&
        !(t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable))
      ) {
        e.preventDefault();
        search.current?.focus();
      }
    };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, []);

  const groups = board?.groups ?? [];
  const known = new Set(groups.map((g) => g.dispatcher_id));
  const counts = new Map<string, number>();
  const alerts = new Map<string, number>();
  let upcoming = 0;
  for (const t of board?.trucks ?? []) {
    if (isUpcomingRow(t, known)) upcoming++;
    else if (t.dispatcher_id) {
      counts.set(t.dispatcher_id, (counts.get(t.dispatcher_id) ?? 0) + 1);
      if (bucketOf(t.status) === 'att')
        alerts.set(t.dispatcher_id, (alerts.get(t.dispatcher_id) ?? 0) + 1);
    }
  }
  const diagnostics = can(me.user.role, 'admin.details');
  const managesUsers = can(me.user.role, 'users.manage');
  const isCeoView = can(me.user.role, 'ceo.dashboard');
  const seesGross = can(me.user.role, 'gross.view');
  const showDispatchShortcuts = me.user.role !== 'ceo';
  const onBoard = loc.pathname === '/board';
  const group = params.get('group');
  const palette = GROUP_PALETTE[resolved];

  return (
    <aside
      className={`glass relative z-[1] flex flex-none flex-col gap-3.5 rounded-[22px] px-3 py-3.5 ${className}`}
    >
      <div className="flex items-center gap-2.5 px-1 pt-0.5">
        <JmMark height={22} />
        <div className="flex min-w-0 flex-1 flex-col leading-[1.2]">
          <span className="text-[13.5px] font-semibold">JM Board</span>
          <span className="text-[11px] text-muted">Express Trucking</span>
        </div>
        {onNavigate && (
          <button
            onClick={onNavigate}
            aria-label="Close menu"
            className="focus-ring grid size-10 flex-none place-items-center rounded-full bg-[var(--seg)] hover:bg-row-hover"
          >
            <X size={16} />
          </button>
        )}
      </div>
      <label className="relative block">
        <Search
          size={14}
          className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted"
        />
        <input
          ref={search}
          value={params.get('q') ?? ''}
          onChange={(e) => {
            const p = new URLSearchParams(params);
            if (e.target.value) p.set('q', e.target.value);
            else p.delete('q');
            setParams(p, { replace: true });
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') (e.target as HTMLInputElement).blur();
            if (e.key === 'Enter') {
              navigate({ pathname: '/board', search: params.toString() });
              onNavigate?.();
            }
          }}
          type="search"
          enterKeyHint="search"
          placeholder="Search trucks…"
          aria-label="Search"
          className="h-[34px] w-full rounded-[12px] border border-[var(--chip-border)] bg-[var(--chip)] pl-8 pr-8 text-text outline-none focus-visible:outline-2 focus-visible:outline-[var(--accent-ring)] max-lg:h-11 [&::-webkit-search-cancel-button]:hidden"
        />
        <kbd className="absolute right-[7px] top-1/2 flex h-[18px] -translate-y-1/2 items-center rounded-[6px] bg-[var(--seg)] px-1.5 text-[10.5px] text-muted max-lg:hidden">
          /
        </kbd>
      </label>

      <nav className="-mr-2 flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto overflow-x-hidden pr-2">
        <span className={sectionCls}>Main</span>
        {isCeoView && (
          <NavItem to="/dashboard" icon={<Gauge size={16} />} onNavigate={onNavigate}>
            Dashboard
          </NavItem>
        )}
        <button
          onClick={() => go('/board')}
          className={navCls(onBoard && !group)}
          aria-current={onBoard && !group ? 'page' : undefined}
        >
          <Home size={16} />
          <span className="flex-1">Board</span>
          <span className="mono text-[11px] text-muted">{board?.counters.total}</span>
        </button>
        {showDispatchShortcuts && (
          <button
            onClick={() => setTeamOpen((o) => !o)}
            className={navCls(false)}
            aria-expanded={teamOpen}
          >
            <UsersRound size={16} />
            <span className="flex-1">Dispatch team</span>
            <ChevronDown
              size={14}
              className="text-muted transition-transform"
              style={{ transform: teamOpen ? 'none' : 'rotate(-90deg)' }}
            />
          </button>
        )}
        {showDispatchShortcuts && teamOpen && (
          <div className="ml-[18px] flex flex-none flex-col gap-px border-l border-line pl-2">
            {groups.map((g, i) => {
              const sel = onBoard && group === g.dispatcher_id;
              const a = alerts.get(g.dispatcher_id) ?? 0;
              return (
                <button
                  key={g.dispatcher_id}
                  onClick={() => go(`/board?group=${g.dispatcher_id}`)}
                  aria-current={sel ? 'page' : undefined}
                  className={`focus-ring flex h-[34px] flex-none items-center gap-[9px] rounded-[11px] pl-1.5 pr-2.5 text-left max-lg:h-11 ${
                    sel ? 'bg-row-sel shadow-[0_2px_8px_rgba(10,60,50,0.10)]' : 'hover:bg-row-hover'
                  } ${me.user.dispatcher_id === g.dispatcher_id ? 'font-semibold' : ''}`}
                >
                  <span
                    className="grid size-[22px] flex-none place-items-center rounded-full text-[9.5px] font-semibold text-white"
                    style={{ background: palette[i % palette.length] }}
                    aria-hidden
                  >
                    {initialsOf(g.label)}
                  </span>
                  <span className="truncate">{titleCase(g.label)}</span>
                  <span className="ml-auto flex items-center gap-1.5">
                    {a > 0 && (
                      <span
                        className="grid h-[18px] min-w-[18px] place-items-center rounded-[9px] bg-[var(--badge-bg)] px-[5px] text-[10.5px] font-semibold text-[var(--badge-fg)]"
                        title={`${a} need attention`}
                        aria-label={`${a} need attention`}
                      >
                        {a}
                      </span>
                    )}
                    <span className="mono text-[11px] text-muted">
                      {counts.get(g.dispatcher_id) ?? 0}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        )}
        {showDispatchShortcuts && can(me.user.role, 'board.upcoming') && (
          <button
            onClick={() => go(`/board?group=${UPCOMING}`)}
            className={navCls(onBoard && group === UPCOMING)}
            aria-current={onBoard && group === UPCOMING ? 'page' : undefined}
          >
            <Clock size={16} />
            <span className="flex-1">Upcoming</span>
            <span className="mono text-[11px] text-muted">{upcoming}</span>
          </button>
        )}

        <span className={`${sectionCls} mt-2`}>Work</span>
        {can(me.user.role, 'loads.view') && (
          <NavItem to="/loads" icon={<Package size={16} />} onNavigate={onNavigate}>
            Loads
          </NavItem>
        )}
        {seesGross && (
          <NavItem to="/gross" icon={<DollarSign size={16} />} onNavigate={onNavigate}>
            Gross
          </NavItem>
        )}
        {isCeoView && (
          <NavItem to="/gross/history" icon={<History size={16} />} onNavigate={onNavigate}>
            Gross history
          </NavItem>
        )}
        {/* Dispatchers: own Save board; admin and CEO: every dispatcher's in one table. */}
        {can(me.user.role, 'save.view') && (
          <NavItem to="/save" icon={<PiggyBank size={16} />} onNavigate={onNavigate}>
            Save board
          </NavItem>
        )}
        {/* Admin and CEO: every driver; dispatchers and updaters: their own drivers. */}
        {can(me.user.role, 'drivers.edit') && (
          <NavItem to="/fleet" icon={<Users size={16} />} onNavigate={onNavigate}>
            Drivers
          </NavItem>
        )}
        <NavItem to="/yesterday" icon={<CalendarClock size={16} />} onNavigate={onNavigate}>
          Yesterday
        </NavItem>
        {diagnostics && (
          <NavItem to="/alerts" icon={<Bell size={16} />} onNavigate={onNavigate}>
            Alerts
          </NavItem>
        )}
        {managesUsers && (
          <NavItem to="/admin" icon={<Settings2 size={16} />} onNavigate={onNavigate}>
            Admin
          </NavItem>
        )}
      </nav>
      <UserMenu />
    </aside>
  );
}

/** User card; opens a small panel above it with the theme choice and Sign out. */
function UserMenu() {
  const me = useMe();
  const { logout } = useAuth();
  const { pref, setPref } = useTheme();
  const { connected } = useLive();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        trigger.current?.focus();
      }
    };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('keydown', key);
    };
  }, [open]);
  const item =
    'focus-ring flex w-full items-center gap-2 rounded-[10px] px-2 py-1.5 text-left text-[13px] hover:bg-row-hover max-lg:py-2.5';
  const theme = (value: 'system' | 'light' | 'dark', icon: ReactNode, label: string) => (
    <button
      key={value}
      className={item}
      aria-pressed={pref === value}
      onClick={() => setPref(value)}
    >
      {icon}
      <span className="flex-1">{label}</span>
      {pref === value && <Check size={14} className="text-accent" aria-hidden />}
    </button>
  );
  return (
    <div ref={box} className="relative flex-none">
      {open && (
        <div
          id="user-menu"
          className="glass-float pop-in absolute bottom-full left-0 z-50 mb-1.5 w-full min-w-[210px] !rounded-[16px] !bg-[var(--sticky)] p-1.5"
        >
          <div
            className="px-2 py-1 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-faint"
            id="theme-label"
          >
            Theme
          </div>
          <div role="group" aria-labelledby="theme-label">
            {theme('system', <Monitor size={14} />, 'System')}
            {theme('light', <Sun size={14} />, 'Light')}
            {theme('dark', <Moon size={14} />, 'Dark')}
          </div>
          <div className="my-1 h-px bg-line" />
          <button className={item} onClick={() => void logout()}>
            <LogOut size={14} /> Sign out
          </button>
        </div>
      )}
      <button
        ref={trigger}
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-controls="user-menu"
        aria-label={`${me.user.display_name}, ${me.user.role}. Theme and sign out`}
        className="focus-ring flex w-full items-center gap-2.5 rounded-[14px] border border-[var(--chip-border)] bg-[var(--chip)] p-2 text-left hover:bg-row-hover"
      >
        <span className="grid size-[30px] flex-none place-items-center rounded-full bg-[var(--primary-bg)] text-[11px] font-semibold text-[var(--primary-fg)]">
          {initialsOf(me.user.display_name)}
        </span>
        <span className="flex min-w-0 flex-col leading-[1.25]">
          <span className="truncate text-[12.5px] font-semibold">{me.user.display_name}</span>
          <span className="text-[11px] capitalize text-muted">{me.user.role}</span>
        </span>
        <span
          className="ml-auto size-2 flex-none rounded-full"
          style={{
            background: connected ? 'var(--ok)' : 'var(--warn)',
            boxShadow: `0 0 0 3px ${connected ? 'var(--ok-soft)' : 'var(--warn-soft)'}`,
          }}
          title={connected ? 'Live' : 'Reconnecting'}
        />
      </button>
    </div>
  );
}

function CriticalBanner() {
  const alerts = useAlerts();
  const crit = (alerts.data?.items ?? []).filter((a) => a.level === 'critical');
  if (crit.length === 0) return null;
  return (
    <div
      className="mx-3 mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-[14px] bg-[#c23a2f] px-4 py-2 font-medium text-white sm:mx-6 sm:mt-5"
      role="alert"
      data-testid="critical-banner"
    >
      <span className="min-w-0">
        {crit[0]?.message} <span className="opacity-80">({crit[0]?.code})</span>
        {crit.length > 1 && <span className="opacity-80"> +{crit.length - 1} more</span>}
      </span>
      <NavLink to="/alerts" className="ml-auto underline underline-offset-2">
        Details
      </NavLink>
    </div>
  );
}

/** Page header: 30 px title (24 px on phones), optional subtitle and chips, then page actions. */
export function TopBar({
  title,
  subtitle,
  meta,
  children,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  /** Chips under the subtitle (dispatch team: Update / Afterhours). */
  meta?: ReactNode;
  children?: ReactNode;
}) {
  const nav = useContext(NavCtx);
  return (
    <header className="flex flex-none flex-wrap items-start gap-x-4 gap-y-3 px-4 pb-2 pt-4 sm:px-6 sm:pt-[22px]">
      <div className="flex min-w-0 flex-1 items-start gap-3">
        {!nav.desktop && (
          <button
            onClick={nav.open}
            aria-label="Open menu"
            className="focus-ring -ml-1 grid size-10 flex-none place-items-center rounded-full border border-[var(--chip-border)] bg-[var(--chip)] hover:bg-row-hover"
          >
            <Menu size={18} />
          </button>
        )}
        <div className="flex min-w-0 flex-col gap-1.5">
          <h1 className="m-0 text-[24px] font-semibold leading-[1.15] tracking-[-0.025em] [text-wrap:balance] sm:text-[30px] sm:leading-[1.1]">
            {title}
          </h1>
          {subtitle && (
            <span className="text-[13px] text-muted [text-wrap:pretty]">{subtitle}</span>
          )}
          {meta && <div className="mt-0.5 flex flex-wrap gap-1.5">{meta}</div>}
        </div>
      </div>
      {children && (
        <div className="flex flex-wrap items-center gap-2 max-sm:w-full sm:ml-auto">{children}</div>
      )}
    </header>
  );
}

/**
 * Phone menu: the sidebar slides in from the left over a scrim. While it is open the page behind
 * is inert (no focus, no clicks), Esc or the scrim closes it, and focus goes back to the button.
 */
function Drawer({
  open,
  onClose,
  page,
  children,
}: {
  open: boolean;
  onClose: () => void;
  page: RefObject<HTMLDivElement>;
  children: ReactNode;
}) {
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const behind = page.current;
    if (!open) return;
    const before = document.activeElement as HTMLElement | null;
    behind?.setAttribute('inert', '');
    // After the panel becomes visible: focus its first control (the close button).
    const t = setTimeout(() => panel.current?.querySelector<HTMLElement>('button')?.focus(), 30);
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', key);
    return () => {
      clearTimeout(t);
      behind?.removeAttribute('inert');
      document.removeEventListener('keydown', key);
      before?.focus?.();
    };
  }, [open, onClose, page]);
  return (
    <>
      <div
        className="drawer-scrim scrim fixed inset-0 z-40"
        data-open={open}
        onClick={onClose}
        aria-hidden
      />
      <div
        ref={panel}
        className="drawer-panel fixed inset-y-0 left-0 z-50 flex w-[min(320px,88vw)] p-2"
        data-open={open}
        role="dialog"
        aria-modal="true"
        aria-label="Menu"
      >
        {children}
      </div>
    </>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  const diagnostics = useDiagnostics();
  const desktop = useMedia(DESKTOP);
  const [navOpen, setNavOpen] = useState(false);
  const page = useRef<HTMLDivElement>(null);
  const loc = useLocation();
  const close = useCallback(() => setNavOpen(false), []);
  // The phone menu's contents are built on the first open, not on page load (faster start).
  const [menuBuilt, setMenuBuilt] = useState(false);
  useEffect(() => {
    if (navOpen) setMenuBuilt(true);
  }, [navOpen]);
  // A page change closes the menu (also when the URL changes from outside the menu).
  useEffect(() => setNavOpen(false), [loc.pathname]);
  useEffect(() => {
    if (desktop) setNavOpen(false);
  }, [desktop]);

  return (
    <NavCtx.Provider value={{ open: () => setNavOpen(true), desktop }}>
      <div className="relative h-full">
        <div className="bg-fields" aria-hidden>
          <i className="f1" />
          <i className="f2" />
          <i className="f3" />
          <i className="f4" />
          <i className="f5" />
        </div>
        <div ref={page} className="relative z-[1] flex h-full gap-3.5 p-2 sm:p-3 lg:p-3.5">
          {desktop && <Sidebar className="w-[236px]" />}
          <main className="glass-main flex min-w-0 flex-1 flex-col overflow-hidden max-sm:!rounded-[20px]">
            {diagnostics && <CriticalBanner />}
            <SheetModeBanner />
            {diagnostics && <SyncBanner />}
            <OfflineBar />
            {children}
          </main>
        </div>
        {!desktop && (
          <Drawer open={navOpen} onClose={close} page={page}>
            {(navOpen || menuBuilt) && <Sidebar className="h-full w-full" onNavigate={close} />}
          </Drawer>
        )}
      </div>
    </NavCtx.Provider>
  );
}
