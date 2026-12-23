import { Link, Route, Routes } from 'react-router';
import { Shell } from './components/shell.tsx';
import { EmptyState, ErrorState } from './components/ui.tsx';
import { RequestError } from './lib/api.ts';
import { useUser } from './lib/hooks.ts';
import { AlertsPage } from './pages/alerts.tsx';
import { LoginPage } from './pages/login.tsx';
import { LogsPage } from './pages/logs.tsx';
import { MetricsPage } from './pages/metrics.tsx';
import { OverviewPage } from './pages/overview.tsx';
import { ServicesPage } from './pages/services.tsx';
import { TracePage } from './pages/trace.tsx';

export function App() {
  const user = useUser();
  if (user.isPending) return null;
  if (user.error && !(user.error instanceof RequestError && user.error.status === 401)) {
    return <ErrorState error={user.error} onRetry={() => void user.refetch()} />;
  }
  if (user.error) return <LoginPage />;
  return (
    <Routes>
      <Route element={<Shell />}>
        <Route index element={<OverviewPage />} />
        <Route path="logs" element={<LogsPage />} />
        <Route path="traces/:traceId" element={<TracePage />} />
        <Route path="metrics" element={<MetricsPage />} />
        <Route path="alerts" element={<AlertsPage />} />
        <Route path="services" element={<ServicesPage />} />
        <Route
          path="*"
          element={
            <EmptyState title="There's no page at this address">
              <Link to="/" className="underline underline-offset-4">
                Go to the overview
              </Link>
            </EmptyState>
          }
        />
      </Route>
    </Routes>
  );
}
