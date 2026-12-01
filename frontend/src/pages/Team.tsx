import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { Archive, Award, Check, Cloud, Copy, ExternalLink, FolderOpen, KeyRound, Link2, RefreshCw, Send, Share2, Trash2, UserPlus } from "lucide-react";
import { api, ApiError } from "../api/client";
import type { CreditEntry, CreditsDashboard, Invitation, Team, TeamCodeStatus, TeamDriveStatus, User } from "../api/types";
import { useResource } from "../hooks/useResource";
import { useReadOnly } from "../hooks/useReadOnly";
import { AdminOnly } from "../components/AdminOnly";
import { useAuth } from "../state/AuthContext";
import { useToast } from "../state/ToastContext";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  ConfirmDialog,
  Field,
  Input,
  Modal,
  PageHeader,
  Select,
  SkeletonList,
  Tabs,
  Textarea,
} from "../components/ui";
import { formatDate } from "../lib/format";

type TeamTab = "members" | "departments" | "invitations";

const DRIVE_SETUP_HELP =
  "One-time, free (~10 minutes): console.cloud.google.com → create a project → enable the Google Drive API → OAuth consent screen (External, add yourself as test user) → Credentials → OAuth client ID → Web application. Paste the redirect URI below as an Authorized redirect URI, then copy the client ID and secret here.";

const EMPTY_CREDITS: CreditsDashboard = {
  me: { user_id: "", name: "", points: 0, rank: 0 },
  team: [],
  departments: [],
};

export function TeamPage() {
  const { user, refresh, canCreateTeam, completeTeam } = useAuth();
  const toast = useToast();
  const readOnly = useReadOnly();

  const { data, loading, reload } = useResource<{ team: Team | null; members: User[] }>(
    () => api("/api/teams/mine"),
    [],
    20000,
  );

  const team = data?.team ?? null;
  const isAdmin = ["owner", "admin", "council", "teacher"].includes(user?.role ?? "");
  const useInvites = !!team && isAdmin;

  const { data: invitations, reload: reloadInvites } = useResource<Invitation[]>(
    () => (team ? api(`/api/teams/${team.team_id}/invitations`) : Promise.resolve([])),
    [team?.team_id],
    0,
  );

  const { data: codeStatus, reload: reloadCodeStatus } = useResource<TeamCodeStatus>(
    () => (team ? api(`/api/teams/${team.team_id}/team-code`) : Promise.resolve({ active: false, status: "none" })),
    [team?.team_id],
    0,
  );

  const { data: credits, reload: reloadCredits } = useResource<CreditsDashboard>(
    () => (team ? api("/api/dashboard/credits") : Promise.resolve(EMPTY_CREDITS)),
    [team?.team_id],
    30000,
  );

  const { data: driveStatus, loading: driveLoading, reload: reloadDriveStatus } = useResource<TeamDriveStatus>(
    () => (team ? api(`/api/teams/${team.team_id}/drive/status`) : Promise.resolve({
      storage_mode: "local", client_configured: false, connected: false, account: null, folder: null,
    })),
    [team?.team_id],
    0,
  );


  const [teamTab, setTeamTab] = useState<TeamTab>("members");

  // One-time OAuth return from Google (?drive=connected|error&reason=…)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("drive") === "connected") {
      toast.push("success", "Google Drive connected — now paste your team folder link to finish");
      reloadDriveStatus();
    } else if (params.get("drive") === "error") {
      const reason = params.get("reason");
      toast.push("error", reason === "denied"
        ? "Google authorization was cancelled — click Connect again to retry"
        : "Google authorization failed — please try again from the team page");
    }
    if (params.has("drive")) {
      params.delete("drive");
      params.delete("reason");
      const clean = params.toString();
      window.history.replaceState({}, "", `${window.location.pathname}${clean ? `?${clean}` : ""}`);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const [teamForm, setTeamForm] = useState({ name: "", description: "", drive_client_id: "", drive_client_secret: "" });
  const [redirectUri, setRedirectUri] = useState("");
  const [storageMode, setStorageMode] = useState<string>("");
  const [driveConnectOpen, setDriveConnectOpen] = useState(false);
  const [driveConnectForm, setDriveConnectForm] = useState({ client_id: "", client_secret: "" });
  const [connectingDrive, setConnectingDrive] = useState(false);
  const [repairingDrive, setRepairingDrive] = useState(false);
  useEffect(() => {
    api<{ redirect_uri: string }>("/api/teams/drive/oauth/defaults")
      .then((d) => setRedirectUri(d.redirect_uri))
      .catch(() => {});
    // Supabase deployments store data in Postgres, so Drive is only needed for
    // file uploads and can be connected at creation or later.
    api<{ storage_mode?: string }>("/api/setup/status", { skipAuth: true })
      .then((d) => setStorageMode(d.storage_mode ?? ""))
      .catch(() => {});
  }, []);
  const driveOptional = storageMode === "supabase";

  const [editOpen, setEditOpen] = useState(false);
  const [editForm, setEditForm] = useState({ name: "", description: "" });
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteForm, setInviteForm] = useState({ email: "", role: "member" });
  const [lastInvite, setLastInvite] = useState<Invitation | null>(null);
  const [copied, setCopied] = useState(false);
  const [removeConfirm, setRemoveConfirm] = useState<User | null>(null);
  const [saving, setSaving] = useState(false);
  const [folderOpen, setFolderOpen] = useState(false);
  const [folderForm, setFolderForm] = useState({ drive_folder_url: "" });
  const [linking, setLinking] = useState(false);
  const [completeOpen, setCompleteOpen] = useState(false);
  const [forceOpen, setForceOpen] = useState(false);
  const [completing, setCompleting] = useState(false);
  const [codeOpen, setCodeOpen] = useState(false);
  const [generatedCode, setGeneratedCode] = useState("");
  const [codeCopied, setCodeCopied] = useState(false);
  const [codeBusy, setCodeBusy] = useState(false);
  const [codeRevokeOpen, setCodeRevokeOpen] = useState(false);
  const [awardTarget, setAwardTarget] = useState<CreditEntry | null>(null);
  const [awardForm, setAwardForm] = useState({ points: "10", reason: "" });
  const [awarding, setAwarding] = useState(false);


  // ------------------------------------------------------------------ create team
  const createEvent = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    try {
      const created = await api<Team & { authorize_url?: string; next_step?: string }>("/api/teams", {
        method: "POST",
        body: teamForm,
      });
      if (created.authorize_url) {
        // One-time Google consent for the team owner — members never see this.
        await refresh();
        toast.push("success", "Team created — taking you to Google to connect your Drive…");
        window.location.href = created.authorize_url;
        return;
      }
      toast.push("success", "Team created");
      await refresh();
      void reload();
    } catch (err) {
      toast.push("error", err instanceof Error ? err.message : "Failed to create team");
    } finally {
      setSaving(false);
    }
  };

  const renderCreateForm = (title: string, subtitle: string) => (
    <div>
      <PageHeader title={title} subtitle={subtitle} />
      {loading ? (
        <SkeletonList rows={2} />
      ) : (
        <Card className="mx-auto max-w-md p-6">
          <form onSubmit={(event) => void createEvent(event)} className="space-y-4">
            <Field label="Team name">
              <Input required value={teamForm.name} onChange={(e) => setTeamForm({ ...teamForm, name: e.target.value })} placeholder="Robotics Club" />
            </Field>
            <Field label="Description">
              <Textarea value={teamForm.description} onChange={(e) => setTeamForm({ ...teamForm, description: e.target.value })} placeholder="What does this team do?" />
            </Field>
            <div className="rounded-lg border border-brand-200 bg-brand-50/60 p-3.5 dark:border-brand-900 dark:bg-brand-950/40">
              <p className="mb-1 text-sm font-medium text-brand-900 dark:text-brand-200">
                {driveOptional
                  ? "Optional: connect Google Drive for team files"
                  : "Connect your Google Drive — all team files live in a folder you own"}
              </p>
              {driveOptional && (
                <p className="mb-3 text-xs leading-relaxed text-brand-800/80 dark:text-brand-200/80">
                  Your team’s tasks and data already work without this. Drive only stores uploaded files, and you can
                  connect it later from this page. Add an OAuth client below to connect now.
                </p>
              )}
              <div className="space-y-3">
                <Field label={driveOptional ? "Google OAuth client ID (optional)" : "Google OAuth client ID"}>
                  <Input
                    required={!driveOptional}
                    value={teamForm.drive_client_id}
                    onChange={(e) => setTeamForm({ ...teamForm, drive_client_id: e.target.value })}
                    placeholder="1234….apps.googleusercontent.com"
                  />
                </Field>
                <Field label={driveOptional ? "Google OAuth client secret (optional)" : "Google OAuth client secret"}>
                  <Input
                    required={!driveOptional}
                    type="password"
                    value={teamForm.drive_client_secret}
                    onChange={(e) => setTeamForm({ ...teamForm, drive_client_secret: e.target.value })}
                    placeholder="GOCSPX-…"
                  />
                </Field>
                <div className="text-xs text-stone-600 dark:text-stone-400">
                  <p className="font-medium">Add this redirect URI in your Google Cloud console:</p>
                  <code className="mt-1 block break-all rounded bg-stone-100 px-2 py-1 font-mono text-[11px] dark:bg-stone-800">
                    {redirectUri || "loading…"}
                  </code>
                </div>
                <details className="text-xs text-stone-600 dark:text-stone-400">
                  <summary className="cursor-pointer font-medium">How do I get these? (one-time, ~10 min, free)</summary>
                  <p className="mt-2 leading-relaxed">{DRIVE_SETUP_HELP}</p>
                </details>
              </div>
            </div>
            <Button type="submit" loading={saving} className="w-full">
              <UserPlus className="h-4 w-4" aria-hidden /> {driveOptional ? "Create team" : "Create team & connect Drive"}
            </Button>
            <p className="text-center text-xs text-stone-500">
              {driveOptional
                ? "You can connect or change Drive at any time from this page."
                : "Members never need a Google account for this — only you, once."}{" "}
              Have an invite link instead? Open it and register there.
            </p>
          </form>
        </Card>
      )}
    </div>
  );

  const completeEvent = async (force = false) => {
    if (!team) return;
    setCompleting(true);
    try {
      await completeTeam(team.team_id, force);
      toast.push("success", "Event completed — its history is preserved in memories");
      setCompleteOpen(false);
      setForceOpen(false);
      void reload();
    } catch (err) {
      if (err instanceof ApiError && err.status === 502 && !force) {
        setCompleteOpen(false);
        setForceOpen(true);
      } else {
        toast.push("error", err instanceof Error ? err.message : "Could not complete the event");
      }
    } finally {
      setCompleting(false);
    }
  };

  if (!team) {
    return renderCreateForm("Team", "Create a team to unlock projects, tasks and handovers");
  }

  // Completed events are archived and read-only. Offer a fresh event instead.
  if (readOnly) {
    return (
      <div>
        <div className="mb-6 flex flex-wrap items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200">
          <Archive className="h-4 w-4 shrink-0" aria-hidden />
          <p className="min-w-0 flex-1">
            <strong className="font-semibold">{team.name}</strong> is complete and archived. This team is read-only —
            its history remains available in memories.
          </p>
          <Link to="/memories" className="font-medium underline underline-offset-2 hover:no-underline">
            Browse memories
          </Link>
        </div>
        {canCreateTeam ? (
          renderCreateForm("Start a new event", "Create a new team to keep working — your archived event stays safe.")
        ) : (
          <Card className="mx-auto max-w-md p-6 text-sm text-stone-600 dark:text-stone-300">
            You cannot create another team while you belong to an active one. Switch teams from the sidebar, or browse your memories.
          </Card>
        )}
      </div>
    );
  }

  const canComplete = user?.role === "owner" || user?.role === "teacher";
  const members = data?.members ?? [];
  const drive = driveStatus ?? null;
  const needsFolderLink =
    isAdmin && !!drive && !team.drive_folder_id;

  const linkFolder = async (event: React.FormEvent) => {
    event.preventDefault();
    setLinking(true);
    try {
      await api(`/api/teams/${team.team_id}/drive/folder`, { method: "POST", body: folderForm });
      toast.push("success", "Drive folder linked — everything the team stores now lives there");
      setFolderOpen(false);
      setFolderForm({ drive_folder_url: "" });
      await refresh();
      void reload();
      reloadDriveStatus();
    } catch (err) {
      toast.push("error", err instanceof Error ? err.message : "Linking failed");
    } finally {
      setLinking(false);
    }
  };

  const reconnectDrive = async () => {
    try {
      const result = await api<{ authorize_url: string }>(`/api/teams/${team.team_id}/drive/reconnect`, { method: "POST" });
      window.location.href = result.authorize_url;
    } catch (err) {
      toast.push("error", err instanceof Error ? err.message : "Reconnect failed");
    }
  };

  /** First-time Drive connection for a team created without one (Supabase mode). */
  const connectDrive = async (event: React.FormEvent) => {    event.preventDefault();
    setConnectingDrive(true);
    try {
      await api(`/api/teams/${team.team_id}/drive/connect`, {
        method: "POST",
        body: {
          client_id: driveConnectForm.client_id,
          client_secret: driveConnectForm.client_secret,
          redirect_uri: redirectUri,
        },
      });
      const result = await api<{ authorize_url: string }>(`/api/teams/${team.team_id}/drive/reconnect`, { method: "POST" });
      window.location.href = result.authorize_url;
    } catch (err) {
      toast.push("error", err instanceof Error ? err.message : "Could not start the Drive connection");
    } finally {
      setConnectingDrive(false);
    }
  };

  /** Re-point already-uploaded files at the linked folder (safe to repeat). */
  const repairDrive = async () => {
    setRepairingDrive(true);
    try {
      await api(`/api/teams/${team.team_id}/drive/repair`, { method: "POST" });
      toast.push("success", "Moved the team's files into its Drive folder");
      void reload();
      reloadDriveStatus();
    } catch (err) {
      toast.push("error", err instanceof Error ? err.message : "Could not move the files");
    } finally {
      setRepairingDrive(false);
    }
  };

  const saveTeamEdit = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    try {
      await api(`/api/teams/${team.team_id}`, { method: "PATCH", body: editForm });
      toast.push("success", "Team updated");
      setEditOpen(false);
      await refresh();
      void reload();
    } catch (err) {
      toast.push("error", err instanceof Error ? err.message : "Update failed");
    } finally {
      setSaving(false);
    }
  };

  const sendInvite = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    try {
      const invitation = await api<Invitation>(`/api/teams/${team.team_id}/invitations`, {
        method: "POST",
        body: inviteForm,
      });
      toast.push("success", "Invitation created — share the link");
      setLastInvite(invitation);
      setInviteOpen(false);
      setInviteForm({ email: "", role: "member" });
      void reloadInvites();
    } catch (err) {
      toast.push("error", err instanceof Error ? err.message : "Failed to create invitation");
    } finally {
      setSaving(false);
    }
  };

  const revokeInvite = async (invitation: Invitation) => {
    try {
      await api(`/api/teams/${team.team_id}/invitations/${invitation.invitation_id}/revoke`, { method: "POST" });
      toast.push("success", "Invitation revoked");
      void reloadInvites();
    } catch (err) {
      toast.push("error", err instanceof Error ? err.message : "Revoke failed");
    }
  };

  const createCode = async () => {
    if (!team) return;
    setCodeBusy(true);
    try {
      const result = await api<{ code: string }>(`/api/teams/${team.team_id}/team-code`, { method: "POST" });
      setGeneratedCode(result.code);
      setCodeCopied(false);
      setCodeOpen(true);
      toast.push("success", codeStatus?.active ? "Code rotated — the old code no longer works" : "Team code created");
      void reloadCodeStatus();
    } catch (err) {
      toast.push("error", err instanceof Error ? err.message : "Could not create the team code");
    } finally {
      setCodeBusy(false);
    }
  };

  const copyCode = async () => {
    try {
      await navigator.clipboard.writeText(generatedCode);
      setCodeCopied(true);
    } catch {
      toast.push("error", "Copy failed — select and copy the code manually");
    }
  };

  const closeCode = () => {
    setCodeOpen(false);
    setGeneratedCode("");
    setCodeCopied(false);
  };

  const revokeCode = async () => {
    if (!team) return;
    setCodeBusy(true);
    try {
      await api(`/api/teams/${team.team_id}/team-code/revoke`, { method: "POST" });
      setCodeRevokeOpen(false);
      setGeneratedCode("");
      toast.push("success", "Team code revoked");
      void reloadCodeStatus();
    } catch (err) {
      toast.push("error", err instanceof Error ? err.message : "Could not revoke the code");
    } finally {
      setCodeBusy(false);
    }
  };

  const removeMember = async (member: User) => {
    try {
      await api(`/api/teams/${team.team_id}/members/${member.user_id}`, { method: "DELETE" });
      toast.push("success", `${member.name} removed from the team`);
      setRemoveConfirm(null);
      void reload();
    } catch (err) {
      toast.push("error", err instanceof Error ? err.message : "Removal failed");
    }
  };

  const updateRole = async (member: User, role: string) => {
    try {
      await api(`/api/teams/${team.team_id}/members/${member.user_id}`, { method: "PATCH", body: { role } });
      toast.push("success", `${member.name} is now ${role}`);
      void reload();
    } catch (err) {
      toast.push("error", err instanceof Error ? err.message : "Role update failed");
    }
  };

  const awardPoints = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!team || !awardTarget) return;
    const points = Number(awardForm.points);
    if (!Number.isFinite(points) || points === 0) {
      toast.push("error", "Enter a non-zero number of points");
      return;
    }
    setAwarding(true);
    try {
      await api(`/api/teams/${team.team_id}/credits/award`, {
        method: "POST",
        body: { user_id: awardTarget.user_id, points, reason: awardForm.reason.trim() },
      });
      toast.push("success", `${points} points awarded to ${awardTarget.name}`);
      setAwardTarget(null);
      setAwardForm({ points: "10", reason: "" });
      void reloadCredits();
    } catch (err) {
      toast.push("error", err instanceof Error ? err.message : "Could not award points");
    } finally {
      setAwarding(false);
    }
  };

  const shareFolder = async () => {
    try {
      const result = await api<{ shared: number; failed: string[]; members: number }>(
        `/api/teams/${team.team_id}/drive/share`,
        { method: "POST" },
      );
      if (result.failed.length) {
        toast.push("error", `Shared with ${result.shared}/${result.members} — could not grant: ${result.failed.join(", ")}`);
      } else {
        toast.push("success", `Folder shared with all ${result.members} members`);
      }
    } catch (err) {
      toast.push("error", err instanceof Error ? err.message : "Sharing failed");
    }
  };

  return (
    <div>
      <PageHeader
        title={team.name}
        subtitle={team.description || "No description"}
        actions={
          <>
            {canComplete && (
              <Button variant="secondary" onClick={() => setCompleteOpen(true)}>
                Complete event
              </Button>
            )}
            {isAdmin && (
              <AdminOnly>
                <Button
                  variant="secondary"
                  onClick={() => {
                    setEditForm({ name: team.name, description: team.description });
                    setEditOpen(true);
                  }}
                >
                  Edit team
                </Button>
              </AdminOnly>
            )}
          </>
        }
      />

      {/* Google Drive connection — admins manage it, members just see the folder */}
      {driveLoading && !driveStatus && (
        <Card className="mb-6">
          <CardHeader title="Google Drive" />
          <div className="p-5">
            <SkeletonList rows={2} />
          </div>
        </Card>
      )}
      {drive && (drive.storage_mode === "drive" || drive.storage_mode === "supabase") && (
        <Card className="mb-6">
          <CardHeader
            title="Google Drive"
            action={
              isAdmin && (
                <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
                  {!drive.connected && !drive.client_configured && (
                    <Button variant="secondary" className="w-full sm:w-auto" onClick={() => setDriveConnectOpen(true)}>
                      <Cloud className="h-4 w-4" aria-hidden /> Connect Google Drive
                    </Button>
                  )}
                  {drive.connected && (
                    <Button variant="secondary" className="w-full sm:w-auto" onClick={() => { setFolderForm({ drive_folder_url: team.drive_folder_url ?? "" }); setFolderOpen(true); }}>
                      <FolderOpen className="h-4 w-4" aria-hidden /> {team.drive_folder_id ? "Change folder" : "Link folder"}
                    </Button>
                  )}
                  {!drive.connected && drive.client_configured && (
                    <Button variant="secondary" className="w-full sm:w-auto" onClick={() => void reconnectDrive()}>
                      <RefreshCw className="h-4 w-4" aria-hidden /> Reconnect Google
                    </Button>
                  )}
                  {drive.connected && team.drive_folder_id && (
                    <Button variant="secondary" className="w-full sm:w-auto" onClick={() => void shareFolder()}>
                      <Share2 className="h-4 w-4" aria-hidden /> Share with all members
                    </Button>
                  )}
                  {drive.connected && team.drive_folder_id && (
                    <Button variant="secondary" className="w-full sm:w-auto" onClick={() => void repairDrive()} loading={repairingDrive}>
                      <RefreshCw className="h-4 w-4" aria-hidden /> Move files into folder
                    </Button>
                  )}
                </div>
              )
            }
          />
          <div className="space-y-3 px-5 py-4">
            {drive.connected ? (
              <p className="flex items-start gap-2 text-sm text-stone-700 dark:text-stone-300">
                <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" aria-hidden />
                {drive.via_host
                  ? `Running on the organizer's Google Drive${drive.account ? ` (${drive.account})` : ""} — everything syncs automatically. Optionally connect the team's own Drive below.`
                  : `Connected to Google Drive${drive.account ? ` as ${drive.account}` : ""} — you approve this once; the team stays connected.`}
              </p>
            ) : (
              <p className="text-sm text-amber-600 dark:text-amber-400">
                {drive.client_configured
                  ? "Google Drive is not connected yet — reconnect to store the team's files in your own Drive folder."
                  : drive?.storage_mode === "supabase"
                    ? "No Drive folder connected. Tasks and data work normally; connect Drive to store uploaded files in your own Google Drive."
                    : "This team was created without a Google Drive connection (legacy). Data is stored on the app server."}
              </p>
            )}

            {team.drive_folder_id ? (
              <div className="flex flex-wrap items-center gap-3">
                <FolderOpen className="h-5 w-5 shrink-0 text-brand-500" aria-hidden />
                <a
                  href={team.drive_folder_url || `https://drive.google.com/drive/folders/${team.drive_folder_id}`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex min-w-0 items-center gap-1.5 break-words text-sm font-medium text-brand-600 hover:underline dark:text-brand-400"
                >
                  Open the team folder in Google Drive <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden />
                </a>
              </div>
            ) : needsFolderLink ? (
              <form onSubmit={linkFolder} className="flex flex-wrap items-end gap-3">
                <div className="min-w-0 flex-1">
                  <Field label="Team Drive folder">
                    <Input
                      required
                      value={folderForm.drive_folder_url}
                      onChange={(e) => setFolderForm({ drive_folder_url: e.target.value })}
                      placeholder="https://drive.google.com/drive/folders/…"
                    />
                  </Field>
                </div>
                <Button type="submit" loading={linking}>
                  <Link2 className="h-4 w-4" aria-hidden /> Link folder
                </Button>
                {!drive?.connected && (
                  <p className="w-full text-xs leading-relaxed text-stone-500 dark:text-stone-400">
                    You can save the folder now. Authorize Google Drive (button above) before uploading files — the
                    folder is used as soon as access is granted.
                  </p>
                )}
              </form>
            ) : null}

            <p className="text-xs text-stone-500">
              Everything the team stores — uploads, completed work, handover files and the app's data —
              lives in this folder{team.drive_folder_id ? "" : " once linked"}, and every member gets access automatically. Members never need a Google login.
            </p>
          </div>
        </Card>
      )}

      {/* Reusable team code — shown only to event leadership */}
      {isAdmin && (
        <AdminOnly>
          <Card className="editorial-accent mb-6">
            <CardHeader
              title="Team code"
              action={
                <Badge value={codeStatus?.active ? "Active" : "Inactive"} />
              }
            />
            <div className="flex flex-col gap-4 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <p className="text-sm text-stone-700 dark:text-stone-200">
                  One reusable code for volunteers. Share it in person or on a noticeboard — everyone who uses it joins as a member of this team.
                </p>
                <p className="mt-1 text-xs text-stone-500">
                  {codeStatus?.active
                    ? "A code is active. Rotating it retires the old one immediately."
                    : "No active code. Create one to let volunteers join without individual invites."}
                </p>
              </div>
              <div className="flex shrink-0 flex-wrap gap-2">
                <Button onClick={() => void createCode()} loading={codeBusy}>
                  <KeyRound className="h-4 w-4" aria-hidden /> {codeStatus?.active ? "Rotate" : "Create"} code
                </Button>
                {codeStatus?.active && (
                  <Button variant="secondary" onClick={() => setCodeRevokeOpen(true)}>
                    Revoke
                  </Button>
                )}
              </div>
            </div>
          </Card>
        </AdminOnly>
      )}

      {/* Credits standings */}
      <Card className="mb-6">
        <CardHeader
          title="Credits leaderboard"
          action={
            credits?.me?.rank ? (
              <span className="text-xs text-stone-500">You are #{credits.me.rank} with {credits.me.points} pts</span>
            ) : undefined
          }
        />
        <div className="divide-y divide-stone-100 dark:divide-stone-800">
          {(credits?.team ?? []).length === 0 && (
            <p className="px-5 py-6 text-sm text-stone-500">
              No credits yet. Finishing a task earns 10 points; accepting a handover earns 5.
            </p>
          )}
          {(credits?.team ?? []).map((entry) => (
            <div
              key={entry.user_id}
              className={`flex items-center gap-4 px-5 py-3 ${entry.user_id === user?.user_id ? "bg-brand-50/60 dark:bg-brand-500/10" : ""}`}
            >
              <span className="w-7 shrink-0 text-sm font-semibold tabular-nums text-stone-400">{entry.rank}</span>
              <span className="min-w-0 flex-1 truncate text-sm font-medium text-stone-900 dark:text-stone-100">
                {entry.name} {entry.user_id === user?.user_id && <span className="text-xs font-normal text-stone-400">(you)</span>}
              </span>
              <span className="hidden text-xs text-stone-500 sm:block">
                {entry.tasks_completed ?? 0} tasks · {entry.handovers_accepted ?? 0} handovers
              </span>
              <span className="shrink-0 text-sm font-semibold tabular-nums text-stone-800 dark:text-stone-100">{entry.points} pts</span>
              {!readOnly && (
                <AdminOnly>
                  <Button
                    variant="ghost"
                    className="shrink-0 px-2.5 py-1.5 text-xs"
                    onClick={() => {
                      setAwardTarget(entry);
                      setAwardForm({ points: "10", reason: "" });
                    }}
                    aria-label={`Award points to ${entry.name}`}
                  >
                    <Award className="h-3.5 w-3.5" aria-hidden /> Award points
                  </Button>
                </AdminOnly>
              )}
            </div>
          ))}
        </div>
      </Card>

      <div className="mb-4">
        <Tabs<TeamTab>
          tabs={[
            { id: "members", label: "Members", count: members.length },
            ...(useInvites ? [{ id: "invitations" as const, label: "Invitations", count: invitations?.length ?? 0 }] : []),
          ]}
          value={teamTab}
          onChange={setTeamTab}
        />
      </div>

      {teamTab === "members" && (
        <Card className="mb-6">
          <CardHeader
            title={`Members (${members.length})`}
          action={
            isAdmin && (
              <Button variant="secondary" onClick={() => { setLastInvite(null); setInviteOpen(true); }}>
                <Send className="h-4 w-4" aria-hidden /> Invite member
              </Button>
            )
          }
        />
        <div className="divide-y divide-stone-100 dark:divide-stone-800">
          {loading && members.length === 0 && <div className="p-5"><SkeletonList rows={2} /></div>}
          {members.map((member) => (
            <div key={member.user_id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5">
              <div className="min-w-0">
                <p className="text-sm font-medium text-stone-900 dark:text-stone-100">
                  {member.name} {member.user_id === user?.user_id && <span className="text-xs text-stone-400">(you)</span>}
                </p>
                <p className="break-words text-xs text-stone-500">{member.email} · joined {formatDate(member.joined_at)}</p>
              </div>
              <div className="flex items-center gap-2">
                {isAdmin && member.role !== "owner" ? (
                  <Select value={member.role} onChange={(e) => void updateRole(member, e.target.value)} className="w-36" aria-label={`Role of ${member.name}`}>
                    {["admin", "council", "teacher", "coordinator", "member"].map((role) => (
                      <option key={role} value={role}>
                        {role}
                      </option>
                    ))}
                  </Select>
                ) : (
                  <Badge value={member.role} />
                )}
                {isAdmin && member.role !== "owner" && (
                  <Button variant="ghost" className="p-2" onClick={() => setRemoveConfirm(member)} aria-label={`Remove ${member.name}`}>
                    <Trash2 className="h-4 w-4" aria-hidden />
                  </Button>
                )}
              </div>
            </div>
          ))}
        </div>
        </Card>
      )}

      {teamTab === "invitations" && useInvites && (
        <Card>
          <CardHeader
            title="Pending invitations"
            action={
              <Button variant="secondary" onClick={() => { setLastInvite(null); setInviteOpen(true); }}>
                <Link2 className="h-4 w-4" aria-hidden /> New invitation
              </Button>
            }
          />
          {lastInvite && lastInvite.invite_url && (
            <div className="mx-5 mt-4 flex flex-col gap-2 rounded-lg border border-brand-200 bg-brand-50 px-3.5 py-2.5 dark:border-brand-800 dark:bg-brand-950/60 sm:flex-row sm:items-center">
              <p className="min-w-0 flex-1 break-all text-sm text-brand-900 dark:text-brand-200">{lastInvite.invite_url}</p>
              <Button
                variant="secondary"
                className="w-full sm:w-auto"
                onClick={() => {
                  void navigator.clipboard.writeText(lastInvite.invite_url!);
                  setCopied(true);
                  window.setTimeout(() => setCopied(false), 2000);
                }}
              >
                {copied ? <Check className="h-4 w-4" aria-hidden /> : <Copy className="h-4 w-4" aria-hidden />}
                {copied ? "Copied" : "Copy link"}
              </Button>
            </div>
          )}
          <div className="divide-y divide-stone-100 dark:divide-stone-800">
            {(invitations ?? []).length === 0 && (
              <p className="px-5 py-6 text-sm text-stone-500">
                No invitations yet. Generate a link and share it with teammates.
              </p>
            )}
            {(invitations ?? []).map((invitation) => (
              <div key={invitation.invitation_id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3">
                <div className="min-w-0">
                  <p className="break-words text-sm text-stone-900 dark:text-stone-100">{invitation.email}</p>
                  <p className="text-xs text-stone-500">
                    {invitation.role} · expires {formatDate(invitation.expires_at)}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Badge value={invitation.status} />
                  {invitation.status === "pending" && (
                    <Button variant="ghost" onClick={() => void revokeInvite(invitation)} aria-label="Revoke invitation">
                      Revoke
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* Edit team modal */}
      <Modal open={editOpen} onClose={() => setEditOpen(false)} title="Edit team">
        <form onSubmit={saveTeamEdit} className="space-y-4">
          <Field label="Team name">
            <Input required value={editForm.name} onChange={(e) => setEditForm({ ...editForm, name: e.target.value })} />
          </Field>
          <Field label="Description">
            <Textarea value={editForm.description} onChange={(e) => setEditForm({ ...editForm, description: e.target.value })} />
          </Field>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setEditOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={saving}>
              Save
            </Button>
          </div>
        </form>
      </Modal>

      {/* Link / change Drive folder modal */}
      <Modal open={folderOpen} onClose={() => setFolderOpen(false)} title={team.drive_folder_id ? "Change Drive folder" : "Link Drive folder"}>
        <form onSubmit={linkFolder} className="space-y-4">
          <Field label="Google Drive folder link">
            <Input
              required
              value={folderForm.drive_folder_url}
              onChange={(e) => setFolderForm({ drive_folder_url: e.target.value })}
              placeholder="https://drive.google.com/drive/folders/…"
            />
            <p className="mt-1.5 text-xs text-stone-500">
              Everything the team stores moves into this folder — existing data is migrated automatically
              and every member is granted access. Paste a link to the folder in your own Drive.
            </p>
          </Field>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setFolderOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={linking}>
              <Link2 className="h-4 w-4" aria-hidden /> {team.drive_folder_id ? "Change folder" : "Link folder"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Invite modal */}
      <Modal open={driveConnectOpen} onClose={() => setDriveConnectOpen(false)} title="Connect Google Drive">
        <form onSubmit={(event) => void connectDrive(event)} className="space-y-4">
          <p className="text-sm leading-relaxed text-stone-600 dark:text-stone-300">
            Optional. Your team’s tasks and data live in Supabase; Google Drive only stores uploaded files in a folder
            you own. You’ll approve access once.
          </p>
          <Field label="Google OAuth client ID">
            <Input
              required
              value={driveConnectForm.client_id}
              onChange={(e) => setDriveConnectForm({ ...driveConnectForm, client_id: e.target.value })}
              placeholder="1234….apps.googleusercontent.com"
            />
          </Field>
          <Field label="Google OAuth client secret">
            <Input
              required
              type="password"
              value={driveConnectForm.client_secret}
              onChange={(e) => setDriveConnectForm({ ...driveConnectForm, client_secret: e.target.value })}
              placeholder="GOCSPX-…"
            />
          </Field>
          <div className="text-xs text-stone-600 dark:text-stone-400">
            <p className="font-medium">Authorized redirect URI in Google Cloud:</p>
            <code className="mt-1 block break-all rounded bg-stone-100 px-2 py-1 font-mono text-[11px] dark:bg-stone-800">
              {redirectUri || "loading…"}
            </code>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setDriveConnectOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={connectingDrive}>
              Continue to Google
            </Button>
          </div>
        </form>
      </Modal>

      <Modal open={inviteOpen} onClose={() => setInviteOpen(false)} title="Invite a member">
        <form onSubmit={sendInvite} className="space-y-4">
          <Field label="Email">
            <Input required type="email" value={inviteForm.email} onChange={(e) => setInviteForm({ ...inviteForm, email: e.target.value })} placeholder="teammate@school.edu" />
          </Field>
          <Field label="Role">
            <Select value={inviteForm.role} onChange={(e) => setInviteForm({ ...inviteForm, role: e.target.value })}>
              {["member", "coordinator", "council", "teacher", "admin"].map((role) => (
                <option key={role} value={role}>
                  {role}
                </option>
              ))}
            </Select>
          </Field>
          <p className="text-xs text-stone-500">A single-use invite link valid for 7 days will be generated.</p>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setInviteOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={saving}>
              <Send className="h-4 w-4" aria-hidden /> Create invite link
            </Button>
          </div>
        </form>
      </Modal>

      {/* Award points modal */}
      <Modal
        open={!!awardTarget}
        onClose={() => setAwardTarget(null)}
        title={`Award points to ${awardTarget?.name ?? "a teammate"}`}
      >
        <form onSubmit={(event) => void awardPoints(event)} className="space-y-4">
          <Field label="Points" hint="Use a negative number to correct a mistake.">
            <Input
              required
              type="number"
              step={1}
              value={awardForm.points}
              onChange={(e) => setAwardForm({ ...awardForm, points: e.target.value })}
            />
          </Field>
          <Field label="Reason" hint="Shown in the credits history, so keep it specific.">
            <Textarea
              required
              value={awardForm.reason}
              onChange={(e) => setAwardForm({ ...awardForm, reason: e.target.value })}
              placeholder="Helped set up the gym for the fair"
            />
          </Field>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setAwardTarget(null)}>
              Cancel
            </Button>
            <Button type="submit" loading={awarding}>
              <Award className="h-4 w-4" aria-hidden /> Award points
            </Button>
          </div>
        </form>
      </Modal>

      <Modal open={codeOpen} onClose={closeCode} title={codeStatus?.active ? "Your new team code" : "Your team code"}>
        <div className="space-y-4">
          <p className="text-sm text-stone-600 dark:text-stone-300">
            Share this code with volunteers. It works more than once, and is shown here only while this dialog is open.
          </p>
          <div className="flex items-center gap-2 rounded-xl border border-brand-200 bg-brand-50 px-4 py-3 dark:border-brand-900 dark:bg-brand-950/50">
            <code className="min-w-0 flex-1 break-all font-mono text-lg font-semibold tracking-[0.18em] text-brand-900 dark:text-brand-200">{generatedCode}</code>
            <Button variant="secondary" onClick={() => void copyCode()} disabled={codeCopied}>
              {codeCopied ? <Check className="h-4 w-4" aria-hidden /> : <Copy className="h-4 w-4" aria-hidden />}
              {codeCopied ? "Copied" : "Copy once"}
            </Button>
          </div>
          <p className="text-xs text-amber-700 dark:text-amber-400">
            Copy it now — closing this dialog hides the code for good.
          </p>
          <div className="flex justify-end">
            <Button onClick={closeCode}>Done</Button>
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        open={codeRevokeOpen}
        onClose={() => setCodeRevokeOpen(false)}
        onConfirm={() => void revokeCode()}
        title="Revoke team code?"
        message="Anyone who has this code will no longer be able to use it to join. Existing members keep their access."
        confirmLabel="Revoke code"
        loading={codeBusy}
      />

      <ConfirmDialog
        open={!!removeConfirm}
        onClose={() => setRemoveConfirm(null)}
        onConfirm={() => removeConfirm && void removeMember(removeConfirm)}
        title="Remove member"
        message={`Remove ${removeConfirm?.name ?? ""} from ${team.name}? They will lose access to this team's data.`}
        confirmLabel="Remove"
      />

      <ConfirmDialog
        open={completeOpen}
        onClose={() => setCompleteOpen(false)}
        onConfirm={() => void completeEvent()}
        title="Complete this event?"
        message={`“${team.name}” will be archived and become read-only for every member. Its history will stay available in memories, and all pending invitations will expire. This cannot be undone.`}
        confirmLabel="Complete event"
        loading={completing}
      />

      <ConfirmDialog
        open={forceOpen}
        onClose={() => setForceOpen(false)}
        onConfirm={() => void completeEvent(true)}
        title="Complete without Drive access?"
        message="Some members' folders could not be switched to read-only. Completing anyway archives the event now, but those Drive permissions may remain unchanged."
        confirmLabel="Complete anyway"
        loading={completing}
      />
    </div>
  );
}
