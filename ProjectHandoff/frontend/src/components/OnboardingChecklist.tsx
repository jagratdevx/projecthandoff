import { Link } from "react-router-dom";
import {
  ArrowRight,
  BookOpen,
  Briefcase,
  Building2,
  Check,
  ChevronDown,
  Cloud,
  HardDrive,
  ListChecks,
  Lock,
  RefreshCw,
  Sparkles,
  Users,
  X,
} from "lucide-react";
import { api } from "../api/client";
import type { TeamDriveStatus } from "../api/types";
import { useLocalStorage } from "../hooks/useLocalStorage";
import { useReadOnly } from "../hooks/useReadOnly";
import { useResource } from "../hooks/useResource";
import { useVolunteerMode } from "../hooks/useVolunteerMode";
import { useAuth } from "../state/AuthContext";
import { Badge, Card, ProgressBar } from "./ui";

const EMPTY_DRIVE: TeamDriveStatus = {
  storage_mode: "local",
  client_configured: false,
  connected: false,
  account: null,
  folder: null,
};

const ROLE_HELP: Array<{ role: string; text: string }> = [
  {
    role: "volunteer",
    text: "You pick up tasks and gigs, help at events and earn credits. Your dashboard puts your own work first.",
  },
  {
    role: "coordinator",
    text: "You lead a department: assign work, approve status changes and gigs, and help volunteers get started.",
  },
  {
    role: "council",
    text: "You help steer the event across departments — events, deployments and the bigger picture.",
  },
  {
    role: "teacher",
    text: "You oversee the whole team and can complete the event once it's finished.",
  },
];

interface ChecklistState {
  dismissed: boolean;
  done: string[];
}

interface Step {
  id: string;
  title: string;
  hint: string;
  to: string;
  icon: typeof ListChecks;
  done: boolean;
}

type DriveState = "connected" | "reconnect" | "read-only" | "local" | "files";

const DRIVE_STYLES: Record<
  DriveState,
  { wrapper: string; icon: string; title: string; body: string; action: string }
> = {
  connected: {
    wrapper: "border-emerald-200 bg-emerald-50 dark:border-emerald-900/70 dark:bg-emerald-950/40",
    icon: "text-emerald-600 dark:text-emerald-400",
    title: "text-emerald-900 dark:text-emerald-100",
    body: "text-emerald-800 dark:text-emerald-200",
    action: "text-emerald-900 ring-emerald-300/70 hover:bg-emerald-100 dark:text-emerald-100 dark:ring-emerald-700/60 dark:hover:bg-emerald-500/10",
  },
  reconnect: {
    wrapper: "border-amber-200 bg-amber-50 dark:border-amber-900/70 dark:bg-amber-950/40",
    icon: "text-amber-600 dark:text-amber-400",
    title: "text-amber-900 dark:text-amber-100",
    body: "text-amber-800 dark:text-amber-200",
    action: "text-amber-900 ring-amber-300/70 hover:bg-amber-100 dark:text-amber-100 dark:ring-amber-700/60 dark:hover:bg-amber-500/10",
  },
  "read-only": {
    wrapper: "border-stone-200 bg-stone-100/70 dark:border-stone-800 dark:bg-stone-900/60",
    icon: "text-stone-500 dark:text-stone-400",
    title: "text-stone-800 dark:text-stone-100",
    body: "text-stone-600 dark:text-stone-300",
    action: "text-stone-700 ring-stone-300/80 hover:bg-stone-200/70 dark:text-stone-300 dark:ring-stone-700 dark:hover:bg-stone-800/70",
  },
  local: {
    wrapper: "border-stone-200 bg-stone-100/70 dark:border-stone-800 dark:bg-stone-900/60",
    icon: "text-stone-500 dark:text-stone-400",
    title: "text-stone-800 dark:text-stone-100",
    body: "text-stone-600 dark:text-stone-300",
    action: "text-stone-700 ring-stone-300/80 hover:bg-stone-200/70 dark:text-stone-300 dark:ring-stone-700 dark:hover:bg-stone-800/70",
  },
  files: {
    wrapper: "border-brand-200 bg-brand-50/70 dark:border-brand-800/70 dark:bg-brand-500/10",
    icon: "text-brand-600 dark:text-brand-400",
    title: "text-brand-900 dark:text-brand-100",
    body: "text-brand-800 dark:text-brand-200",
    action: "text-brand-900 ring-brand-300/70 hover:bg-brand-100 dark:text-brand-100 dark:ring-brand-700/60 dark:hover:bg-brand-500/10",
  },
};

const DRIVE_ICONS = {
  connected: Cloud,
  reconnect: RefreshCw,
  "read-only": Lock,
  local: HardDrive,
  files: Cloud,
} as const;

function DriveBanner({
  state,
  drive,
  volunteer,
}: {
  state: DriveState;
  drive: TeamDriveStatus | null;
  volunteer: boolean;
}) {
  const Icon = DRIVE_ICONS[state];
  const styles = DRIVE_STYLES[state];

  const title =
    state === "connected"
      ? "Google Drive is connected"
      : state === "reconnect"
        ? "Google Drive needs reconnecting"
        : state === "read-only"
          ? "This event is complete — files are read-only"
          : state === "files"
            ? "Drive files aren't connected yet"
            : "Local development storage";

  const body =
    state === "connected"
      ? `${drive?.account ? `Files save to the team's Drive (${drive.account})` : "Files save to your team's shared Drive"}.`
      : state === "reconnect"
        ? volunteer
          ? "Your team's shared files may pause until a coordinator reconnects Drive."
          : "New files aren't being saved to the team's shared Drive. Reconnect it from the Team page — it takes a minute."
        : state === "read-only"
          ? "You can browse everything, but new uploads and edits are turned off."
          : state === "files"
            ? "Tasks and data save to Supabase on every action. Uploaded files need a Drive folder — a coordinator can connect one from the Team page."
            : "Files stay on this server instead of Google Drive. A coordinator can connect Drive from the Team page.";

  return (
    <div className={`flex flex-wrap items-start justify-between gap-3 rounded-xl border px-4 py-3 ${styles.wrapper}`}>
      <div className="flex min-w-0 items-start gap-3">
        <Icon className={`mt-0.5 h-5 w-5 shrink-0 ${styles.icon}`} aria-hidden />
        <div className="min-w-0">
          <p className={`text-sm font-medium ${styles.title}`}>{title}</p>
          <p className={`mt-0.5 text-xs leading-relaxed ${styles.body}`}>{body}</p>
          {state === "connected" && drive?.folder?.url && (
            <a
              href={drive.folder.url}
              target="_blank"
              rel="noreferrer"
              className={`mt-1 inline-block text-xs font-medium underline underline-offset-2 ${styles.body}`}
            >
              Open the team folder
            </a>
          )}
        </div>
      </div>
      {state !== "read-only" && (
        <Link
          to="/team"
          className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold ring-1 ring-inset transition ${styles.action}`}
        >
          Open Team <ArrowRight className="h-3.5 w-3.5" aria-hidden />
        </Link>
      )}
    </div>
  );
}

/**
 * Friendly, dismissible getting-started guide for the dashboard, plus a
 * non-blocking Drive banner that covers connected, reconnect, read-only and
 * local-development states. Dismissal and step progress are kept per user +
 * team in localStorage; nothing here blocks the page beneath it.
 */
export function OnboardingChecklist() {
  const { user, team, departments } = useAuth();
  const volunteer = useVolunteerMode();
  const readOnly = useReadOnly();
  const [state, setState] = useLocalStorage<ChecklistState>(
    `ph:onboarding:${user?.user_id ?? "anon"}:${team?.team_id ?? "none"}`,
    { dismissed: false, done: [] },
  );
  const { data: drive } = useResource<TeamDriveStatus>(
    () => (team ? api(`/api/teams/${team.team_id}/drive/status`) : Promise.resolve(EMPTY_DRIVE)),
    [team?.team_id],
    60000,
  );

  if (!user || !team) return null;

  const driveState: DriveState | null = !drive
    ? null
    : readOnly
      ? "read-only"
      : drive.storage_mode === "supabase"
        ? drive.connected
          ? "connected"
          : "files"
        : drive.storage_mode === "drive"
          ? drive.connected
            ? "connected"
            : "reconnect"
          : "local";
  const driveNeedsAttention =
    driveState === "reconnect" || driveState === "local" || driveState === "files" || driveState === "read-only";

  const departmentNames = departments.map((department) => department.name).join(", ");
  const dismissed = state.dismissed === true;

  if (dismissed && !driveNeedsAttention) return null;

  // "Join a team -> pick your department -> see your tasks" is the first
  // five minutes, so those come first; gigs is the natural next step.
  const steps: Step[] = [
    {
      id: "team",
      title: "Join your team",
      hint: `You're on ${team.name}.`,
      to: "/team",
      icon: Users,
      done: true,
    },
    {
      id: "department",
      title: "Pick your department",
      hint: departmentNames ? `You're in ${departmentNames}.` : "Ask a coordinator to add you to one.",
      to: "/team",
      icon: Building2,
      done: departments.length > 0,
    },
    {
      id: "tasks",
      title: "See your tasks",
      hint: "Everything assigned to you lives here.",
      to: "/tasks",
      icon: ListChecks,
      done: false,
    },
    {
      id: "gigs",
      title: "Browse open gigs",
      hint: "Pick up a small piece of work and earn credits.",
      to: "/gigs",
      icon: Briefcase,
      done: false,
    },
  ];

  if (!volunteer && driveState === "reconnect") {
    steps.push({
      id: "drive",
      title: "Reconnect Google Drive",
      hint: "Keep the team's files in one shared folder.",
      to: "/team",
      icon: HardDrive,
      done: false,
    });
  }

  const doneIds = Array.isArray(state.done) ? state.done : [];
  const isDone = (step: Step) => step.done || doneIds.includes(step.id);
  const completedCount = steps.filter(isDone).length;
  const allDone = completedCount === steps.length;

  const markDone = (id: string) =>
    setState((prev) => {
      const done = Array.isArray(prev.done) ? prev.done : [];
      return done.includes(id) ? prev : { ...prev, done: [...done, id] };
    });
  const dismiss = () => setState((prev) => ({ ...prev, dismissed: true }));

  return (
    <div className="space-y-3">
      {driveState && <DriveBanner state={driveState} drive={drive} volunteer={volunteer} />}

      {!dismissed && allDone && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800 dark:border-emerald-900/70 dark:bg-emerald-950/40 dark:text-emerald-200">
          <span className="flex min-w-0 items-center gap-2">
            <Check className="h-4 w-4 shrink-0" aria-hidden />
            You're all set — the first steps are done.
          </span>
          <button
            onClick={dismiss}
            className="shrink-0 rounded-full p-1.5 transition hover:bg-emerald-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 dark:hover:bg-emerald-500/10"
            aria-label="Dismiss first steps"
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
        </div>
      )}

      {!dismissed && !allDone && (
        <Card className="overflow-hidden">
          <div className="flex flex-wrap items-start justify-between gap-3 px-5 pt-5">
            <div className="flex min-w-0 items-start gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-700 dark:bg-brand-500/10 dark:text-brand-300">
                <Sparkles className="h-5 w-5" aria-hidden />
              </span>
              <div className="min-w-0">
                <h2 className="text-sm font-semibold tracking-tight text-stone-900 dark:text-stone-100">First steps</h2>
                <p className="mt-0.5 text-xs text-stone-500 dark:text-stone-400">
                  A quick tour — {completedCount} of {steps.length} done.
                </p>
              </div>
            </div>
            <button
              onClick={dismiss}
              className="rounded-full p-2 text-stone-400 transition hover:bg-stone-100 hover:text-stone-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 dark:hover:bg-stone-800 dark:hover:text-stone-200"
              aria-label="Dismiss first steps"
            >
              <X className="h-4 w-4" aria-hidden />
            </button>
          </div>

          <ProgressBar completed={completedCount} total={steps.length} className="px-5 pt-4" />

          <ul className="mt-3 divide-y divide-stone-100 dark:divide-stone-800">
            {steps.map((step) => {
              const done = isDone(step);
              const Icon = step.icon;
              return (
                <li key={step.id}>
                  <Link
                    to={step.to}
                    onClick={() => markDone(step.id)}
                    className="group flex items-start gap-3 px-5 py-3 transition hover:bg-stone-50/80 dark:hover:bg-stone-800/50"
                  >
                    <span
                      className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full ring-1 ring-inset ${
                        done
                          ? "bg-emerald-50 text-emerald-600 ring-emerald-600/20 dark:bg-emerald-500/10 dark:text-emerald-300 dark:ring-emerald-400/20"
                          : "bg-white text-stone-400 ring-stone-300 dark:bg-stone-900 dark:ring-stone-700"
                      }`}
                      aria-hidden
                    >
                      {done ? <Check className="h-3.5 w-3.5" /> : <Icon className="h-3.5 w-3.5" />}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span
                        className={`block text-sm font-medium ${
                          done
                            ? "text-stone-400 line-through dark:text-stone-500"
                            : "text-stone-900 dark:text-stone-100"
                        }`}
                      >
                        {step.title}
                      </span>
                      <span className="mt-0.5 block text-xs text-stone-500 dark:text-stone-400">{step.hint}</span>
                    </span>
                    <ArrowRight className="mt-1 h-4 w-4 shrink-0 text-stone-300 transition group-hover:text-brand-600 dark:group-hover:text-brand-400" aria-hidden />
                  </Link>
                </li>
              );
            })}
          </ul>

          <div className="border-t border-stone-200/80 px-5 py-3 dark:border-stone-800/80">
            <details className="group">
              <summary className="flex cursor-pointer list-none items-center gap-2 text-xs font-medium text-stone-600 transition hover:text-brand-700 dark:text-stone-300 dark:hover:text-brand-300 [&::-webkit-details-marker]:hidden">
                <BookOpen className="h-3.5 w-3.5" aria-hidden />
                What do these roles mean?
                <ChevronDown className="ml-auto h-3.5 w-3.5 transition group-open:rotate-180" aria-hidden />
              </summary>
              <div className="mt-3 space-y-2">
                <div className="flex items-center gap-2 text-xs text-stone-500 dark:text-stone-400">
                  <span>Your role:</span>
                  <Badge value={user.role} />
                </div>
                {ROLE_HELP.map(({ role, text }) => (
                  <div
                    key={role}
                    className={`flex items-start gap-2.5 rounded-lg px-2.5 py-2 ${
                      user.role === role ? "bg-brand-50/70 dark:bg-brand-500/10" : ""
                    }`}
                  >
                    <Badge value={role} className="shrink-0" />
                    <p className="text-xs leading-relaxed text-stone-600 dark:text-stone-300">{text}</p>
                  </div>
                ))}
              </div>
            </details>
          </div>
        </Card>
      )}
    </div>
  );
}
