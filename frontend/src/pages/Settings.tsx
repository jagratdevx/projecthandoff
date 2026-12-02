import { useEffect, useState } from "react";
import {
  AlertTriangle,
  BookOpen,
  ChevronDown,
  Cloud,
  Copy,
  Download,
  HardDrive,
  KeyRound,
  Link2,
  LogOut,
  Monitor,
  RefreshCw,
  ShieldCheck,
  Ticket,
  UserPlus,
} from "lucide-react";
import { api, downloadTeamExport, subscribeSync } from "../api/client";
import type { TeamCodeStatus } from "../api/types";
import { useAuth } from "../state/AuthContext";
import { useToast } from "../state/ToastContext";
import { useTheme } from "../hooks/useTheme";
import { AdminOnly } from "../components/AdminOnly";
import { Link, useNavigate } from "react-router-dom";
import {
  Button,
  Card,
  CardHeader,
  ConfirmDialog,
  ErrorNote,
  Field,
  Input,
  Modal,
  PageHeader,
  Select,
} from "../components/ui";
import { formatTime } from "../lib/format";

const ROLE_HELP: Array<{ role: string; text: string }> = [
  {
    role: "volunteer",
    text: "Picks up tasks and gigs, helps at events and earns credits. Sees their own work first on the dashboard.",
  },
  {
    role: "coordinator",
    text: "Leads a department: assigns work, approves status changes and gigs, and helps volunteers get started.",
  },
  {
    role: "council",
    text: "Steers the event across departments — events, deployments and the bigger picture.",
  },
  {
    role: "teacher",
    text: "Oversees the whole team and can complete the event once it's finished.",
  },
];

const EXPORT_TABLES: Array<{ value: string; label: string }> = [
  { value: "tasks", label: "Tasks" },
  { value: "projects", label: "Projects" },
  { value: "events", label: "Events" },
  { value: "departments", label: "Departments" },
  { value: "handovers", label: "Handovers" },
  { value: "comments", label: "Comments" },
  { value: "attachments", label: "Attachments" },
  { value: "credits", label: "Credits" },
  { value: "gigs", label: "Gigs" },
];

interface DriveStatus {
  storage_mode: string;
  drive_configured: boolean;
  authorized?: boolean;
  account?: string | null;
  message?: string;
  authorize_url?: string | null;
}

export function Settings() {
  const { user, refresh } = useAuth();
  const { theme, toggle } = useTheme();
  const toast = useToast();
  const navigate = useNavigate();
  const teamId = user?.team_id ?? "";
  const canManageInvites = user?.role === "owner" || user?.role === "admin";

  const [name, setName] = useState(user?.name ?? "");
  const [savingName, setSavingName] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [savingPassword, setSavingPassword] = useState(false);
  const [drive, setDrive] = useState<DriveStatus | null>(null);
  const [driveLoading, setDriveLoading] = useState(true);
  const [authorizing, setAuthorizing] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);
  const [resetEmail, setResetEmail] = useState("");
  const [resetting, setResetting] = useState(false);
  const [inviteCode, setInviteCode] = useState("");
  const [joiningByCode, setJoiningByCode] = useState(false);
  const [codeError, setCodeError] = useState<string | null>(null);
  const [teamCode, setTeamCode] = useState<TeamCodeStatus | null>(null);
  const [teamCodeLoading, setTeamCodeLoading] = useState(true);
  const [revealedCode, setRevealedCode] = useState<string | null>(null);
  const [codeBusy, setCodeBusy] = useState<null | "create" | "revoke">(null);
  const [codeNotice, setCodeNotice] = useState<string | null>(null);
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  const [exportTable, setExportTable] = useState("tasks");
  const [exporting, setExporting] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);

  useEffect(() => {
    return subscribeSync((state) => setLastSyncedAt(state.lastSyncedAt));
  }, []);

  useEffect(() => {
    let cancelled = false;
    api<DriveStatus>("/api/drive/status")
      .then((status) => {
        if (!cancelled) setDrive(status);
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setDriveLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // The plaintext team code is only returned when it is created, so Settings
  // asks whether one is active and never expects to read it back.
  useEffect(() => {
    if (!teamId || !canManageInvites) {
      setTeamCode(null);
      setTeamCodeLoading(false);
      return;
    }
    let cancelled = false;
    setTeamCodeLoading(true);
    api<TeamCodeStatus>(`/api/teams/${teamId}/team-code`)
      .then((status) => {
        if (!cancelled) setTeamCode(status);
      })
      .catch(() => {
        if (!cancelled) setTeamCode({ active: false, status: "none" });
      })
      .finally(() => {
        if (!cancelled) setTeamCodeLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [teamId, canManageInvites]);

  const copyText = async (text: string, successMessage: string) => {
    try {
      if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
      await navigator.clipboard.writeText(text);
      toast.push("success", successMessage);
    } catch {
      toast.push("error", "Could not copy automatically — select the text and copy it.");
    }
  };

  const createTeamCode = async () => {
    if (!teamId) return;
    setCodeBusy("create");
    setCodeNotice(null);
    try {
      const result = await api<{ code: string; team_id: string }>(`/api/teams/${teamId}/team-code`, {
        method: "POST",
      });
      setRevealedCode(result.code);
      setTeamCode({ active: true, status: "pending" });
      toast.push("success", "New team code created — copy it now, it won't be shown again");
    } catch (err) {
      toast.push("error", err instanceof Error ? err.message : "Could not create a team code");
    } finally {
      setCodeBusy(null);
    }
  };

  const revokeTeamCode = async () => {
    if (!teamId) return;
    setCodeBusy("revoke");
    try {
      await api(`/api/teams/${teamId}/team-code/revoke`, { method: "POST" });
      setRevealedCode(null);
      setTeamCode({ active: false, status: "revoked" });
      setCodeNotice(null);
      setConfirmRevoke(false);
      toast.push("success", "Team code revoked");
    } catch (err) {
      toast.push("error", err instanceof Error ? err.message : "Could not revoke the team code");
    } finally {
      setCodeBusy(null);
    }
  };

  const joinLink = revealedCode
    ? `${window.location.origin}/join?code=${encodeURIComponent(revealedCode)}`
    : `${window.location.origin}/join?code=`;
  const inviteMessage = revealedCode
    ? `Join our team on ProjectHandoff: ${joinLink} — code: ${revealedCode}`
    : "";

  const copyJoinLink = async () => {
    if (revealedCode) {
      await copyText(joinLink, "Join link copied");
      return;
    }
    await copyText(`${window.location.origin}/join?code=`, "Link copied without the code");
    setCodeNotice(
      "Copied without the code: add the team code to the end of the link before sharing. Create a new code for a ready-to-share link.",
    );
  };

  const saveName = async (event: React.FormEvent) => {
    event.preventDefault();
    setSavingName(true);
    try {
      await api("/api/auth/me", { method: "PATCH", body: { name } });
      await refresh();
      toast.push("success", "Profile updated");
    } catch (err) {
      toast.push("error", err instanceof Error ? err.message : "Update failed");
    } finally {
      setSavingName(false);
    }
  };

  const changePassword = async (event: React.FormEvent) => {
    event.preventDefault();
    setSavingPassword(true);
    try {
      await api("/api/auth/password", { method: "POST", body: { current_password: currentPassword, new_password: newPassword } });
      setCurrentPassword("");
      setNewPassword("");
      toast.push("success", "Password changed");
    } catch (err) {
      toast.push("error", err instanceof Error ? err.message : "Password change failed");
    } finally {
      setSavingPassword(false);
    }
  };

  const acceptInviteCode = async (event: React.FormEvent) => {
    event.preventDefault();
    const value = inviteCode.trim();
    if (!value) return;
    setJoiningByCode(true);
    setCodeError(null);
    try {
      await api("/api/auth/invitations/accept", {
        method: "POST",
        body: { invite_token: value.toUpperCase() },
      });
      await refresh();
      setInviteCode("");
      toast.push("success", "Invite code accepted");
    } catch (err) {
      setCodeError(err instanceof Error ? err.message : "Could not use that code");
    } finally {
      setJoiningByCode(false);
    }
  };

  const authorizeDrive = async () => {
    setAuthorizing(true);
    try {
      const { authorize_url: url } = await api<{ authorize_url: string }>("/api/drive/oauth/start?frontend_redirect=/settings");
      window.location.href = url;
    } catch (err) {
      toast.push("error", err instanceof Error ? err.message : "Could not start authorization");
      setAuthorizing(false);
    }
  };

  const downloadExport = async () => {
    setExporting(true);
    try {
      await downloadTeamExport(exportTable);
      toast.push("success", `Downloaded ${exportTable}.csv`);
    } catch (err) {
      toast.push("error", err instanceof Error ? err.message : "Export failed");
    } finally {
      setExporting(false);
    }
  };

  const resetAccount = async (event: React.FormEvent) => {
    event.preventDefault();
    setResetting(true);
    try {
      await api("/api/auth/account/reset", {
        method: "POST",
        body: { email: resetEmail.trim(), confirm: true },
      });
      setResetOpen(false);
      await refresh();
      toast.push("success", "Account reset — you can start a new team");
      navigate("/team");
    } catch (err) {
      toast.push("error", err instanceof Error ? err.message : "Account reset failed");
    } finally {
      setResetting(false);
    }
  };

  const isDriveMode = drive?.storage_mode === "drive";
  const isSupabaseMode = drive?.storage_mode === "supabase";

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title="Settings" subtitle="Your profile, appearance and system status" />

      {/* Profile */}
      <Card className="mb-6">
        <CardHeader title="Profile" />
        <form onSubmit={saveName} className="space-y-4 p-5">
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Display name">
              <Input required value={name} onChange={(e) => setName(e.target.value)} />
            </Field>
            <Field label="Email">
              <Input value={user?.email ?? ""} disabled aria-disabled />
            </Field>
            <Field label="Team role">
              <Input value={user?.role ?? ""} disabled aria-disabled />
            </Field>
          </div>
          <div className="flex justify-end">
            <Button type="submit" loading={savingName}>
              Save profile
            </Button>
          </div>
        </form>
      </Card>

      {/* Invite code — works while signed in and for returning volunteers */}
      <Card className="editorial-accent mb-6">
        <CardHeader title="Use an invite code" />
        <form onSubmit={acceptInviteCode} className="space-y-3 p-5">
          <p className="text-sm leading-relaxed text-stone-600 dark:text-stone-300">
            Have a code from an organizer? Enter it to join that team without a new invitation link.
          </p>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input
              required
              value={inviteCode}
              onChange={(e) => setInviteCode(e.target.value.toUpperCase())}
              placeholder="e.g. K7Q2M4TD"
              autoCapitalize="characters"
              spellCheck={false}
              aria-label="Team invite code"
              className="font-mono uppercase tracking-[0.18em]"
            />
            <Button type="submit" loading={joiningByCode} variant="secondary" className="shrink-0">
              <Ticket className="h-4 w-4" aria-hidden /> Use code
            </Button>
          </div>
          {codeError && <ErrorNote message={codeError} />}
        </form>
      </Card>

      {/* Invite people — one reusable code, revealed only once */}
      <Card className="mb-6">
        <CardHeader title="Invite people" />
        <div className="space-y-4 p-5">
          <p className="text-sm leading-relaxed text-stone-600 dark:text-stone-300">
            Share one code with volunteers. They open the join link, enter the code, and join this team — no email
            invitation needed. Volunteers land on their own work as soon as they sign in.
          </p>

          {!canManageInvites ? (
            <div className="flex items-start gap-2.5 rounded-lg border border-stone-200 bg-stone-50 px-3.5 py-3 dark:border-stone-800 dark:bg-stone-900/60">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-stone-400" aria-hidden />
              <p className="text-sm leading-relaxed text-stone-600 dark:text-stone-300">
                Only a team owner or admin can create a code. Ask one of them for the current code or a join link.
              </p>
            </div>
          ) : teamCodeLoading ? (
            <p className="text-sm text-stone-500 dark:text-stone-400">Checking the team code…</p>
          ) : revealedCode ? (
            <div className="space-y-3 rounded-xl border border-brand-200 bg-brand-50/60 p-4 dark:border-brand-800/70 dark:bg-brand-500/10">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-brand-700 dark:text-brand-300">
                Team code — shown once
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <code className="rounded-lg border border-brand-200 bg-white px-3 py-1.5 font-mono text-lg tracking-[0.2em] text-stone-900 dark:border-brand-800 dark:bg-stone-900 dark:text-stone-50">
                  {revealedCode}
                </code>
                <Button variant="secondary" onClick={() => void copyText(revealedCode, "Team code copied")}>
                  <Copy className="h-4 w-4" aria-hidden /> Copy code
                </Button>
              </div>
              <p className="break-all text-xs text-stone-500 dark:text-stone-400">
                Join link: <span className="font-mono">{joinLink}</span>
              </p>
              <p className="select-all break-words rounded-lg border border-brand-200/70 bg-white/80 px-3 py-2 text-xs leading-relaxed text-stone-600 dark:border-brand-800/60 dark:bg-stone-900/60 dark:text-stone-300">
                {inviteMessage}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button onClick={() => void copyText(inviteMessage, "Invite message copied")}>
                  <Copy className="h-4 w-4" aria-hidden /> Copy invite message
                </Button>
                <Button variant="secondary" onClick={() => void copyJoinLink()}>
                  <Link2 className="h-4 w-4" aria-hidden /> Copy join link
                </Button>
                <Button variant="secondary" onClick={() => void createTeamCode()} loading={codeBusy === "create"}>
                  <RefreshCw className="h-4 w-4" aria-hidden /> Create a new code
                </Button>
                <Button variant="danger" onClick={() => setConfirmRevoke(true)}>
                  Revoke
                </Button>
              </div>
              <p className="text-xs leading-relaxed text-stone-500 dark:text-stone-400">
                Anyone with this code can join. Creating a new code stops the old one immediately.
              </p>
            </div>
          ) : teamCode?.active ? (
            <div className="space-y-3 rounded-xl border border-stone-200 bg-stone-50 px-4 py-3.5 dark:border-stone-800 dark:bg-stone-900/60">
              <p className="flex items-start gap-2 text-sm leading-relaxed text-stone-700 dark:text-stone-300">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-stone-400" aria-hidden />
                A team code is active. For security it is hidden now — it was only shown once, when it was created.
              </p>
              <div className="flex flex-wrap gap-2">
                <Button onClick={() => void createTeamCode()} loading={codeBusy === "create"}>
                  <RefreshCw className="h-4 w-4" aria-hidden /> Create a new code
                </Button>
                <Button variant="secondary" onClick={() => void copyJoinLink()}>
                  <Link2 className="h-4 w-4" aria-hidden /> Copy join link
                </Button>
                <Button variant="danger" onClick={() => setConfirmRevoke(true)}>
                  Revoke
                </Button>
              </div>
              {codeNotice && <p className="text-xs leading-relaxed text-stone-500 dark:text-stone-400">{codeNotice}</p>}
            </div>
          ) : (
            <div className="space-y-3">
              <p className="text-sm text-stone-600 dark:text-stone-300">
                {teamCode?.status === "revoked"
                  ? "No active team code — the previous code was revoked."
                  : "No active team code yet."}
              </p>
              <Button onClick={() => void createTeamCode()} loading={codeBusy === "create"}>
                <UserPlus className="h-4 w-4" aria-hidden /> Create a team code
              </Button>
            </div>
          )}

          <details className="group border-t border-stone-200/80 pt-3 dark:border-stone-800/80">
            <summary className="flex cursor-pointer list-none items-center gap-2 text-xs font-medium text-stone-600 transition hover:text-brand-700 dark:text-stone-300 dark:hover:text-brand-300 [&::-webkit-details-marker]:hidden">
              <BookOpen className="h-3.5 w-3.5" aria-hidden />
              What do these roles mean?
              <ChevronDown className="ml-auto h-3.5 w-3.5 transition group-open:rotate-180" aria-hidden />
            </summary>
            <div className="mt-3 space-y-2">
              {ROLE_HELP.map(({ role, text }) => (
                <div key={role} className="flex items-start gap-2.5 rounded-lg px-2.5 py-2">
                  <span className="mt-0.5 inline-flex shrink-0 items-center rounded-full bg-stone-100 px-2 py-0.5 text-[11px] font-semibold capitalize text-stone-600 dark:bg-stone-800 dark:text-stone-300">
                    {role}
                  </span>
                  <p className="text-xs leading-relaxed text-stone-600 dark:text-stone-300">{text}</p>
                </div>
              ))}
            </div>
          </details>
        </div>
      </Card>

      {/* Password */}
      <Card className="mb-6">
        <CardHeader title="Password" />
        <form onSubmit={changePassword} className="space-y-4 p-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Current password">
              <Input type="password" required autoComplete="current-password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} />
            </Field>
            <Field label="New password" hint="At least 8 characters.">
              <Input type="password" required minLength={8} autoComplete="new-password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} />
            </Field>
          </div>
          <div className="flex justify-end">
            <Button type="submit" loading={savingPassword} variant="secondary">
              <KeyRound className="h-4 w-4" aria-hidden /> Change password
            </Button>
          </div>
        </form>
      </Card>

      {/* Appearance */}
      <Card className="mb-6">
        <CardHeader title="Appearance" />
        <div className="flex flex-col items-start gap-3 p-5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <Monitor className="h-4 w-4 shrink-0 text-stone-400" aria-hidden />
            <div>
              <p className="text-sm font-medium text-stone-900 dark:text-stone-100">Theme</p>
              <p className="text-xs text-stone-500">Currently using {theme} mode.</p>
            </div>
          </div>
          <Button variant="secondary" onClick={toggle} className="w-full sm:w-auto">
            Switch to {theme === "dark" ? "light" : "dark"}
          </Button>
        </div>
      </Card>

      {/* Storage & sync */}
      <Card className="mb-6">
        <CardHeader title="Storage & synchronization" />
        <div className="p-5">
          {driveLoading ? (
            <p className="text-sm text-stone-500">Checking storage status…</p>
          ) : (
            <div className="space-y-4">
              <div className="grid gap-3 rounded-lg border border-stone-200 px-3.5 py-3 dark:border-stone-800 sm:grid-cols-2">
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-stone-500">Data mode</p>
                  <p className="mt-0.5 text-sm font-medium text-stone-900 dark:text-stone-100">
                    {isDriveMode ? "Google Drive" : isSupabaseMode ? "Supabase (Postgres)" : "Local development storage"}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-stone-500">Last synced</p>
                  <p className="mt-0.5 text-sm font-medium text-stone-900 dark:text-stone-100">
                    {lastSyncedAt ? formatTime(lastSyncedAt) : "Not synced yet"}
                  </p>
                </div>
              </div>
              <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-start gap-3">
                  {isDriveMode || isSupabaseMode ? <Cloud className="mt-0.5 h-4 w-4 shrink-0 text-stone-400" aria-hidden /> : <HardDrive className="mt-0.5 h-4 w-4 shrink-0 text-stone-400" aria-hidden />}
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-stone-900 dark:text-stone-100">
                      {isDriveMode
                        ? "Google Drive (connected team folder)"
                        : isSupabaseMode
                          ? "Supabase data + Drive files"
                          : "Local development storage"}
                    </p>
                    <p className="break-words text-xs text-stone-500">{drive?.message ?? "Each team's CSV tables and uploads live in that team's own Drive folder."}</p>
                  </div>
                </div>
                {isDriveMode && (
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-stone-600 dark:text-stone-400">
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${drive?.authorized ? "bg-emerald-500" : "bg-red-500"}`}
                      aria-hidden
                    />
                    {drive?.authorized ? "Connected" : "Not connected"}
                  </span>
                )}
              </div>

              {isSupabaseMode && (
                <div className="flex items-start gap-2.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-3 dark:border-emerald-800 dark:bg-emerald-950/50">
                  <Cloud className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden />
                  <p className="text-sm text-emerald-900 dark:text-emerald-200">
                    Team data lives in Supabase Postgres and is saved on every action. Google Drive stores only
                    uploaded files, per team.{" "}
                    <Link to="/team" className="font-medium underline underline-offset-2">
                      Manage the team’s Drive folder
                    </Link>
                    .
                  </p>
                </div>
              )}

              {!isDriveMode && !isSupabaseMode && (
                <div className="flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-3 dark:border-amber-800 dark:bg-amber-950/60">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" aria-hidden />
                  <p className="text-sm text-amber-900 dark:text-amber-200">
                    This backend is running in explicit local development mode. Data is stored on this machine only —
                    it is NOT synchronized through Google Drive. Production use requires PH_STORAGE_MODE=supabase
                    (data in Postgres) with Drive (or local storage) for files.
                  </p>
                </div>
              )}

              {isDriveMode && (
                <AdminOnly>
                  <div className="flex flex-col items-start gap-3 rounded-lg border border-stone-200 px-3.5 py-3 dark:border-stone-800 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0 text-sm">
                    <p className="font-medium text-stone-900 dark:text-stone-100">
                      Drive authorization: {drive?.authorized ? "connected" : "not connected"}
                    </p>
                    <p className="break-words text-xs text-stone-500">
                      {drive?.authorized ? `Authorized as ${drive.account ?? "Google account"}` : "The team owner connects Drive from the Team page."}{" "}
                      <Link to="/team" className="font-medium text-stone-700 underline underline-offset-2 dark:text-stone-300">
                        Manage team folder
                      </Link>
                    </p>
                  </div>
                  {!drive?.authorized && (
                    <Button onClick={() => void authorizeDrive()} loading={authorizing} className="w-full sm:w-auto">
                      <RefreshCw className="h-4 w-4" aria-hidden /> Authorize Google Drive
                    </Button>
                  )}
                  </div>
                </AdminOnly>
              )}

              <div className="space-y-1.5 rounded-lg border border-stone-200 px-3.5 py-3 text-xs text-stone-500 dark:border-stone-800">
                <p>RefreshCw-style sync: the app polls the server every 10–15 seconds, refreshes immediately after your actions, and shows the last sync time in the top bar. A hosted backend must stay reachable for live updates.</p>
                <p>CSV exports below are read-only snapshots of the team’s current data — downloading one never modifies anything.</p>
              </div>
            </div>
          )}
        </div>
      </Card>

      {/* Data export — visible to every team member */}
      {user?.team_id && (
        <Card className="mb-6">
          <CardHeader title="Download your team data" />
          <div className="space-y-3 p-5">
            <p className="text-sm leading-relaxed text-stone-600 dark:text-stone-300">
              CSV export of the team’s current data. Exports are read-only snapshots: downloading one never changes
              anything, and remains available after an event is completed.
            </p>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
              <div className="w-full sm:max-w-xs">
                <Field label="Table">
                  <Select value={exportTable} onChange={(e) => setExportTable(e.target.value)}>
                    {EXPORT_TABLES.map((table) => (
                      <option key={table.value} value={table.value}>
                        {table.label}
                      </option>
                    ))}
                  </Select>
                </Field>
              </div>
              <Button
                variant="secondary"
                onClick={() => void downloadExport()}
                loading={exporting}
                className="w-full sm:w-auto"
              >
                <Download className="h-4 w-4" aria-hidden /> Download CSV
              </Button>
            </div>
          </div>
        </Card>
      )}

      {/* Reset account */}
      <Card className="mb-6">
        <CardHeader title="Reset account" />
        <div className="flex flex-col items-start gap-3 p-5 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <p className="text-sm font-medium text-stone-900 dark:text-stone-100">Start over with a clean account</p>
            <p className="mt-1 text-xs text-stone-500">
              Detach this account from every team. History is kept, but you lose access to those teams until invited
              back. As the last overseer of an active team, complete that event first.
            </p>
          </div>
          <Button
            variant="danger"
            className="w-full sm:w-auto"
            onClick={() => {
              setResetEmail(user?.email ?? "");
              setResetOpen(true);
            }}
          >
            <AlertTriangle className="h-4 w-4" aria-hidden /> Reset account
          </Button>
        </div>
      </Card>

      {/* Session */}
      <Card>
        <CardHeader title="Session" />
        <div className="flex flex-col items-start gap-3 p-5 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <p className="break-words text-sm font-medium text-stone-900 dark:text-stone-100">Signed in as {user?.email}</p>
            <p className="text-xs text-stone-500">
              Last synchronized with the server at {lastSyncedAt ? formatTime(lastSyncedAt) : "not yet"}
            </p>
          </div>
          <Button variant="secondary" onClick={() => { window.location.href = "/login"; }} className="w-full sm:w-auto">
            <LogOut className="h-4 w-4" aria-hidden /> Sign out of this browser
          </Button>
        </div>
      </Card>

      <footer className="mt-8 border-t border-stone-200 pt-6 text-center text-xs leading-relaxed text-stone-500 dark:border-stone-800 dark:text-stone-400">
        <p>
          Made by{" "}
          <a
            href="https://github.com/jagratdevx"
            target="_blank"
            rel="noreferrer"
            className="font-medium underline underline-offset-2 hover:text-stone-900 dark:hover:text-stone-100"
          >
            Jagrat
          </a>{" "}
          and{" "}
          <a
            href="https://github.com/nilabh-code"
            target="_blank"
            rel="noreferrer"
            className="font-medium underline underline-offset-2 hover:text-stone-900 dark:hover:text-stone-100"
          >
            Nilabh
          </a>{" "}
          <span>(Captains, Cyber and Tech Council — 2027–28)</span>
        </p>
        <p className="mt-1">DAV Public School, Sector - 49, Gurugram</p>
        <p className="mt-1">using Claude Fable 5</p>
      </footer>

      <ConfirmDialog
        open={confirmRevoke}
        onClose={() => setConfirmRevoke(false)}
        onConfirm={() => void revokeTeamCode()}
        title="Revoke team code"
        message="Anyone using the current code will no longer be able to join. You can create a new code at any time."
        confirmLabel="Revoke code"
        loading={codeBusy === "revoke"}
      />

      <Modal open={resetOpen} onClose={() => setResetOpen(false)} title="Confirm account reset">
        <form onSubmit={resetAccount} className="space-y-4">
          <p className="text-sm text-stone-600 dark:text-stone-300">
            This removes you from all teams. Your name and sign-in stay, but you will need a new invitation to rejoin an
            event. Type your account email to confirm.
          </p>
          <Field label="Account email">
            <Input required type="email" value={resetEmail} onChange={(e) => setResetEmail(e.target.value)} />
          </Field>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setResetOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="danger" loading={resetting}>
              Reset account
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
