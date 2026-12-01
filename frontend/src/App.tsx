import { useEffect } from "react";
import { Navigate, Route, Routes, Link, useLocation } from "react-router-dom";
import { useAuth } from "./state/AuthContext";
import { Layout } from "./components/Layout";
import { RouteErrorBoundary } from "./components/RouteErrorBoundary";
import { Spinner } from "./components/ui";
import { useVolunteerMode } from "./hooks/useVolunteerMode";
import { Dashboard } from "./pages/Dashboard";
import { Tasks } from "./pages/Tasks";
import { Gigs } from "./pages/Gigs";
import { TaskDetail } from "./pages/TaskDetail";
import { Handovers } from "./pages/Handovers";
import { HandoverDetail } from "./pages/HandoverDetail";
import { Events } from "./pages/Events";
import { EventDetail } from "./pages/EventDetail";
import { TeamPage } from "./pages/Team";
import { Memories } from "./pages/Memories";
import { AdminResources } from "./pages/AdminResources";
import { ActivityPage } from "./pages/Activity";
import { Deployments } from "./pages/Deployments";
import { Settings } from "./pages/Settings";
import { Login } from "./pages/Login";
import { Register } from "./pages/Register";
import { GoogleCallback } from "./pages/GoogleCallback";
import { JoinTeam } from "./pages/JoinTeam";
import { Setup } from "./pages/Setup";

/** Scroll to top on route change. */
function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);
  return null;
}

/** Redirects signed-in users away from auth screens; renders a splash while the session is checked. */
function AuthGate({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <Spinner className="h-6 w-6" />
      </div>
    );
  }
  if (user) return <Navigate to="/dashboard" replace />;
  return <>{children}</>;
}

/**
 * Soft gate for organizer-heavy screens. The sidebar hides these links from
 * volunteers, but deep links stay usable: permissions are enforced by the API,
 * so a short note is enough to set expectations.
 */
function RoleGate({ label, children }: { label: string; children: React.ReactNode }) {
  const volunteer = useVolunteerMode();
  return (
    <>
      {volunteer && (
        <div className="mb-6 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-l-[3px] border-brand-200 bg-brand-50/60 px-4 py-3 text-sm text-brand-900 dark:border-brand-800 dark:bg-brand-500/10 dark:text-brand-100">
          <span className="min-w-0 flex-1">
            You’re viewing <strong className="font-semibold">{label}</strong>, an organizer area. Some actions need leadership access.
          </span>
          <Link to="/dashboard" className="link-accent">
            Back to my work
          </Link>
        </div>
      )}
      {children}
    </>
  );
}

/**
 * Protected layout route: guards every child route and mounts the app chrome.
 * Layout renders <Outlet />, so this is used as a pathless parent route element.
 */
function ProtectedLayout() {
  const { user, loading } = useAuth();
  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <Spinner className="h-6 w-6" />
      </div>
    );
  }
  if (!user) return <Navigate to="/login" replace />;
  return <Layout />;
}

export default function App() {
  return (
    <>
      <ScrollToTop />
      <Routes>
        <Route path="/login" element={<AuthGate><Login /></AuthGate>} />
        <Route path="/register" element={<AuthGate><Register /></AuthGate>} />
        {/* Outside AuthGate: Google signs a brand-new user in here. */}
        <Route path="/auth/google" element={<GoogleCallback />} />
        <Route path="/join" element={<JoinTeam />} />
        <Route path="/setup" element={<Setup />} />

        <Route element={<ProtectedLayout />}>
          <Route path="/" element={<Navigate to="/dashboard" replace />} />
          <Route path="/dashboard" element={<Dashboard />} />
          <Route path="/tasks" element={<Tasks />} />
          <Route path="/tasks/:id" element={<TaskDetail />} />
          <Route path="/gigs" element={<Gigs />} />
          <Route path="/handovers" element={<Handovers />} />
          <Route path="/handovers/:id" element={<HandoverDetail />} />
          <Route path="/events" element={<RoleGate label="Events"><Events /></RoleGate>} />
          <Route path="/events/:id" element={<RoleGate label="Event details"><EventDetail /></RoleGate>} />
          <Route path="/team" element={<TeamPage />} />
          <Route path="/admin" element={<AdminResources />} />
          <Route path="/memories" element={<RouteErrorBoundary label="Memories"><Memories /></RouteErrorBoundary>} />
          <Route path="/activity" element={<ActivityPage />} />
          <Route path="/deployments" element={<RoleGate label="Deployments"><Deployments /></RoleGate>} />
          <Route path="/settings" element={<Settings />} />
        </Route>

        <Route path="*" element={<Navigate to="/dashboard" replace />} />
      </Routes>
    </>
  );
}
