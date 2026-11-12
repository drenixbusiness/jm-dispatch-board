import { useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { can } from '@jm/shared';
import { Shell, TopBar } from './components/Shell';
import { Empty, Loading } from './components/States';
import { useAuth } from './lib/auth';
import { LiveProvider } from './lib/live';
import { AdminPage } from './pages/AdminPage';
import { ChangePasswordPage, LoginPage, SessionExpiredPage } from './pages/AuthPages';
import { BoardPage } from './pages/BoardPage';
import { DashboardPage } from './pages/DashboardPage';
import { FleetPage } from './pages/FleetPage';
import { GrossHistoryPage } from './pages/GrossHistoryPage';
import { GrossPage } from './pages/GrossPage';
import { AlertsPage, YesterdayPage } from './pages/YesterdayAlerts';

function NotFound() {
  return (
    <>
      <TopBar title="Not found" />
      <Empty title="This page does not exist." />
    </>
  );
}

export function App() {
  const { state } = useAuth();
  const [ackExpired, setAckExpired] = useState(false);

  if (state.status === 'loading') return <Loading label="Starting…" />;
  if (state.status === 'anon') {
    if ((state.reason === 'expired' || state.reason === 'disabled') && !ackExpired) {
      return (
        <SessionExpiredPage
          disabled={state.reason === 'disabled'}
          onContinue={() => setAckExpired(true)}
        />
      );
    }
    return <LoginPage />;
  }
  if (state.me.user.must_change_password) return <ChangePasswordPage />;
  const role = state.me.user.role;
  const admin = can(role, 'admin.details');
  const ceoView = can(role, 'ceo.dashboard');
  // The CEO starts on the dashboard; everyone else on the board.
  const home = role === 'ceo' ? '/dashboard' : '/board';
  const only = (ok: boolean, el: JSX.Element) => (ok ? el : <Navigate to={home} replace />);
  return (
    <BrowserRouter>
      <LiveProvider>
        <Shell>
          <Routes>
            <Route
              path="/"
              element={<Navigate to={{ pathname: home, search: location.search }} replace />}
            />
            <Route path="/board" element={<BoardPage />} />
            <Route path="/dashboard" element={only(ceoView, <DashboardPage />)} />
            <Route path="/yesterday" element={<YesterdayPage />} />
            <Route path="/gross" element={<GrossPage />} />
            <Route path="/gross/history" element={only(ceoView, <GrossHistoryPage />)} />
            <Route path="/fleet" element={only(ceoView, <FleetPage />)} />
            <Route path="/alerts" element={<AlertsPage />} />
            <Route path="/admin" element={only(admin, <AdminPage />)} />
            <Route path="/login" element={<Navigate to={home} replace />} />
            <Route path="*" element={<NotFound />} />
          </Routes>
        </Shell>
      </LiveProvider>
    </BrowserRouter>
  );
}
