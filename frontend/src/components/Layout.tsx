import { useEffect, useState } from "react";
import { NavLink, Link, Outlet, useLocation, useNavigate } from "react-router-dom";
import {
  Archive,
  ArrowLeftRight,
  Briefcase,
  CalendarDays,
  History,
  LayoutDashboard,
  ListChecks,
  LogOut,
  Menu,
  Moon,
  Rocket,
  Settings as SettingsIcon,
  ShieldCheck,
  Sun,
  Users,
  X,
} from "lucide-react";
import { api } from "../api/client";
import type { Handover } from "../api/types";
import { useAuth } from "../state/AuthContext";
import { useToast } from "../state/ToastContext";
import { useTheme } from "../hooks/useTheme";
import { useVolunteerMode } from "../hooks/useVolunteerMode";
import { Avatar, Badge, Select } from "./ui";
import { SyncIndicator } from "./SyncIndicator";

interface NavItem {
  to: string;
  label: string;
  icon: typeof LayoutDashboard;
  badge?: boolean;
  leadership?: boolean;
  adminOnly?: boolean;
}

const MY_WORK_NAV: NavItem[] = [
  { to: "/dashboard", label: "Home", icon: LayoutDashboard },
  { to: "/tasks", label: "My tasks", icon: ListChecks },
  { to: "/gigs", label: "Gigs", icon: Briefcase },
  { to: "/handovers", label: "Handovers", icon: ArrowLeftRight, badge: true },
  { to: "/team", label: "Team", icon: Users },
];

const MORE_NAV: NavItem[] = [
  { to: "/admin", label: "All resources", icon: ShieldCheck, adminOnly: true },
  { to: "/activity", label: "Activity", icon: History },
  { to: "/memories", label: "Memories", icon: Archive },
  { to: "/settings", label: "Settings", icon: SettingsIcon },
  { to: "/events", label: "Events", icon: CalendarDays, leadership: true },
  { to: "/deployments", label: "Deployments", icon: Rocket, leadership: true },
];

export function Layout() {
  const { user, team, departments, teams, switchTeam, logout } = useAuth();
  const toast = useToast();
  const { theme, toggle } = useTheme();
  const volunteerMode = useVolunteerMode();
  const navigate = useNavigate();
  const location = useLocation();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [handoverCount, setHandoverCount] = useState(0);
  const [switching, setSwitching] = useState(false);

  // Leadership links are hidden from the volunteer workspace; deep links still work.
  const isAdminRole = !!user && ["owner", "admin", "teacher"].includes(user.role);
  const navGroups = [
    { label: "My work", items: MY_WORK_NAV },
    {
      label: "More",
      items: MORE_NAV.filter(
        (item) => (!item.leadership || !volunteerMode) && (!item.adminOnly || isAdminRole),
      ),
    },
  ];

  const activeTeams = teams.filter((item) => item.state !== "removed" && item.status === "active");
  const memories = teams.filter((item) => item.state !== "removed" && item.status !== "active");

  const handleTeamSwitch = async (teamId: string) => {
    if (!teamId || teamId === team?.team_id) return;
    setSwitching(true);
    try {
      await switchTeam(teamId);
      toast.push("success", "Team switched");
      navigate("/dashboard");
    } catch (err) {
      toast.push("error", err instanceof Error ? err.message : "Could not switch team");
    } finally {
      setSwitching(false);
    }
  };

  useEffect(() => {
    setSidebarOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    let cancelled = false;
    const check = async () => {
      if (!team) return;
      try {
        const items = await api<Handover[]>("/api/handovers?direction=incoming&status=pending");
        if (!cancelled) setHandoverCount(items.length);
      } catch {
        /* offline; badge refreshes on next poll */
      }
    };
    void check();
    const interval = window.setInterval(check, 30000);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [team]);

  const handleLogout = () => {
    logout();
    navigate("/login");
  };

  const sidebar = (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-3 px-5 pb-5 pt-6">
        <img src="/logo.png" alt="ProjectHandoff logo" className="h-9 w-9 rounded-xl shadow-sm ring-1 ring-inset ring-black/5" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[15px] font-semibold tracking-tight text-stone-900 dark:text-stone-50">ProjectHandoff</p>
          {activeTeams.length + memories.length > 0 ? (
            <Select
              value={team?.team_id ?? ""}
              onChange={(event) => void handleTeamSwitch(event.target.value)}
              disabled={switching}
              className="-ml-1 mt-0.5 w-full border-0 bg-transparent px-1 py-0 text-[11px] leading-tight text-stone-500 shadow-none dark:text-stone-400"
              aria-label="Switch team"
            >
              <option value="">{team?.name ?? "No team yet"}</option>
              {activeTeams.map((item) => (
                <option key={item.team_id} value={item.team_id}>
                  {item.name}
                </option>
              ))}
              {memories.length > 0 && (
                <optgroup label="Memories">
                  {memories.map((item) => (
                    <option key={item.team_id} value={item.team_id}>
                      {item.name} (archived)
                    </option>
                  ))}
                </optgroup>
              )}
            </Select>
          ) : (
            <p className="truncate text-[11px] leading-tight text-stone-500 dark:text-stone-400">{team?.name ?? "No team yet"}</p>
          )}
        </div>
      </div>
      <nav className="min-h-0 flex-1 overflow-y-auto px-3 pb-3" aria-label="Main navigation">
        {navGroups.map((group, groupIndex) => (
          <div key={group.label} className={groupIndex > 0 ? "mt-5" : ""}>
            <p className="nav-section-label">{group.label}</p>
            <div className="space-y-1">
              {group.items.map(({ to, label, icon: Icon, badge }) => (
                <NavLink
                  key={to}
                  to={to}
                  className={({ isActive }) =>
                    `nav-item focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/70 focus-visible:ring-offset-2 focus-visible:ring-offset-[#efede8] dark:focus-visible:ring-offset-stone-900 ${
                      isActive ? "nav-item-active" : "nav-item-idle"
                    }`
                  }
                >
                  <Icon className="h-[18px] w-[18px]" aria-hidden />
                  <span className="flex-1">{label}</span>
                  {badge && handoverCount > 0 && (
                    <span className="rounded-full bg-brand-600 px-1.5 py-0.5 text-[11px] font-semibold tabular-nums text-white ring-1 ring-inset ring-white/20">
                      {handoverCount}
                    </span>
                  )}
                </NavLink>
              ))}
            </div>
          </div>
        ))}
      </nav>
      <div className="border-t border-stone-200/80 p-3 dark:border-stone-800/80">
        <div className="flex items-center gap-2.5 rounded-xl px-2 py-2">
          <Avatar name={user?.name ?? ""} />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium text-stone-900 dark:text-stone-100">{user?.name}</p>
            <p className="truncate text-xs text-stone-500 dark:text-stone-400">{user?.email}</p>
            {departments.length > 0 && (
              <div className="mt-1 flex flex-wrap gap-1">
                {departments.slice(0, 3).map((department) => (
                  <span
                    key={department.department_id}
                    className="max-w-full truncate rounded-full bg-stone-200/70 px-1.5 py-0.5 text-[10px] font-medium text-stone-600 ring-1 ring-inset ring-stone-300/70 dark:bg-stone-800 dark:text-stone-300 dark:ring-stone-700"
                    title={`${department.name} · ${department.role}`}
                  >
                    {department.name} · {department.role}
                  </span>
                ))}
                {departments.length > 3 && (
                  <span className="rounded-full bg-stone-200/70 px-1.5 py-0.5 text-[10px] text-stone-600 dark:bg-stone-800 dark:text-stone-300">
                    +{departments.length - 3}
                  </span>
                )}
              </div>
            )}
          </div>
          {user && <Badge value={user.role} />}
        </div>
        <button
          onClick={handleLogout}
          className="mt-1 flex w-full items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium text-stone-600 transition hover:bg-stone-200/50 hover:text-stone-900 dark:text-stone-400 dark:hover:bg-stone-800 dark:hover:text-stone-100"
        >
          <LogOut className="h-4 w-4" aria-hidden />
          Sign out
        </button>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen">
      {/* Desktop sidebar */}
      <aside className="hidden w-60 shrink-0 border-r border-stone-200/80 bg-[#efede8]/70 dark:border-stone-800/80 dark:bg-stone-900/60 lg:block">
        <div className="sticky top-0 h-screen">{sidebar}</div>
      </aside>

      {/* Mobile sidebar overlay */}
      {sidebarOpen && (
        <div id="mobile-nav" className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-stone-950/40 backdrop-blur-sm" onClick={() => setSidebarOpen(false)} aria-hidden />
          <aside
            role="dialog"
            aria-modal="true"
            aria-label="Navigation"
            className="absolute left-0 top-0 h-full w-60 max-w-[85vw] border-r border-stone-200/80 bg-[#fbfaf8] shadow-card-hover dark:border-stone-800/80 dark:bg-stone-900"
          >
            <button
              onClick={() => setSidebarOpen(false)}
              className="absolute right-2 top-2 rounded-lg p-2 text-stone-500 hover:bg-stone-200/60 dark:hover:bg-stone-800"
              aria-label="Close navigation"
            >
              <X className="h-4 w-4" aria-hidden />
            </button>
            {sidebar}
          </aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-3 border-b border-stone-200/80 bg-[#f6f5f2]/80 px-4 backdrop-blur-md dark:border-stone-800/80 dark:bg-stone-950/80 sm:px-6 lg:px-10">
          <button
            onClick={() => setSidebarOpen(true)}
            className="rounded-lg p-2 text-stone-500 hover:bg-stone-200/60 dark:hover:bg-stone-800 lg:hidden"
            aria-label="Open navigation"
            aria-expanded={sidebarOpen}
            aria-controls="mobile-nav"
          >
            <Menu className="h-5 w-5" aria-hidden />
          </button>
          <div className="flex-1" />
          <SyncIndicator />
          <button
            onClick={toggle}
            className="rounded-lg p-2 text-stone-500 transition hover:bg-stone-200/60 hover:text-stone-900 dark:hover:bg-stone-800 dark:hover:text-stone-100"
            title={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
            aria-label="Toggle color theme"
          >
            {theme === "dark" ? <Sun className="h-4 w-4" aria-hidden /> : <Moon className="h-4 w-4" aria-hidden />}
          </button>
        </header>
        <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-8 sm:px-6 lg:px-10">
          {team && team.status !== "active" && (
            <div className="mb-6 flex flex-wrap items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200">
              <Archive className="h-4 w-4 shrink-0" aria-hidden />
              <p className="min-w-0 flex-1">
                <strong className="font-semibold">{team.name}</strong> is complete and read-only. Switch to an active
                team in the sidebar, or browse the archive.
              </p>
              <Link to="/memories" className="font-medium underline underline-offset-2 hover:no-underline">
                Open memories
              </Link>
            </div>
          )}
          <Outlet />
        </main>
      </div>
    </div>
  );
}
