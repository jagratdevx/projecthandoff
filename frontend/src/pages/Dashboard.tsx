import { Link } from "react-router-dom";
import {
  ArrowLeftRight,
  ArrowRight,
  Award,
  CalendarDays,
  CircleAlert,
  ClipboardList,
  Inbox,
  ListTodo,
  Users,
} from "lucide-react";
import { api } from "../api/client";
import type { CreditsDashboard, DashboardData } from "../api/types";
import { useResource } from "../hooks/useResource";
import { useVolunteerMode } from "../hooks/useVolunteerMode";
import { useAuth } from "../state/AuthContext";
import { AdminOnly } from "../components/AdminOnly";
import { Badge, Card, CardHeader, EmptyState, PageHeader, ProgressBar, SkeletonList } from "../components/ui";
import { formatDate, timeAgo } from "../lib/format";

const EMPTY_CREDITS: CreditsDashboard = {
  me: { user_id: "", name: "", points: 0, rank: 0 },
  team: [],
  departments: [],
};

export function Dashboard() {
  const { user, team } = useAuth();
  const volunteer = useVolunteerMode();
  const { data, loading, error, reload } = useResource<DashboardData>(() => api("/api/dashboard"), [], 15000);
  const { data: credits } = useResource<CreditsDashboard>(
    () => (team ? api("/api/dashboard/credits") : Promise.resolve(EMPTY_CREDITS)),
    [team?.team_id],
    30000,
  );

  if (!team) {
    return (
      <EmptyState
        icon={<Users className="h-10 w-10" aria-hidden />}
        title="You are not part of a team yet"
        description="Join with a team code or create a team to start coordinating projects, events and handovers."
        action={
          <Link to="/team">
            <span className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-brand-600 px-4 py-2 text-sm font-medium text-white shadow-sm ring-1 ring-inset ring-white/10 transition hover:bg-brand-700">
              Go to team <ArrowRight className="h-4 w-4" aria-hidden />
            </span>
          </Link>
        }
      />
    );
  }

  if (loading && !data) {
    return (
      <div className="space-y-6">
        <div className="grid gap-3 sm:grid-cols-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="card-base h-32 animate-pulse" />
          ))}
        </div>
        <SkeletonList rows={3} />
      </div>
    );
  }

  if (!data) {
    return (
      <div className="space-y-3">
        <p className="text-sm text-red-600 dark:text-red-400">{error ?? "Failed to load dashboard"}</p>
        <button
          onClick={() => void reload()}
          className="inline-flex items-center rounded-xl bg-brand-600 px-4 py-2 text-sm font-medium text-white shadow-sm ring-1 ring-inset ring-white/10 transition hover:bg-brand-700"
        >
          Try again
        </button>
      </div>
    );
  }

  const { stats } = data;
  // A handover needs you when it asks you to accept, or when someone answered
  // a question you asked on a handover you sent.
  const needsResponse = [
    ...data.incoming_handovers
      .filter((h) => h.status === "pending")
      .map((h) => ({ handover: h, note: "Handed to you" })),
    ...data.outgoing_handovers
      .filter((h) => h.status === "clarification_requested")
      .map((h) => ({ handover: h, note: "Question for you" })),
  ];

  const teamStatCards = [
    { label: "Pending handovers", value: stats.pending_handovers, icon: ArrowLeftRight, to: "/handovers" },
    { label: "Due in 14 days", value: stats.upcoming_deadlines, icon: ClipboardList, to: "/tasks" },
    { label: "Overdue", value: stats.overdue_tasks, icon: CircleAlert, to: "/tasks", danger: stats.overdue_tasks > 0 },
    { label: "Team size", value: stats.team_size, icon: Users, to: "/team" },
  ];

  return (
    <div className="space-y-7">
      <PageHeader
        title={`Welcome back, ${user?.name?.split(" ")[0] ?? "there"}`}
        subtitle={`${team.name} · ${stats.team_size} member${stats.team_size === 1 ? "" : "s"}`}
        actions={undefined}
      />

      {error && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-800 dark:border-amber-900/70 dark:bg-amber-950/40 dark:text-amber-200">
          <span>Showing the last loaded data — {error}</span>
          <button onClick={() => void reload()} className="font-medium underline underline-offset-2 hover:no-underline">
            Retry
          </button>
        </div>
      )}

      {/* Personal work leads the page for everyone, especially volunteers. */}
      <section aria-label="Your work">
        <div className="mb-3 flex items-center gap-2">
          <span className="h-0.5 w-8 rounded-full bg-brand-600" aria-hidden />
          <p className="eyebrow">Your work</p>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <Link to="/team" className="card-base editorial-accent card-interactive group block p-5">
            <div className="flex items-start justify-between gap-3">
              <p className="eyebrow">Credits earned</p>
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand-50 text-brand-700 dark:bg-brand-500/10 dark:text-brand-300">
                <Award className="h-4 w-4" aria-hidden />
              </span>
            </div>
            <p className="mt-3 text-[34px] font-semibold leading-none tracking-tight tabular-nums text-stone-900 dark:text-stone-50">
              {stats.my_points}
            </p>
            <p className="mt-2 text-xs text-stone-500 dark:text-stone-400">
              {credits?.me?.rank
                ? `Ranked #${credits.me.rank} on your team`
                : "Finish tasks and accept handovers to earn credits"}
            </p>
          </Link>
          <Link to="/tasks" className="card-base card-interactive group block p-5">
            <div className="flex items-start justify-between gap-3">
              <p className="eyebrow">My open tasks</p>
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-stone-100 text-stone-500 transition group-hover:bg-brand-50 group-hover:text-brand-700 dark:bg-stone-800 dark:text-stone-400 dark:group-hover:bg-brand-500/10 dark:group-hover:text-brand-300">
                <ListTodo className="h-4 w-4" aria-hidden />
              </span>
            </div>
            <p className="mt-3 text-[34px] font-semibold leading-none tracking-tight tabular-nums text-stone-900 dark:text-stone-50">
              {stats.my_open_tasks}
            </p>
            <p className="mt-2 text-xs text-stone-500 dark:text-stone-400">Work still assigned to you</p>
          </Link>
          <Link to="/handovers" className="card-base card-interactive group block p-5">
            <div className="flex items-start justify-between gap-3">
              <p className="eyebrow">Needs your response</p>
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-stone-100 text-stone-500 transition group-hover:bg-brand-50 group-hover:text-brand-700 dark:bg-stone-800 dark:text-stone-400 dark:group-hover:bg-brand-500/10 dark:group-hover:text-brand-300">
                <Inbox className="h-4 w-4" aria-hidden />
              </span>
            </div>
            <p className={`mt-3 text-[34px] font-semibold leading-none tracking-tight tabular-nums ${needsResponse.length > 0 ? "text-brand-700 dark:text-brand-300" : "text-stone-900 dark:text-stone-50"}`}>
              {needsResponse.length}
            </p>
            <p className="mt-2 text-xs text-stone-500 dark:text-stone-400">Handovers waiting on you</p>
          </Link>
        </div>
      </section>

      {/* Team-wide counts sit below personal work and stay out of volunteers' way. */}
      {!volunteer && (
        <section aria-label="Team pulse">
          <div className="mb-3 flex items-center gap-2">
            <span className="h-0.5 w-8 rounded-full bg-stone-400" aria-hidden />
            <p className="eyebrow">Team pulse</p>
          </div>
          <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
            {teamStatCards.map(({ label, value, icon: Icon, to, danger }) => (
              <Link key={label} to={to} className="card-base card-interactive group p-4 sm:p-5">
                <div className="flex items-start justify-between">
                  <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-stone-100 text-stone-500 transition group-hover:bg-brand-50 group-hover:text-brand-700 dark:bg-stone-800 dark:text-stone-400 dark:group-hover:bg-brand-500/10 dark:group-hover:text-brand-300">
                    <Icon className="h-4 w-4" aria-hidden />
                  </span>
                  {danger && <span className="mt-1.5 h-2 w-2 rounded-full bg-red-500 ring-4 ring-red-500/10" aria-label="Needs attention" />}
                </div>
                <p
                  className={`mt-4 text-[28px] font-semibold leading-none tracking-tight tabular-nums ${
                    danger && value > 0 ? "text-red-600 dark:text-red-400" : "text-stone-900 dark:text-stone-50"
                  }`}
                >
                  {value}
                </p>
                <p className="mt-2 text-xs font-medium text-stone-500 dark:text-stone-400">{label}</p>
              </Link>
            ))}
          </div>
        </section>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Needs your response */}
        <Card className="editorial-accent">
          <CardHeader
            title="Needs your response"
            action={
              <Link to="/handovers" className="link-accent text-xs">
                Open inbox
              </Link>
            }
          />
          <div className="divide-y divide-stone-100 dark:divide-stone-800">
            {needsResponse.length === 0 && (
              <p className="px-5 py-6 text-sm text-stone-500">You're caught up — nothing is waiting on your answer.</p>
            )}
            {needsResponse.map(({ handover, note }) => (
              <Link key={handover.handover_id} to={`/handovers/${handover.handover_id}`} className="block px-5 py-3.5 transition hover:bg-stone-50/80 dark:hover:bg-stone-800/50">
                <div className="flex items-center justify-between gap-3">
                  <p className="min-w-0 truncate text-sm font-medium text-stone-900 dark:text-stone-100">{handover.task_title || "Task handover"}</p>
                  <span
                    className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-medium ${
                      handover.status === "pending"
                        ? "bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300"
                        : "bg-blue-50 text-blue-700 dark:bg-blue-500/10 dark:text-blue-300"
                    }`}
                  >
                    {handover.status === "pending" ? "Waiting" : "Question"}
                  </span>
                </div>
                <p className="mt-0.5 text-xs text-stone-500">
                  {note} · sent {timeAgo(handover.created_at)}
                </p>
              </Link>
            ))}
          </div>
        </Card>

        {/* My tasks */}
        <Card>
          <CardHeader
            title="My open tasks"
            action={
              <Link to="/tasks" className="link-accent text-xs">
                View all
              </Link>
            }
          />
          <div className="divide-y divide-stone-100 dark:divide-stone-800">
            {data.my_tasks.length === 0 && <p className="px-5 py-6 text-sm text-stone-500">Nothing assigned to you right now.</p>}
            {data.my_tasks.map((task) => (
              <Link key={task.task_id} to={`/tasks/${task.task_id}`} className="block px-5 py-3.5 transition hover:bg-stone-50/80 dark:hover:bg-stone-800/50">
                <div className="flex items-center justify-between gap-3">
                  <p className="min-w-0 truncate text-sm font-medium text-stone-900 dark:text-stone-100">{task.title}</p>
                  <Badge value={task.priority} className="shrink-0" />
                </div>
                <p className="mt-0.5 text-xs text-stone-500">due {formatDate(task.deadline)} · {task.status}</p>
              </Link>
            ))}
          </div>
        </Card>

        {/* Credits leaderboard */}
        <Card>
          <CardHeader
            title="Credits leaderboard"
            action={
              <Link to="/team" className="link-accent text-xs">
                Full standings
              </Link>
            }
          />
          <div className="divide-y divide-stone-100 dark:divide-stone-800">
            {!credits && <p className="px-5 py-6 text-sm text-stone-500">Loading standings…</p>}
            {credits && (credits.team ?? []).length === 0 && (
              <p className="px-5 py-6 text-sm text-stone-500">
                No credits yet. Finishing a task earns 10 points; accepting a handover earns 5.
              </p>
            )}
            {(credits?.team ?? []).slice(0, 5).map((entry) => (
              <div
                key={entry.user_id}
                className={`flex items-center gap-3 px-5 py-2.5 ${entry.user_id === user?.user_id ? "bg-brand-50/60 dark:bg-brand-500/10" : ""}`}
              >
                <span className="w-5 shrink-0 text-sm font-semibold tabular-nums text-stone-400">{entry.rank}</span>
                <span className="min-w-0 flex-1 truncate text-sm font-medium text-stone-900 dark:text-stone-100">
                  {entry.name} {entry.user_id === user?.user_id && <span className="text-xs font-normal text-stone-500">(you)</span>}
                </span>
                <span className="shrink-0 text-sm font-semibold tabular-nums text-stone-800 dark:text-stone-100">{entry.points} pts</span>
              </div>
            ))}
            {credits?.me?.rank && credits.me.rank > 5 && (
              <Link to="/team" className="flex items-center gap-3 px-5 py-2.5 text-sm transition hover:bg-stone-50 dark:hover:bg-stone-800/50">
                <span className="w-5 shrink-0 font-semibold tabular-nums text-stone-400">{credits.me.rank}</span>
                <span className="min-w-0 flex-1 truncate font-medium text-stone-900 dark:text-stone-100">You</span>
                <span className="shrink-0 font-semibold tabular-nums text-stone-800 dark:text-stone-100">{credits.me.points} pts</span>
              </Link>
            )}
          </div>
        </Card>

        {/* Events */}
        <Card>
          <CardHeader
            title="Event progress"
            action={
              <Link to="/events" className="link-accent text-xs">
                View all
              </Link>
            }
          />
          <div className="divide-y divide-stone-100 dark:divide-stone-800">
            {data.events.length === 0 && (
              <p className="px-5 py-6 text-sm text-stone-500">No events yet. Plan one from the Events page.</p>
            )}
            {data.events.map((event) => (
              <Link key={event.event_id} to={`/events/${event.event_id}`} className="block px-5 py-3.5 transition hover:bg-stone-50/80 dark:hover:bg-stone-800/50">
                <div className="flex items-center justify-between gap-3">
                  <span className="flex min-w-0 items-center gap-2 truncate text-sm font-medium text-stone-900 dark:text-stone-100">
                    <CalendarDays className="h-3.5 w-3.5 shrink-0 text-stone-400" aria-hidden />
                    {event.name}
                  </span>
                  <Badge value={event.status} className="shrink-0" />
                </div>
                <ProgressBar completed={event.progress?.completed ?? 0} total={event.progress?.total ?? 0} className="mt-2" />
              </Link>
            ))}
          </div>
        </Card>

        {/* Team-wide lists stay behind the organizer gate. */}
        <AdminOnly>
          <Card>
            <CardHeader title="Upcoming deadlines (14 days)" />
            <div className="divide-y divide-stone-100 dark:divide-stone-800">
              {data.upcoming_deadlines.length === 0 && <p className="px-5 py-6 text-sm text-stone-500">No deadlines in the next two weeks.</p>}
              {data.upcoming_deadlines.map((task) => (
                <Link key={task.task_id} to={`/tasks/${task.task_id}`} className="block px-5 py-3.5 transition hover:bg-stone-50/80 dark:hover:bg-stone-800/50">
                  <div className="flex items-center justify-between gap-3">
                    <p className="min-w-0 truncate text-sm font-medium text-stone-900 dark:text-stone-100">{task.title}</p>
                    <span className="shrink-0 text-xs text-stone-500">{formatDate(task.deadline)}</span>
                  </div>
                  <p className="mt-0.5 text-xs text-stone-500">{task.assignee_name || "Unassigned"}</p>
                </Link>
              ))}
            </div>
          </Card>
        </AdminOnly>

        <AdminOnly>
          <Card>
            <CardHeader
              title="Recent team activity"
              action={
                <Link to="/activity" className="link-accent text-xs">
                  Full history
                </Link>
              }
            />
            <div className="divide-y divide-stone-100 dark:divide-stone-800">
              {data.activity.length === 0 && <p className="px-5 py-6 text-sm text-stone-500">No activity recorded yet.</p>}
              {data.activity.map((entry) => (
                <div key={entry.activity_id} className="px-5 py-3">
                  <p className="break-words text-sm text-stone-700 [overflow-wrap:anywhere] dark:text-stone-300">{entry.description}</p>
                  <p className="mt-0.5 text-xs text-stone-400">{timeAgo(entry.timestamp)}</p>
                </div>
              ))}
            </div>
          </Card>
        </AdminOnly>
      </div>

      <AdminOnly>
        {data.departments.length > 0 && (
          <Card>
            <CardHeader title="Department progress" />
            <div className="grid gap-4 p-5 sm:grid-cols-2">
              {data.departments.map((department) => (
                <div key={department.department_id} className="rounded-lg border border-stone-200 p-3.5 dark:border-stone-800">
                  <div className="flex items-center justify-between gap-2">
                    <p className="min-w-0 truncate text-sm font-medium text-stone-900 dark:text-stone-100">{department.name}</p>
                    <span className="shrink-0 text-xs text-stone-500">{department.member_count ?? 0} members</span>
                  </div>
                  <p className="mt-0.5 text-xs text-stone-500">Coordinator: {department.coordinator_name || "—"}</p>
                  <ProgressBar completed={department.progress?.completed ?? 0} total={department.progress?.total ?? 0} className="mt-2.5" />
                </div>
              ))}
            </div>
          </Card>
        )}
      </AdminOnly>
    </div>
  );
}
