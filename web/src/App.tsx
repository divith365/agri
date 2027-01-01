import { lazy, Suspense, type ReactNode } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { canAccessRoute, ROLE_HOME_PATH } from '@agri/shared';
import { AuthProvider, useAuth } from './auth/AuthContext';
import { AppShell } from './components/AppShell';
import { ChangePinPage } from './pages/ChangePinPage';
import { LoginPage } from './pages/LoginPage';
import { AccessDeniedPage } from './pages/RoleWorkspaces';

const DashboardPage = lazy(() =>
  import('./pages/moderator/DashboardPage').then((m) => ({ default: m.DashboardPage }))
);
const PapersPage = lazy(() =>
  import('./pages/moderator/PapersPage').then((m) => ({ default: m.PapersPage }))
);
const ScanAssignmentsPage = lazy(() =>
  import('./pages/moderator/ScanAssignmentsPage').then((m) => ({ default: m.ScanAssignmentsPage }))
);
const StudentsPage = lazy(() =>
  import('./pages/moderator/StudentsPage').then((m) => ({ default: m.StudentsPage }))
);
const UsersPage = lazy(() =>
  import('./pages/moderator/UsersPage').then((m) => ({ default: m.UsersPage }))
);
const ReviewerBookletPage = lazy(() =>
  import('./pages/reviewer/ReviewerBookletPage').then((m) => ({ default: m.ReviewerBookletPage }))
);
const ReviewerQueuePage = lazy(() =>
  import('./pages/reviewer/ReviewerQueuePage').then((m) => ({ default: m.ReviewerQueuePage }))
);
const ScanWorkspacePage = lazy(() =>
  import('./pages/scan/ScanWorkspacePage').then((m) => ({ default: m.ScanWorkspacePage }))
);
const ValuatorBookletPage = lazy(() =>
  import('./pages/valuator/ValuatorBookletPage').then((m) => ({ default: m.ValuatorBookletPage }))
);
const ValuatorQueuePage = lazy(() =>
  import('./pages/valuator/ValuatorQueuePage').then((m) => ({ default: m.ValuatorQueuePage }))
);

function LoadingScreen() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 text-sm text-slate-500">
      Loading...
    </div>
  );
}

function PublicOnlyRoute({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) return <LoadingScreen />;
  if (user) {
    return <Navigate to={user.mustChangePin ? '/change-pin' : ROLE_HOME_PATH[user.role]} replace />;
  }
  return <>{children}</>;
}

function ProtectedRoute({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  const location = useLocation();

  if (loading) return <LoadingScreen />;
  if (!user) return <Navigate to="/login" replace />;

  if (user.mustChangePin && location.pathname !== '/change-pin') {
    return <Navigate to="/change-pin" replace />;
  }

  if (!canAccessRoute(user.role, location.pathname)) {
    return (
      <AppShell>
        <AccessDeniedPage />
      </AppShell>
    );
  }

  return <AppShell>{children}</AppShell>;
}

function HomeRedirect() {
  const { user, loading } = useAuth();
  if (loading) return <LoadingScreen />;
  if (!user) return <Navigate to="/login" replace />;
  if (user.mustChangePin) return <Navigate to="/change-pin" replace />;
  return <Navigate to={ROLE_HOME_PATH[user.role]} replace />;
}

export function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <Suspense fallback={<LoadingScreen />}>
          <Routes>
          <Route path="/" element={<HomeRedirect />} />
          <Route
            path="/login"
            element={
              <PublicOnlyRoute>
                <LoginPage />
              </PublicOnlyRoute>
            }
          />
          <Route
            path="/change-pin"
            element={
              <ProtectedRoute>
                <ChangePinPage />
              </ProtectedRoute>
            }
          />

          {/* Moderator routes */}
          <Route
            path="/moderator"
            element={
              <ProtectedRoute>
                <DashboardPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/moderator/papers"
            element={
              <ProtectedRoute>
                <PapersPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/moderator/students"
            element={
              <ProtectedRoute>
                <StudentsPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/moderator/scan-assignments"
            element={
              <ProtectedRoute>
                <ScanAssignmentsPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/moderator/users"
            element={
              <ProtectedRoute>
                <UsersPage />
              </ProtectedRoute>
            }
          />

          {/* Scan Team routes */}
          <Route
            path="/scan"
            element={
              <ProtectedRoute>
                <ScanWorkspacePage />
              </ProtectedRoute>
            }
          />

          {/* Valuator routes */}
          <Route
            path="/valuator"
            element={
              <ProtectedRoute>
                <ValuatorQueuePage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/valuator/booklets/:id"
            element={
              <ProtectedRoute>
                <ValuatorBookletPage />
              </ProtectedRoute>
            }
          />

          {/* Reviewer routes */}
          <Route
            path="/reviewer"
            element={
              <ProtectedRoute>
                <ReviewerQueuePage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/reviewer/booklets/:id"
            element={
              <ProtectedRoute>
                <ReviewerBookletPage />
              </ProtectedRoute>
            }
          />

          <Route path="*" element={<HomeRedirect />} />
          </Routes>
        </Suspense>
      </AuthProvider>
    </BrowserRouter>
  );
}
export default App;
