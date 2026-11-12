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
  const admin = can(state.me.user.role, 'admin.details');
  return (
    <BrowserRouter>
      <LiveProvider>
        <Shell>
          <Routes>
            <Route path="/" element={<BoardPage />} />
            <Route path="/yesterday" element={<YesterdayPage />} />
            <Route path="/gross" element={<GrossPage />} />
            <Route path="/alerts" element={<AlertsPage />} />
            <Route path="/admin" element={admin ? <AdminPage /> : <Navigate to="/" replace />} />
            <Route path="/login" element={<Navigate to="/" replace />} />
            <Route path="*" element={<NotFound />} />
          </Routes>
        </Shell>
      </LiveProvider>
    </BrowserRouter>
  );
}
