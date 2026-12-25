import { Suspense, lazy, type ReactNode } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useAuth } from './lib/auth';
import { useI18n } from './lib/i18n';
import { AppShell } from './components/AppShell';
import { PublicLayout } from './components/PublicLayout';
import { Spinner } from './components/ui';
import { LoginPage } from './pages/Login';
import { Landing } from './pages/Landing';

const AdminDashboard = lazy(() => import('./pages/AdminDashboard').then((m) => ({ default: m.AdminDashboard })));
const AdminUsers = lazy(() => import('./pages/AdminUsers').then((m) => ({ default: m.AdminUsers })));
const AdminReview = lazy(() => import('./pages/AdminReview').then((m) => ({ default: m.AdminReview })));
const AdminFinance = lazy(() => import('./pages/AdminFinance').then((m) => ({ default: m.AdminFinance })));
const AdminLiveOps = lazy(() => import('./pages/AdminLiveOps').then((m) => ({ default: m.AdminLiveOps })));
const AdminTickets = lazy(() => import('./pages/AdminTickets').then((m) => ({ default: m.AdminTickets })));
const AdminFlags = lazy(() => import('./pages/AdminFlags').then((m) => ({ default: m.AdminFlags })));
const AdminSystem = lazy(() => import('./pages/AdminSystem').then((m) => ({ default: m.AdminSystem })));
const AdminAudit = lazy(() => import('./pages/AdminAudit').then((m) => ({ default: m.AdminAudit })));
const CreatorStudio = lazy(() => import('./pages/CreatorStudio').then((m) => ({ default: m.CreatorStudio })));
const Hub = lazy(() => import('./pages/Hub').then((m) => ({ default: m.Hub })));
const Control = lazy(() => import('./pages/Control').then((m) => ({ default: m.Control })));
const Discover = lazy(() => import('./pages/Discover').then((m) => ({ default: m.Discover })));
const Watch = lazy(() => import('./pages/Watch').then((m) => ({ default: m.Watch })));
const LiveList = lazy(() => import('./pages/LivePages').then((m) => ({ default: m.LiveList })));
const LiveRoom = lazy(() => import('./pages/LivePages').then((m) => ({ default: m.LiveRoom })));
const Library = lazy(() => import('./pages/Library').then((m) => ({ default: m.Library })));
const Support = lazy(() => import('./pages/Support').then((m) => ({ default: m.Support })));
const Terms = lazy(() => import('./pages/Legal').then((m) => ({ default: m.Terms })));
const Privacy = lazy(() => import('./pages/Legal').then((m) => ({ default: m.Privacy })));
const ContentPolicy = lazy(() => import('./pages/Legal').then((m) => ({ default: m.ContentPolicy })));

function FullPageSpinner() {
  return (
    <div className="min-h-dvh grid place-items-center">
      <Spinner className="w-8 h-8" />
    </div>
  );
}

function RequireAuth({ children }: { children: ReactNode }) {
  const { user, booting } = useAuth();
  const location = useLocation();
  if (booting) return <FullPageSpinner />;
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  return <>{children}</>;
}

function RequirePerm({ perm, children }: { perm: string; children: ReactNode }) {
  const { has } = useAuth();
  const { t } = useI18n();
  if (!has(perm)) {
    return (
      <div className="card p-8 text-center max-w-md mx-auto mt-10">
        <div className="text-lg font-bold text-white">{t('لا تملك صلاحية لهذه الصفحة', 'You do not have access to this page')}</div>
        <p className="text-sm text-slate-400 mt-2">{t('اطلب من المدير منحك الصلاحية المناسبة.', 'Ask an administrator to grant the right permission.')}</p>
      </div>
    );
  }
  return <>{children}</>;
}

/** Role-based landing for signed-in users (the dashboard home). */
function RoleHome() {
  const { has } = useAuth();
  if (has('dashboard.admin') || has('creator.studio')) return <Navigate to="/control" replace />;
  return <Navigate to="/hub" replace />;
}

/**
 * Two sites from one build:
 * - `shohra.com` → public site for everyone.
 * - `app.shohra.com` → protected dashboard (sent straight to the role home).
 */
function PublicHome() {
  const host = typeof window === 'undefined' ? '' : window.location.hostname;
  if (host.startsWith('app.') || host.startsWith('dashboard.') || host.startsWith('admin.')) return <RoleHome />;
  return <Landing />;
}

export function App() {
  return (
    <Suspense fallback={<FullPageSpinner />}>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        {/* Public site: open to everyone, indexed by search engines */}
        <Route element={<PublicLayout />}>
          <Route path="/" element={<PublicHome />} />
          <Route path="/support" element={<Support />} />
          <Route path="/terms" element={<Terms />} />
          <Route path="/privacy" element={<Privacy />} />
          <Route path="/content-policy" element={<ContentPolicy />} />
        </Route>
        {/* Protected dashboard: sign-in and role permissions are required */}
        <Route
          element={
            <RequireAuth>
              <AppShell />
            </RequireAuth>
          }
        >
          <Route path="/app" element={<RoleHome />} />
          {/* The three core pages: Landing (/) → Hub (/hub) → Control (/control) */}
          <Route path="/hub" element={<Hub />} />
          <Route path="/control" element={<Control />} />
          <Route path="/admin" element={<RequirePerm perm="dashboard.admin"><AdminDashboard /></RequirePerm>} />
          <Route path="/admin/users" element={<RequirePerm perm="users.read"><AdminUsers /></RequirePerm>} />
          <Route path="/admin/review" element={<RequirePerm perm="media.review"><AdminReview /></RequirePerm>} />
          <Route path="/admin/finance" element={<RequirePerm perm="finance.read"><AdminFinance /></RequirePerm>} />
          <Route path="/admin/live" element={<RequirePerm perm="live.view"><AdminLiveOps /></RequirePerm>} />
          <Route path="/admin/tickets" element={<RequirePerm perm="tickets.manage"><AdminTickets /></RequirePerm>} />
          <Route path="/admin/flags" element={<RequirePerm perm="flags.manage"><AdminFlags /></RequirePerm>} />
          <Route path="/admin/system" element={<RequirePerm perm="system.read"><AdminSystem /></RequirePerm>} />
          <Route path="/admin/audit" element={<RequirePerm perm="audit.read"><AdminAudit /></RequirePerm>} />
          <Route path="/studio" element={<RequirePerm perm="creator.studio"><CreatorStudio /></RequirePerm>} />
          <Route path="/discover" element={<Discover />} />
          <Route path="/live" element={<LiveList />} />
          <Route path="/live/:id" element={<LiveRoom />} />
          <Route path="/library" element={<Library />} />
          <Route path="/watch/:id" element={<Watch />} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Suspense>
  );
}
