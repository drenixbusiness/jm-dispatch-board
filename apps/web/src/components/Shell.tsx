import * as Dropdown from '@radix-ui/react-dropdown-menu';
import { useQuery } from '@tanstack/react-query';
import {
  Bell,
  CalendarClock,
  DollarSign,
  Gauge,
  History,
  LayoutGrid,
  LogOut,
  Monitor,
  Moon,
  Search,
  Settings2,
  Sun,
  Truck,
  Users,
} from 'lucide-react';
import { useEffect, useRef, type ReactNode } from 'react';
import { NavLink, useNavigate, useSearchParams } from 'react-router-dom';
import { can, UPCOMING, type AlertItem } from '@jm/shared';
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
    <NavLink
      to={to}
      end
      className={({ isActive }) =>
        `focus-ring flex items-center gap-2.5 rounded-[9px] px-2.5 py-1.5 text-[13px] ${
          isActive
            ? 'bg-accent-soft text-accent font-medium'
            : 'text-text-2 hover:bg-accent-soft/60'
        }`
      }
    >
      {icon}
      <span className="flex-1">{children}</span>
      {count !== undefined && <span className="mono text-[11px] text-muted">{count}</span>}
    </NavLink>
  );
}

function Sidebar() {
  const me = useMe();
  const { board } = useLive();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const search = useRef<HTMLInputElement>(null);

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
  let upcoming = 0;
  for (const t of board?.trucks ?? []) {
    if (t.status === UPCOMING || !t.dispatcher_id) upcoming++;
    else counts.set(t.dispatcher_id, (counts.get(t.dispatcher_id) ?? 0) + 1);
  }
  const isAdmin = can(me.user.role, 'admin.details');
  const isCeoView = can(me.user.role, 'ceo.dashboard');

  return (
    <aside className="glass m-3 mr-0 flex w-[232px] shrink-0 flex-col rounded-[18px] p-3">
      <div className="flex items-center gap-2 px-1.5 pb-3">
        <div className="grid size-8 place-items-center rounded-[9px] bg-accent text-white font-serif text-[14px] font-bold">
          JM
        </div>
        <div className="leading-tight">
          <div className="font-serif text-[16px]">JM Board</div>
          <div className="text-[11px] text-muted">Joshua Meuzelaar LLC</div>
        </div>
      </div>
      <label className="relative mb-3 block">
        <Search
          size={14}
          className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted"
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
            if (e.key === 'Enter') navigate({ pathname: '/board', search: params.toString() });
          }}
          placeholder="Search driver, unit, load…"
          aria-label="Search"
          className="focus-ring w-full rounded-[9px] border border-line bg-surface/70 py-1.5 pl-8 pr-8 text-[13px] outline-none"
        />
        <kbd className="mono absolute right-2 top-1/2 -translate-y-1/2 rounded border border-line px-1 text-[10px] text-muted">
          /
        </kbd>
      </label>
      <nav className="flex flex-col gap-0.5">
        {isCeoView && (
          <NavItem to="/dashboard" icon={<Gauge size={15} />}>
            Dashboard
          </NavItem>
        )}
        <NavItem to="/board" icon={<LayoutGrid size={15} />} count={board?.counters.total}>
          Board
        </NavItem>
        <NavItem to="/yesterday" icon={<CalendarClock size={15} />}>
          Yesterday
        </NavItem>
        <NavItem to="/gross" icon={<DollarSign size={15} />}>
          Gross
        </NavItem>
        {isCeoView && (
          <>
            <NavItem to="/gross/history" icon={<History size={15} />}>
              Gross history
            </NavItem>
            <NavItem to="/fleet" icon={<Users size={15} />}>
              Drivers
            </NavItem>
          </>
        )}
        <NavItem to="/alerts" icon={<Bell size={15} />}>
          Alerts
        </NavItem>
        {isAdmin && (
          <NavItem to="/admin" icon={<Settings2 size={15} />}>
            Admin
          </NavItem>
        )}
      </nav>
      <div className="mt-4 px-2.5 pb-1 text-[11px] font-medium uppercase tracking-wider text-muted">
        Dispatch team
      </div>
      <div className="flex flex-col gap-0.5 overflow-auto">
        {groups.map((g) => (
          <button
            key={g.dispatcher_id}
            onClick={() => navigate(`/board?group=${g.dispatcher_id}`)}
            className={`focus-ring flex items-center gap-2 rounded-[9px] px-2.5 py-1 text-left text-[13px] hover:bg-accent-soft/60 ${
              me.user.dispatcher_id === g.dispatcher_id ? 'font-medium text-text' : 'text-text-2'
            }`}
          >
            <Truck size={13} className="text-muted" />
            <span className="flex-1 truncate">{g.label}</span>
            <span className="mono text-[11px] text-muted">{counts.get(g.dispatcher_id) ?? 0}</span>
          </button>
        ))}
        <button
          onClick={() => navigate('/board?group=UPCOMING')}
          className="focus-ring flex items-center gap-2 rounded-[9px] px-2.5 py-1 text-left text-[13px] text-text-2 hover:bg-accent-soft/60"
        >
          <span className="inline-block size-[13px] rounded-full border border-dashed border-muted" />
          <span className="flex-1">Upcoming</span>
          <span className="mono text-[11px] text-muted">{upcoming}</span>
        </button>
      </div>
      <div className="mt-auto pt-3">
        <UserMenu />
      </div>
    </aside>
  );
}

function UserMenu() {
  const me = useMe();
  const { logout } = useAuth();
  const { pref, setPref } = useTheme();
  const item =
    'focus-ring flex cursor-default items-center gap-2 rounded-md px-2 py-1.5 text-[13px] outline-none data-[highlighted]:bg-accent-soft';
  return (
    <Dropdown.Root>
      <Dropdown.Trigger className="focus-ring flex w-full items-center gap-2 rounded-[10px] px-2 py-1.5 text-left hover:bg-accent-soft/60">
        <span className="grid size-7 place-items-center rounded-full bg-accent-soft text-[12px] font-semibold text-accent">
          {me.user.display_name.slice(0, 1).toUpperCase()}
        </span>
        <span className="flex-1 leading-tight">
          <span className="block text-[13px]">{me.user.display_name}</span>
          <span className="block text-[11px] text-muted capitalize">{me.user.role}</span>
        </span>
      </Dropdown.Trigger>
      <Dropdown.Portal>
        <Dropdown.Content
          side="top"
          align="start"
          sideOffset={6}
          className="panel z-50 min-w-[200px] p-1"
        >
          <Dropdown.Label className="px-2 py-1 text-[11px] uppercase tracking-wider text-muted">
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
      className="flex items-center gap-2 bg-danger px-4 py-2 font-medium text-white"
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

export function TopBar({ title, children }: { title: ReactNode; children?: ReactNode }) {
  const alerts = useAlerts();
  const n = alerts.data?.items.length ?? 0;
  return (
    <header className="glass mx-3 mt-3 flex items-center gap-4 rounded-[18px] px-4 py-2.5">
      <h1 className="font-serif text-[20px] leading-none">{title}</h1>
      <SyncIndicator />
      <div className="ml-auto flex items-center gap-2">
        {children}
        <NavLink
          to="/alerts"
          className="focus-ring relative rounded-full p-1.5 hover:bg-accent-soft"
          aria-label={`Alerts (${n})`}
        >
          <Bell size={17} />
          {n > 0 && (
            <span className="absolute -right-0.5 -top-0.5 grid min-w-4 place-items-center rounded-full bg-danger px-1 text-[10px] font-semibold text-white">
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
    <div className="flex h-full">
      <Sidebar />
      <main className="flex min-w-0 flex-1 flex-col">
        <CriticalBanner />
        <SheetModeBanner />
        <OfflineBar />
        {children}
      </main>
    </div>
  );
}
