/**
 * App chrome from the owner's Glass design: blurred color fields, a glass sidebar (brand,
 * search, Main nav, Dispatch team with colored avatars, Upcoming, user card) and one large
 * glass main panel with a 30 px page header and a "Synced" chip.
 */
import * as Dropdown from '@radix-ui/react-dropdown-menu';
import { useQuery } from '@tanstack/react-query';
import {
  Bell,
  CalendarClock,
  ChevronDown,
  Clock,
  DollarSign,
  Gauge,
  History,
  Home,
  LogOut,
  Monitor,
  Moon,
  Search,
  Settings2,
  Sun,
  Users,
  UsersRound,
} from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { NavLink, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { bucketOf, can, GROUP_PALETTE, UPCOMING, type AlertItem } from '@jm/shared';
import { api } from '../lib/api';
import { useAuth, useMe } from '../lib/auth';
import { useLive } from '../lib/live';
import { useTheme } from '../lib/theme';
import { OfflineBar, SheetModeBanner, SyncIndicator } from './Indicators';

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
export const initialsOf = (s: string) =>
  (s || '')
    .split(/[ /&]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0])
    .join('')
    .toUpperCase();

const navCls = (active: boolean) =>
  `focus-ring flex h-9 flex-none items-center gap-2.5 rounded-[12px] px-2.5 text-left font-medium text-text ${
    active ? 'bg-row-sel shadow-[0_2px_8px_rgba(10,60,50,0.10)]' : 'hover:bg-row-hover'
  }`;

function NavItem({
  to,
  icon,
  children,
  count,
}: {
  to: string;
  icon: ReactNode;
  children: ReactNode;
  count?: number;
}) {
  return (
    <NavLink to={to} end className={({ isActive }) => navCls(isActive)}>
      {icon}
      <span className="flex-1">{children}</span>
      {count !== undefined && <span className="mono text-[11px] text-muted">{count}</span>}
    </NavLink>
  );
}

function Sidebar() {
  const me = useMe();
  const { board } = useLive();
  const { resolved } = useTheme();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const loc = useLocation();
  const search = useRef<HTMLInputElement>(null);
  const [teamOpen, setTeamOpen] = useState(true);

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
  const counts = new Map<string, number>();
  const alerts = new Map<string, number>();
  let upcoming = 0;
  for (const t of board?.trucks ?? []) {
    if (t.status === UPCOMING || !t.dispatcher_id) upcoming++;
    else {
      counts.set(t.dispatcher_id, (counts.get(t.dispatcher_id) ?? 0) + 1);
      if (bucketOf(t.status) === 'att')
        alerts.set(t.dispatcher_id, (alerts.get(t.dispatcher_id) ?? 0) + 1);
    }
  }
  const isAdmin = can(me.user.role, 'admin.details');
  const isCeoView = can(me.user.role, 'ceo.dashboard');
  const onBoard = loc.pathname === '/board';
  const group = params.get('group');
  const palette = GROUP_PALETTE[resolved];

  return (
    <aside className="glass relative z-[1] flex w-[236px] flex-none flex-col gap-3.5 rounded-[22px] px-3 py-3.5">
      <div className="flex items-center gap-2.5 px-1 pt-0.5">
        <span
          className="grid h-[22px] place-items-center rounded-[6px] bg-[var(--primary-bg)] px-1.5 text-[11px] font-bold tracking-tight text-[var(--primary-fg)]"
          aria-hidden
        >
          JM
        </span>
        <div className="flex flex-col leading-[1.2]">
          <span className="text-[13.5px] font-semibold">JM Board</span>
          <span className="text-[11px] text-muted">Joshua Meuzelaar LLC</span>
        </div>
      </div>
      <label className="relative block">
        <Search size={14} className="pointer-events-none absolute left-3 top-[10px] text-muted" />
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
            if (e.key === 'Enter') navigate({ pathname: '/board', search: params.toString() });
          }}
          placeholder="Search trucks…"
          aria-label="Search"
          className="h-[34px] w-full rounded-[12px] border border-[var(--chip-border)] bg-[var(--chip)] pl-8 pr-8 text-text outline-none focus-visible:outline-2 focus-visible:outline-[var(--accent-ring)]"
        />
        <kbd className="absolute right-[7px] top-2 flex h-[18px] items-center rounded-[6px] bg-[var(--seg)] px-1.5 text-[10.5px] text-muted">
          /
        </kbd>
      </label>

      <nav className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto overflow-x-hidden">
        <span className="flex-none px-2 py-1 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-faint">
          Main
        </span>
        {isCeoView && (
          <NavItem to="/dashboard" icon={<Gauge size={16} />}>
            Dashboard
          </NavItem>
        )}
        <button
          onClick={() => navigate('/board')}
          className={navCls(onBoard && !group)}
          aria-current={onBoard && !group ? 'page' : undefined}
        >
          <Home size={16} />
          <span className="flex-1">Board</span>
          <span className="mono text-[11px] text-muted">{board?.counters.total}</span>
        </button>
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
        {teamOpen && (
          <div className="ml-[18px] flex flex-none flex-col gap-px border-l border-line pl-2">
            {groups.map((g, i) => {
              const sel = onBoard && group === g.dispatcher_id;
              const a = alerts.get(g.dispatcher_id) ?? 0;
              return (
                <button
                  key={g.dispatcher_id}
                  onClick={() => navigate(`/board?group=${g.dispatcher_id}`)}
                  className={`focus-ring flex h-[34px] flex-none items-center gap-[9px] rounded-[11px] pl-1.5 pr-2.5 text-left ${
                    sel ? 'bg-row-sel shadow-[0_2px_8px_rgba(10,60,50,0.10)]' : 'hover:bg-row-hover'
                  } ${me.user.dispatcher_id === g.dispatcher_id ? 'font-semibold' : ''}`}
                >
                  <span
                    className="grid size-[22px] flex-none place-items-center rounded-full text-[9.5px] font-semibold text-white"
                    style={{ background: palette[i % palette.length] }}
                  >
                    {initialsOf(g.label)}
                  </span>
                  <span className="truncate">{titleCase(g.label)}</span>
                  <span className="ml-auto flex items-center gap-1.5">
                    {a > 0 && (
                      <span
                        className="grid h-[18px] min-w-[18px] place-items-center rounded-[9px] bg-accent px-[5px] text-[10.5px] font-semibold text-[var(--primary-fg)]"
                        title={`${a} need attention`}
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
        <button
          onClick={() => navigate('/board?group=UPCOMING')}
          className={navCls(onBoard && group === 'UPCOMING')}
        >
          <Clock size={16} />
          <span className="flex-1">Upcoming</span>
          <span className="mono text-[11px] text-muted">{upcoming}</span>
        </button>

        <span className="mt-2 flex-none px-2 py-1 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-faint">
          Work
        </span>
        <NavItem to="/gross" icon={<DollarSign size={16} />}>
          Gross
        </NavItem>
        {isCeoView && (
          <>
            <NavItem to="/gross/history" icon={<History size={16} />}>
              Gross history
            </NavItem>
            <NavItem to="/fleet" icon={<Users size={16} />}>
              Drivers
            </NavItem>
          </>
        )}
        <NavItem to="/yesterday" icon={<CalendarClock size={16} />}>
          Yesterday
        </NavItem>
        <NavItem to="/alerts" icon={<Bell size={16} />}>
          Alerts
        </NavItem>
        {isAdmin && (
          <NavItem to="/admin" icon={<Settings2 size={16} />}>
            Admin
          </NavItem>
        )}
      </nav>
      <UserMenu />
    </aside>
  );
}

function UserMenu() {
  const me = useMe();
  const { logout } = useAuth();
  const { pref, setPref } = useTheme();
  const { connected } = useLive();
  const item =
    'focus-ring flex cursor-default items-center gap-2 rounded-md px-2 py-1.5 text-[13px] outline-none data-[highlighted]:bg-row-hover';
  return (
    <Dropdown.Root>
      <Dropdown.Trigger className="focus-ring flex w-full items-center gap-2.5 rounded-[14px] border border-[var(--chip-border)] bg-[var(--chip)] p-2 text-left">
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
            background: connected ? '#2f9e5f' : '#b7791a',
            boxShadow: `0 0 0 3px ${connected ? 'rgba(47,158,95,0.2)' : 'rgba(183,121,26,0.2)'}`,
          }}
          title={connected ? 'Live' : 'Reconnecting'}
        />
      </Dropdown.Trigger>
      <Dropdown.Portal>
        <Dropdown.Content
          side="top"
          align="start"
          sideOffset={6}
          className="glass-float z-50 min-w-[210px] p-1.5"
        >
          <Dropdown.Label className="px-2 py-1 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-faint">
            Theme
          </Dropdown.Label>
          <Dropdown.RadioGroup
            value={pref}
            onValueChange={(v) => setPref(v as 'system' | 'light' | 'dark')}
          >
            <Dropdown.RadioItem value="system" className={item}>
              <Monitor size={14} /> System {pref === 'system' && '✓'}
            </Dropdown.RadioItem>
            <Dropdown.RadioItem value="light" className={item}>
              <Sun size={14} /> Light {pref === 'light' && '✓'}
            </Dropdown.RadioItem>
            <Dropdown.RadioItem value="dark" className={item}>
              <Moon size={14} /> Dark {pref === 'dark' && '✓'}
            </Dropdown.RadioItem>
          </Dropdown.RadioGroup>
          <Dropdown.Separator className="my-1 h-px bg-line" />
          <Dropdown.Item className={item} onSelect={() => void logout()}>
            <LogOut size={14} /> Sign out
          </Dropdown.Item>
        </Dropdown.Content>
      </Dropdown.Portal>
    </Dropdown.Root>
  );
}

function CriticalBanner() {
  const alerts = useAlerts();
  const crit = (alerts.data?.items ?? []).filter((a) => a.level === 'critical');
  if (crit.length === 0) return null;
  return (
    <div
      className="mx-6 mt-5 flex items-center gap-2 rounded-[14px] bg-[#e0463a] px-4 py-2 font-medium text-white"
      role="alert"
      data-testid="critical-banner"
    >
      {crit[0]?.message} <span className="opacity-80">({crit[0]?.code})</span>
      {crit.length > 1 && <span className="opacity-80">+{crit.length - 1} more</span>}
      <NavLink to="/alerts" className="ml-auto underline">
        Details
      </NavLink>
    </div>
  );
}

/** Page header: 30 px title, optional subtitle, then the Synced chip and page actions. */
export function TopBar({
  title,
  subtitle,
  children,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  children?: ReactNode;
}) {
  const alerts = useAlerts();
  const n = alerts.data?.items.length ?? 0;
  return (
    <header className="flex flex-none flex-wrap items-start gap-4 px-6 pb-2 pt-[22px]">
      <div className="flex min-w-0 flex-col gap-1.5">
        <h1 className="m-0 text-[30px] font-semibold leading-[1.1] tracking-[-0.025em]">{title}</h1>
        {subtitle && <span className="text-[13px] text-muted">{subtitle}</span>}
      </div>
      <div className="ml-auto flex flex-wrap items-center gap-2">
        {children}
        <SyncIndicator />
        <NavLink
          to="/alerts"
          className="chip focus-ring relative !px-2.5"
          aria-label={`Alerts (${n})`}
        >
          <Bell size={15} />
          {n > 0 && (
            <span className="absolute -right-1 -top-1 grid min-w-[18px] place-items-center rounded-full bg-[#e0463a] px-1 text-[10px] font-semibold text-white">
              {n}
            </span>
          )}
        </NavLink>
      </div>
    </header>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  return (
    <div className="relative h-full">
      <div className="bg-fields" aria-hidden>
        <i className="f1" />
        <i className="f2" />
        <i className="f3" />
        <i className="f4" />
        <i className="f5" />
      </div>
      <div className="relative z-[1] flex h-full gap-3.5 p-3.5">
        <Sidebar />
        <main className="glass-main flex min-w-0 flex-1 flex-col overflow-hidden">
          <CriticalBanner />
          <SheetModeBanner />
          <OfflineBar />
          {children}
        </main>
      </div>
    </div>
  );
}
