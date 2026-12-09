import { lazy, Suspense, useEffect } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { can } from '@jm/shared';
import { Shell, TopBar } from './components/Shell';
import { Boot, Empty, Loading } from './components/States';
import { useAuth } from './lib/auth';
import { LiveProvider } from './lib/live';
import { ChangePasswordPage, LoginPage, SessionExpiredPage } from './pages/AuthPages';
import { BoardPage } from './pages/BoardPage';

/*
 * The board (the first page for most people) is in the main bundle; every other page is a
 * separate chunk, fetched in the background right after the board is on screen so that moving
 * between pages stays instant.
 */
const pages = {
  dashboard: () => import('./pages/DashboardPage'),
  gross: () => import('./pages/GrossPage'),
  history: () => import('./pages/GrossHistoryPage'),
  fleet: () => import('./pages/FleetPage'),
  save: () => import('./pages/SaveBoardPage'),
  loads: () => import('./pages/LoadsPage'),
  admin: () => import('./pages/AdminPage'),
  yesterday: () => import('./pages/YesterdayAlerts'),
};
const DashboardPage = lazy(() => pages.dashboard().then((m) => ({ default: m.DashboardPage })));
const GrossPage = lazy(() => pages.gross().then((m) => ({ default: m.GrossPage })));
const GrossHistoryPage = lazy(() => pages.history().then((m) => ({ default: m.GrossHistoryPage })));
const FleetPage = lazy(() => pages.fleet().then((m) => ({ default: m.FleetPage })));
const SaveBoardPage = lazy(() => pages.save().then((m) => ({ default: m.SaveBoardPage })));
const LoadsPage = lazy(() => pages.loads().then((m) => ({ default: m.LoadsPage })));
const AdminPage = lazy(() => pages.admin().then((m) => ({ default: m.AdminPage })));
const YesterdayPage = lazy(() => pages.yesterday().then((m) => ({ default: m.YesterdayPage })));
const AlertsPage = lazy(() => pages.yesterday().then((m) => ({ default: m.AlertsPage })));

/** Fetch the other pages' code when the browser is idle (after the first page is drawn). */
function usePrefetchPages(ceoView: boolean, admin: boolean) {
  useEffect(() => {
    const load = () => {
      void pages.gross();
      void pages.yesterday();
      if (ceoView) {
        void pages.dashboard();
        void pages.history();
        void pages.fleet();
        void pages.loads();
      }
      if (admin) void pages.admin();
    };
    const w = window as Window & {
      requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number;
    };
    if (w.requestIdleCallback) w.requestIdleCallback(load, { timeout: 3000 });
    else setTimeout(load, 1500);
  }, [ceoView, admin]);
}

function NotFound() {
  return (
    <>
      <TopBar title="Not found" />
      <Empty title="This page does not exist." />
    </>
  );
}

function SignedIn({ role }: { role: Parameters<typeof can>[0] }) {
  const managesUsers = can(role, 'users.manage');
  const diagnostics = can(role, 'admin.details');
  const ceoView = can(role, 'ceo.dashboard');
  // Updaters and afterhours do not see Gross (owner, 2026-12-03).
  const grossView = can(role, 'gross.view');
  usePrefetchPages(ceoView, managesUsers);
  // The CEO starts on the dashboard; everyone else on the board.
  const home = role === 'ceo' ? '/dashboard' : '/board';
  const only = (ok: boolean, el: JSX.Element) => (ok ? el : <Navigate to={home} replace />);
  return (
    <BrowserRouter>
      <LiveProvider>
        <Shell>
          <Suspense fallback={<Loading />}>
            <Routes>
              <Route
                path="/"
                element={<Navigate to={{ pathname: home, search: location.search }} replace />}
              />
              <Route path="/board" element={<BoardPage />} />
              <Route path="/dashboard" element={only(ceoView, <DashboardPage />)} />
              <Route path="/yesterday" element={<YesterdayPage />} />
              <Route path="/gross" element={only(grossView, <GrossPage />)} />
              <Route path="/gross/history" element={only(ceoView, <GrossHistoryPage />)} />
              <Route path="/fleet" element={only(can(role, 'drivers.edit'), <FleetPage />)} />
              <Route path="/save" element={only(can(role, 'save.view'), <SaveBoardPage />)} />
              <Route path="/loads" element={only(can(role, 'loads.view'), <LoadsPage />)} />
              <Route path="/alerts" element={only(diagnostics, <AlertsPage />)} />
              <Route path="/admin" element={only(managesUsers, <AdminPage />)} />
              <Route path="/login" element={<Navigate to={home} replace />} />
              <Route path="*" element={<NotFound />} />
            </Routes>
          </Suspense>
        </Shell>
      </LiveProvider>
    </BrowserRouter>
  );
}

export function App() {
  const { state, dismissSessionNotice } = useAuth();

  if (state.status === 'loading') return <Boot />;
  if (state.status === 'anon') {
    const notice =
      state.reason === 'expired'
        ? 'Your session has expired. Please sign in again.'
        : state.reason === 'disabled'
          ? 'This account is disabled. Ask your team lead.'
          : undefined;
    if (notice && state.diagnostics) {
      return (
        <SessionExpiredPage
          title={state.reason === 'disabled' ? 'Account disabled' : 'Session expired'}
          notice={notice}
          code={state.reason === 'disabled' ? 'AUTH-004' : 'AUTH-003'}
          onContinue={dismissSessionNotice}
        />
      );
    }
    return <LoginPage notice={notice} />;
  }
  if (state.me.user.must_change_password) return <ChangePasswordPage />;
  return <SignedIn role={state.me.user.role} />;
}
