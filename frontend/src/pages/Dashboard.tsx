import { useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowLeftRight,
  Award,
  Briefcase,
  CalendarDays,
  Check,
  CircleAlert,
  ClipboardList,
  Inbox,
  ListTodo,
  Loader2,
  Users,
} from "lucide-react";
import { api } from "../api/client";
import type { CreditsDashboard, DashboardData, Gig } from "../api/types";
import { useResource } from "../hooks/useResource";
import { useVolunteerMode } from "../hooks/useVolunteerMode";
import { notificationIsUnread, useNotifications } from "../hooks/useNotifications";
import { useAuth } from "../state/AuthContext";
import { useToast } from "../state/ToastContext";
import { AdminOnly } from "../components/AdminOnly";
import { NotificationBell } from "../components/NotificationBell";
import { OnboardingChecklist } from "../components/OnboardingChecklist";
import { Badge, Card, CardHeader, EmptyState, PageHeader, ProgressBar, SkeletonList } from "../components/ui";
import { formatDate, timeAgo } from "../lib/format";

const EMPTY_CREDITS: CreditsDashboard = {
  me: { user_id: "", name: "", points: 0, rank: 0 },
  team: [],
  departments: [],
};

interface PendingStatusRequest {
  request_id: string;
  task_id: string;
  task_title: string;
  requested_by: string;
  requested_by_name?: string;
  requested_status: string;
  note?: string;
  status: string;
  created_at: string;
}

interface ActionCardProps {
  to: string;
  label: string;
  value: number | string;
  hint: string;
  icon: typeof ListTodo;
  accent?: boolean;
}

function ActionCard({ to, label, value, hint, icon: Icon, accent = false }: ActionCardProps) {
  return (
    <Link to={to} className={`card-base card-interactive group block p-4 sm:p-5 ${accent ? "editorial-accent" : ""}`}>
      <div className="flex items-start justify-between gap-3">
        <p className="eyebrow">{label}</p>
        <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-stone-100 text-stone-500 transition group-hover:bg-brand-50 group-hover:text-brand-700 dark:bg-stone-800 dark:text-stone-400 dark:group-hover:bg-brand-500/10 dark:group-hover:text-brand-300">
          <Icon className="h-4 w-4" aria-hidden />
        </span>
      </div>
      <p className="mt-3 text-[30px] font-semibold leading-none tracking-tight tabular-nums text-stone-900 dark:text-stone-50">
        {value}
      </p>
      <p className="mt-2 text-xs leading-relaxed text-stone-500 dark:text-stone-400">{hint}</p>
    </Link>
  );
}

export function Dashboard() {
  const { user, team, departments } = useAuth();
  const volunteer = useVolunteerMode();
  const toast = useToast();
  const [reviewing, setReviewing] = useState<{ id: string; action: "approve" | "reject" } | null>(null);

  const { data, loading, error, reload } = useResource<DashboardData>(() => api("/api/dashboard"), [], 15000);
  const { data: credits } = useResource<CreditsDashboard>(
    () => (team ? api("/api/dashboard/credits") : Promise.resolve(EMPTY_CREDITS)),
    [team?.team_id],
    30000,
  );
  const { data: gigs } = useResource<Gig[]>(
    () => (team ? api("/api/gigs") : Promise.resolve([])),
    [team?.team_id],
    30000,
  );
  const { data: pendingRequests, reload: reloadPending } = useResource<PendingStatusRequest[]>(
    () => (team && !volunteer ? api("/api/tasks/status-requests/pending") : Promise.resolve([])),
    [team?.team_id, volunteer],
    20000,
  );
  const { notifications, unreadCount, markRead, markAllRead } = useNotifications(!!team);

  const reviewStatusRequest = async (requestId: string, action: "approve" | "reject") => {
    if (reviewing) return;
    setReviewing({ id: requestId, action });
    try {
      await api(`/api/tasks/status-requests/${requestId}/${action}`, { method: "POST" });
      toast.push(
        "success",
        action === "approve"
          ? "Status change approved — the requester has been notified."
          : "Status change rejected — the requester has been notified.",
      );
      await Promise.all([reloadPending(), reload()]);
    } catch (err) {
      toast.push("error", err instanceof Error ? err.message : "Could not review the status change");
    } finally {
      setReviewing(null);
    }
  };

  const handleMarkRead = (notificationId: string) => {
    void markRead(notificationId).catch((err) =>
      toast.push("error", err instanceof Error ? err.message : "Could not mark the notification as read"),
    );
  };

  const handleMarkAllRead = () => {
    void markAllRead().catch((err) =>
      toast.push("error", err instanceof Error ? err.message : "Could not mark notifications as read"),
    );
  };

  if (!team) {
    return (
      <EmptyState
        icon={<Users className="h-10 w-10" aria-hidden />}
        title="You are not part of a team yet"
        description="Join with a team code or create a team to start coordinating projects, events and handovers."
        action={
          <Link to="/team">
            <span className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-brand-600 px-4 py-2 text-sm font-medium text-white shadow-sm ring-1 ring-inset ring-white/10 transition hover:bg-brand-700">
              Go to team
            </span>
          </Link>
        }
      />
    );
  }

  if (loading && !data) {
    return (
      <div className="space-y-6">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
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
  // A handover needs you when it asks you (the proposed owner) to accept, or
  // when someone answered with a question on a handover you sent.
  const needsResponse = [
    ...data.incoming_handovers
      .filter((handover) => handover.status === "pending")
      .map((handover) => ({ handover, note: "Handed to you" })),
    ...data.outgoing_handovers
      .filter((handover) => handover.status === "clarification_requested")
      .map((handover) => ({ handover, note: "Question for you" })),
  ];
  const pending = volunteer ? [] : (pendingRequests ?? []);
  // Coordinators get the overview, but scoped to the departments they lead.
  const fullAccess = ["owner", "admin", "council", "teacher"].includes(user?.role ?? "");
  const coordinatedDepartments = new Set(
    departments.filter((department) => department.role === "coordinator").map((department) => department.department_id),
  );
  const departmentCards =
    fullAccess || coordinatedDepartments.size === 0
      ? data.departments
      : data.departments.filter((department) => coordinatedDepartments.has(department.department_id));
  const openGigs = (gigs ?? []).filter((gig) => gig.status === "open" || gig.status === "reopened").length;
  const points = credits?.me?.points ?? stats.my_points;
  const rank = credits?.me?.rank ?? 0;
  const hasPersonalWork = stats.my_open_tasks > 0 || needsResponse.length > 0 || openGigs > 0 || pending.length > 0;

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
        actions={
          <NotificationBell
            notifications={notifications}
            unreadCount={unreadCount}
            onMarkRead={handleMarkRead}
            onMarkAllRead={handleMarkAllRead}
          />
        }
      />

      {error && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-800 dark:border-amber-900/70 dark:bg-amber-950/40 dark:text-amber-200">
          <span>Showing the last loaded data — {error}</span>
          <button onClick={() => void reload()} className="font-medium underline underline-offset-2 hover:no-underline">
            Retry
          </button>
        </div>
      )}

      {/* Dismissible guidance for new members, plus a non-blocking Drive banner. */}
      <OnboardingChecklist />

      {/* ---------------------------------------------------------------
          Personal work: the top of the page answers "what do I do next?"
          --------------------------------------------------------------- */}
      <section aria-labelledby="next-steps-heading" className="space-y-4">
        <div className="flex items-center gap-2">
          <span className="h-0.5 w-8 rounded-full bg-brand-600" aria-hidden />
          <h2 id="next-steps-heading" className="eyebrow">
            Your next steps
          </h2>
        </div>

        {/* Coordinators and overseers: review the queue without leaving home. */}
        {!volunteer && pending.length > 0 && (
          <Card className="editorial-accent">
            <CardHeader
              title={`Status changes waiting for approval (${pending.length})`}
              action={
                <Link to="/tasks" className="link-accent text-xs">
                  Open tasks
                </Link>
              }
            />
            <ul className="divide-y divide-stone-100 dark:divide-stone-800">
              {pending.slice(0, 3).map((request) => {
                const approving = reviewing?.id === request.request_id && reviewing.action === "approve";
                const rejecting = reviewing?.id === request.request_id && reviewing.action === "reject";
                return (
                <li key={request.request_id} className="flex flex-wrap items-start justify-between gap-3 px-5 py-3.5">
                  <div className="min-w-0 flex-1">
                    <Link
                      to={`/tasks/${request.task_id}`}
                      className="block truncate text-sm font-medium text-stone-900 hover:underline dark:text-stone-100"
                    >
                      {request.task_title || "Task"}
                    </Link>
                    <p className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-stone-500 dark:text-stone-400">
                      <span>{request.requested_by_name || "A teammate"} requests</span>
                      <Badge value={request.requested_status} />
                      <span>· {timeAgo(request.created_at)}</span>
                    </p>
                    {request.note && (
                      <p className="mt-1 line-clamp-2 text-xs text-stone-500 dark:text-stone-400">{request.note}</p>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void reviewStatusRequest(request.request_id, "approve")}
                      disabled={reviewing !== null}
                      aria-busy={approving || undefined}
                      className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-emerald-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      {approving && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />}
                      {approving ? "Approving…" : "Approve"}
                    </button>
                    <button
                      type="button"
                      onClick={() => void reviewStatusRequest(request.request_id, "reject")}
                      disabled={reviewing !== null}
                      aria-busy={rejecting || undefined}
                      className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-stone-300 px-3 py-1.5 text-xs font-semibold text-stone-700 transition hover:border-red-300 hover:bg-red-50 hover:text-red-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500 disabled:cursor-not-allowed disabled:opacity-60 dark:border-stone-700 dark:text-stone-300 dark:hover:border-red-800 dark:hover:bg-red-500/10 dark:hover:text-red-300"
                    >
                      {rejecting && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />}
                      {rejecting ? "Rejecting…" : "Reject"}
                    </button>
                  </div>
                </li>
                );
              })}
            </ul>
            {pending.length > 3 && (
              <p className="border-t border-stone-200/80 px-5 py-2.5 text-xs text-stone-500 dark:border-stone-800/80 dark:text-stone-400">
                +{pending.length - 3} more waiting in the task list.
              </p>
            )}
          </Card>
        )}

        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {stats.my_open_tasks > 0 && (
            <ActionCard
              to="/tasks"
              label="My open tasks"
              value={stats.my_open_tasks}
              hint="Work still assigned to you"
              icon={ListTodo}
            />
          )}
          {needsResponse.length > 0 && (
            <ActionCard
              to="/handovers"
              label="Handovers needing you"
              value={needsResponse.length}
              hint="Accept, answer or ask a question"
              icon={Inbox}
            />
          )}
          {openGigs > 0 && (
            <ActionCard
              to="/gigs"
              label="Open gigs"
              value={openGigs}
              hint="Pick up a small piece of work"
              icon={Briefcase}
            />
          )}
          <ActionCard
            to="/team"
            label="My credits"
            value={points}
            hint={rank > 0 ? `Ranked #${rank} on your team` : "Finish tasks and accept handovers to earn credits"}
            icon={Award}
            accent
          />
        </div>

        {!hasPersonalWork && (
          <Card className="p-5">
            <p className="text-sm font-semibold text-stone-900 dark:text-stone-100">You're all caught up.</p>
            <p className="mt-1 text-sm leading-relaxed text-stone-500 dark:text-stone-400">
              Nothing is waiting on you right now. Pick up a gig for extra credits, or check the team board.
            </p>
            <div className="mt-3 flex flex-wrap gap-2 text-xs font-medium">
              <Link to="/gigs" className="link-accent">
                Browse gigs
              </Link>
              <Link to="/tasks" className="link-accent">
                View tasks
              </Link>
            </div>
          </Card>
        )}

        {/* Notification inbox — small, only when there is something in it. */}
        {notifications.length > 0 && (
          <Card>
            <CardHeader
              title={`Notifications${unreadCount > 0 ? ` · ${unreadCount} unread` : ""}`}
              action={
                unreadCount > 0 ? (
                  <button type="button" onClick={handleMarkAllRead} className="link-accent text-xs">
                    Mark all read
                  </button>
                ) : undefined
              }
            />
            <ul className="divide-y divide-stone-100 dark:divide-stone-800">
              {notifications.map((notification) => {
                const unread = notificationIsUnread(notification);
                const row = (
                  <>
                    <span
                      className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${unread ? "bg-brand-500" : "bg-transparent"}`}
                      aria-hidden
                    />
                    <span className="min-w-0 flex-1">
                      <span
                        className={`block text-sm ${
                          unread
                            ? "font-semibold text-stone-900 dark:text-stone-100"
                            : "font-medium text-stone-700 dark:text-stone-300"
                        }`}
                      >
                        {notification.title}
                      </span>
                      <span className="mt-0.5 block line-clamp-2 text-xs leading-relaxed text-stone-500 dark:text-stone-400">
                        {notification.body}
                      </span>
                      <span className="mt-1 block text-[11px] text-stone-400 dark:text-stone-500">
                        {timeAgo(notification.created_at)}
                      </span>
                    </span>
                  </>
                );

                return (
                  <li
                    key={notification.notification_id}
                    className="flex items-start gap-2 px-5 py-3 transition hover:bg-stone-50/80 dark:hover:bg-stone-800/50"
                  >
                    {notification.link ? (
                      <Link
                        to={notification.link}
                        onClick={() => unread && handleMarkRead(notification.notification_id)}
                        className="flex min-w-0 flex-1 items-start gap-3"
                      >
                        {row}
                      </Link>
                    ) : (
                      <button
                        type="button"
                        onClick={() => unread && handleMarkRead(notification.notification_id)}
                        className="flex min-w-0 flex-1 items-start gap-3 text-left"
                      >
                        {row}
                      </button>
                    )}
                    {unread && (
                      <button
                        type="button"
                        onClick={() => handleMarkRead(notification.notification_id)}
                        aria-label="Mark as read"
                        title="Mark as read"
                        className="mt-0.5 shrink-0 rounded-full p-1.5 text-stone-400 transition hover:bg-stone-100 hover:text-brand-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 dark:hover:bg-stone-800 dark:hover:text-brand-300"
                      >
                        <Check className="h-4 w-4" aria-hidden />
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          </Card>
        )}

        {/* The two personal lists that used to sit further down the page. */}
        {(needsResponse.length > 0 || data.my_tasks.length > 0) && (
          <div className="grid gap-6 lg:grid-cols-2">
            {needsResponse.length > 0 && (
              <Card>
                <CardHeader
                  title="Needs your response"
                  action={
                    <Link to="/handovers" className="link-accent text-xs">
                      Open inbox
                    </Link>
                  }
                />
                <div className="divide-y divide-stone-100 dark:divide-stone-800">
                  {needsResponse.map(({ handover, note }) => (
                    <Link
                      key={handover.handover_id}
                      to={`/handovers/${handover.handover_id}`}
                      className="block px-5 py-3.5 transition hover:bg-stone-50/80 dark:hover:bg-stone-800/50"
                    >
                      <div className="flex items-center justify-between gap-3">
                        <p className="min-w-0 truncate text-sm font-medium text-stone-900 dark:text-stone-100">
                          {handover.task_title || "Task handover"}
                        </p>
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
            )}

            {data.my_tasks.length > 0 && (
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
                  {data.my_tasks.map((task) => (
                    <Link
                      key={task.task_id}
                      to={`/tasks/${task.task_id}`}
                      className="block px-5 py-3.5 transition hover:bg-stone-50/80 dark:hover:bg-stone-800/50"
                    >
                      <div className="flex items-center justify-between gap-3">
                        <p className="min-w-0 truncate text-sm font-medium text-stone-900 dark:text-stone-100">
                          {task.title}
                        </p>
                        <Badge value={task.priority} className="shrink-0" />
                      </div>
                      <p className="mt-0.5 text-xs text-stone-500">
                        due {formatDate(task.deadline)} · {task.status}
                      </p>
                    </Link>
                  ))}
                </div>
              </Card>
            )}
          </div>
        )}
      </section>

      {/* ---------------------------------------------------------------
          Team-wide picture: deliberately below personal work and quieter.
          --------------------------------------------------------------- */}
      <section aria-labelledby="team-overview-heading" className="space-y-6">
        <div className="flex items-center gap-2 border-t border-stone-200/70 pt-6 dark:border-stone-800/70">
          <span className="h-0.5 w-8 rounded-full bg-stone-300 dark:bg-stone-700" aria-hidden />
          <h2 id="team-overview-heading" className="eyebrow">
            Team overview
          </h2>
        </div>

        {!volunteer && (
          <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
            {teamStatCards.map(({ label, value, icon: Icon, to, danger }) => (
              <Link key={label} to={to} className="card-base card-interactive group p-4 sm:p-5">
                <div className="flex items-start justify-between">
                  <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-stone-100 text-stone-500 transition group-hover:bg-brand-50 group-hover:text-brand-700 dark:bg-stone-800 dark:text-stone-400 dark:group-hover:bg-brand-500/10 dark:group-hover:text-brand-300">
                    <Icon className="h-4 w-4" aria-hidden />
                  </span>
                  {danger && (
                    <span
                      className="mt-1.5 h-2 w-2 rounded-full bg-red-500 ring-4 ring-red-500/10"
                      aria-label="Needs attention"
                    />
                  )}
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
        )}

        <div className="grid gap-6 lg:grid-cols-2">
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
                  className={`flex items-center gap-3 px-5 py-2.5 ${
                    entry.user_id === user?.user_id ? "bg-brand-50/60 dark:bg-brand-500/10" : ""
                  }`}
                >
                  <span className="w-5 shrink-0 text-sm font-semibold tabular-nums text-stone-400">{entry.rank}</span>
                  <span className="min-w-0 flex-1 truncate text-sm font-medium text-stone-900 dark:text-stone-100">
                    {entry.name}{" "}
                    {entry.user_id === user?.user_id && (
                      <span className="text-xs font-normal text-stone-500">(you)</span>
                    )}
                  </span>
                  <span className="shrink-0 text-sm font-semibold tabular-nums text-stone-800 dark:text-stone-100">
                    {entry.points} pts
                  </span>
                </div>
              ))}
              {credits && credits.me.rank > 5 && (
                <Link
                  to="/team"
                  className="flex items-center gap-3 px-5 py-2.5 text-sm transition hover:bg-stone-50 dark:hover:bg-stone-800/50"
                >
                  <span className="w-5 shrink-0 font-semibold tabular-nums text-stone-400">{credits.me.rank}</span>
                  <span className="min-w-0 flex-1 truncate font-medium text-stone-900 dark:text-stone-100">You</span>
                  <span className="shrink-0 font-semibold tabular-nums text-stone-800 dark:text-stone-100">
                    {credits.me.points} pts
                  </span>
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
                <Link
                  key={event.event_id}
                  to={`/events/${event.event_id}`}
                  className="block px-5 py-3.5 transition hover:bg-stone-50/80 dark:hover:bg-stone-800/50"
                >
                  <div className="flex items-center justify-between gap-3">
                    <span className="flex min-w-0 items-center gap-2 truncate text-sm font-medium text-stone-900 dark:text-stone-100">
                      <CalendarDays className="h-3.5 w-3.5 shrink-0 text-stone-400" aria-hidden />
                      {event.name}
                    </span>
                    <Badge value={event.status} className="shrink-0" />
                  </div>
                  <ProgressBar
                    completed={event.progress?.completed ?? 0}
                    total={event.progress?.total ?? 0}
                    className="mt-2"
                  />
                </Link>
              ))}
            </div>
          </Card>

          {/* Team-wide lists stay behind the organizer gate. */}
          <AdminOnly>
            <Card>
              <CardHeader title="Upcoming deadlines (14 days)" />
              <div className="divide-y divide-stone-100 dark:divide-stone-800">
                {data.upcoming_deadlines.length === 0 && (
                  <p className="px-5 py-6 text-sm text-stone-500">No deadlines in the next two weeks.</p>
                )}
                {data.upcoming_deadlines.map((task) => (
                  <Link
                    key={task.task_id}
                    to={`/tasks/${task.task_id}`}
                    className="block px-5 py-3.5 transition hover:bg-stone-50/80 dark:hover:bg-stone-800/50"
                  >
                    <div className="flex items-center justify-between gap-3">
                      <p className="min-w-0 truncate text-sm font-medium text-stone-900 dark:text-stone-100">
                        {task.title}
                      </p>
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
                {data.activity.length === 0 && (
                  <p className="px-5 py-6 text-sm text-stone-500">No activity recorded yet.</p>
                )}
                {data.activity.map((entry) => (
                  <div key={entry.activity_id} className="px-5 py-3">
                    <p className="break-words text-sm text-stone-700 [overflow-wrap:anywhere] dark:text-stone-300">
                      {entry.description}
                    </p>
                    <p className="mt-0.5 text-xs text-stone-400">{timeAgo(entry.timestamp)}</p>
                  </div>
                ))}
              </div>
            </Card>
          </AdminOnly>
        </div>

        <AdminOnly>
          {departmentCards.length > 0 && (
            <Card>
              <CardHeader title="Department progress" />
              <div className="grid gap-4 p-5 sm:grid-cols-2">
                {departmentCards.map((department) => (
                  <div
                    key={department.department_id}
                    className="rounded-lg border border-stone-200 p-3.5 dark:border-stone-800"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <p className="min-w-0 truncate text-sm font-medium text-stone-900 dark:text-stone-100">
                        {department.name}
                      </p>
                      <span className="shrink-0 text-xs text-stone-500">{department.member_count ?? 0} members</span>
                    </div>
                    <p className="mt-0.5 text-xs text-stone-500">Coordinator: {department.coordinator_name || "—"}</p>
                    <ProgressBar
                      completed={department.progress?.completed ?? 0}
                      total={department.progress?.total ?? 0}
                      className="mt-2.5"
                    />
                  </div>
                ))}
              </div>
            </Card>
          )}
        </AdminOnly>
      </section>
    </div>
  );
}
