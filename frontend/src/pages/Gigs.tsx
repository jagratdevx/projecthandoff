import { useMemo, useState, type FormEvent, type ReactNode } from "react";
import { Link } from "react-router-dom";
import {
  Briefcase,
  CalendarClock,
  Check,
  Clock,
  ExternalLink,
  Info,
  Plus,
  RotateCcw,
  Send,
  Sparkles,
} from "lucide-react";
import { api } from "../api/client";
import type { Department, Gig, GigCreateRequest, GigStatus } from "../api/types";
import { useResource } from "../hooks/useResource";
import { useReadOnly } from "../hooks/useReadOnly";
import { useVolunteerMode } from "../hooks/useVolunteerMode";
import { useAuth } from "../state/AuthContext";
import { useToast } from "../state/ToastContext";
import { AdminOnly } from "../components/AdminOnly";
import {
  Button,
  Card,
  CardHeader,
  EmptyState,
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

interface GigForm {
  title: string;
  description: string;
  requirements: string;
  points: string;
  department_id: string;
  deadline: string;
  effort: string;
}

type StatusFilter = "open" | "mine" | "review" | "approved";
type PointsSort = "high" | "low" | "newest";

const EMPTY_GIG: GigForm = {
  title: "",
  description: "",
  requirements: "",
  points: "10",
  department_id: "",
  deadline: "",
  effort: "",
};

const NEW_GIG_WINDOW_MS = 3 * 24 * 60 * 60 * 1000;

function isNewGig(gig: Gig): boolean {
  const created = new Date(gig.created_at ?? "").getTime();
  return Number.isFinite(created) && Date.now() - created < NEW_GIG_WINDOW_MS;
}

const newestFirst = (a: Gig, b: Gig) => (b.created_at ?? "").localeCompare(a.created_at ?? "");

const DAY_MS = 86_400_000;

/** Whole days from today until a YYYY-MM-DD deadline; negative when overdue. */
function daysUntil(deadline?: string): number | null {
  if (!deadline) return null;
  const date = new Date(deadline.length <= 10 ? `${deadline}T00:00:00` : deadline);
  if (Number.isNaN(date.getTime())) return null;
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  return Math.round((date.getTime() - today) / DAY_MS);
}

function DeadlinePill({ deadline, muted = false }: { deadline?: string; muted?: boolean }) {
  const days = daysUntil(deadline);
  if (days === null) return null;
  let tone = "bg-stone-100 text-stone-600 ring-stone-500/15 dark:bg-stone-800 dark:text-stone-300 dark:ring-stone-400/20";
  let label = `Due ${formatDate(deadline)}`;
  if (!muted && days < 0) {
    tone = "bg-red-50 text-red-700 ring-red-600/15 dark:bg-red-500/10 dark:text-red-300 dark:ring-red-400/20";
    label = days === -1 ? "Overdue by 1 day" : `Overdue by ${Math.abs(days)} days`;
  } else if (!muted && days === 0) {
    tone = "bg-amber-50 text-amber-700 ring-amber-600/15 dark:bg-amber-500/10 dark:text-amber-300 dark:ring-amber-400/20";
    label = "Due today";
  } else if (!muted && days <= 3) {
    tone = "bg-amber-50 text-amber-800 ring-amber-600/15 dark:bg-amber-500/10 dark:text-amber-200 dark:ring-amber-400/20";
    label = `Due in ${days} day${days === 1 ? "" : "s"}`;
  }
  return (
    <span
      className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-1 text-[11px] font-medium ring-1 ring-inset ${tone}`}
    >
      <CalendarClock className="h-3 w-3" aria-hidden /> {label}
    </span>
  );
}

const GIG_STATUS_STYLES: Record<GigStatus, string> = {
  open: "bg-brand-50 text-brand-700 ring-brand-600/15 dark:bg-brand-500/10 dark:text-brand-300 dark:ring-brand-400/20",
  reopened: "bg-amber-50 text-amber-700 ring-amber-600/15 dark:bg-amber-500/10 dark:text-amber-300 dark:ring-amber-400/20",
  claimed: "bg-blue-50 text-blue-700 ring-blue-600/15 dark:bg-blue-500/10 dark:text-blue-300 dark:ring-blue-400/20",
  submitted: "bg-violet-50 text-violet-700 ring-violet-600/15 dark:bg-violet-500/10 dark:text-violet-300 dark:ring-violet-400/20",
  approved: "bg-emerald-50 text-emerald-700 ring-emerald-600/15 dark:bg-emerald-500/10 dark:text-emerald-300 dark:ring-emerald-400/20",
};

function GigStatusPill({ status }: { status: GigStatus }) {
  const label = status.charAt(0).toUpperCase() + status.slice(1);
  return (
    <span
      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-[11px] font-semibold tracking-[0.01em] ring-1 ring-inset ${
        GIG_STATUS_STYLES[status] ?? GIG_STATUS_STYLES.open
      }`}
    >
      <span className="h-1.5 w-1.5 rounded-full bg-current opacity-60" aria-hidden />
      {label}
    </span>
  );
}

function NewBadge() {
  return (
    <span className="inline-flex items-center rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.06em] text-emerald-700 ring-1 ring-inset ring-emerald-600/15 dark:bg-emerald-500/10 dark:text-emerald-300 dark:ring-emerald-400/20">
      New
    </span>
  );
}

function PointsPill({ points }: { points: number }) {
  return (
    <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-brand-700 px-2.5 py-1 text-[11px] font-semibold tabular-nums text-white shadow-sm ring-1 ring-inset ring-white/15">
      <Sparkles className="h-3 w-3" aria-hidden />
      {points} pts
    </span>
  );
}

function GigRow({
  gig,
  meta,
  actions,
  highlight = false,
  showTaskLink = false,
  showReopenedNote = false,
}: {
  gig: Gig;
  meta?: string;
  actions?: ReactNode;
  highlight?: boolean;
  showTaskLink?: boolean;
  showReopenedNote?: boolean;
}) {
  const details = [meta, gig.claimed_by_name ? `claimed by ${gig.claimed_by_name}` : "", `posted ${formatDate(gig.created_at)}`]
    .filter(Boolean)
    .join(" · ");
  return (
    <div className="flex flex-wrap items-start justify-between gap-3 px-5 py-4">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-sm font-semibold text-stone-900 dark:text-stone-100">{gig.title}</p>
          <GigStatusPill status={gig.status} />
          {highlight && <NewBadge />}
        </div>
        {gig.description && (
          <p className="mt-1 text-sm leading-relaxed text-stone-600 dark:text-stone-300">{gig.description}</p>
        )}
        {gig.requirements && (
          <p className="mt-1.5 text-xs leading-relaxed text-stone-500 dark:text-stone-400">
            <span className="font-medium text-stone-600 dark:text-stone-300">Needs:</span> {gig.requirements}
          </p>
        )}
        {(gig.effort || gig.deadline) && (
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {gig.effort && (
              <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-stone-100 px-2.5 py-1 text-[11px] font-medium text-stone-600 ring-1 ring-inset ring-stone-500/15 dark:bg-stone-800 dark:text-stone-300 dark:ring-stone-400/20">
                <Clock className="h-3 w-3" aria-hidden /> {gig.effort}
              </span>
            )}
            <DeadlinePill deadline={gig.deadline} muted={gig.status === "approved"} />
          </div>
        )}
        {gig.status === "reopened" && showReopenedNote && (
          <p className="mt-2 rounded-lg bg-amber-50 px-2.5 py-1.5 text-xs leading-relaxed text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
            Back on the board — there was no progress for 48 hours. Your task is still yours, and you keep it if
            someone else picks the gig up.
          </p>
        )}
        {details && <p className="mt-1.5 text-xs text-stone-500 dark:text-stone-400">{details}</p>}
      </div>
      <div className="flex shrink-0 flex-col items-end gap-2">
        <PointsPill points={gig.points} />
        {actions}
        {showTaskLink && gig.task_id && (
          <Link
            to={`/tasks/${gig.task_id}`}
            className="inline-flex min-h-11 items-center gap-1 rounded-lg px-2 text-xs font-semibold text-brand-700 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 dark:text-brand-300"
          >
            <ExternalLink className="h-3.5 w-3.5" aria-hidden /> Open task
          </Link>
        )}
      </div>
    </div>
  );
}

export function Gigs() {
  const { user } = useAuth();
  const toast = useToast();
  const volunteer = useVolunteerMode();
  const readOnly = useReadOnly();
  const canLead = !volunteer;

  const { data: gigs, loading, error, reload } = useResource<Gig[]>(() => api("/api/gigs"), [], 15000);
  const { data: departments } = useResource<Department[]>(() => api("/api/departments"), [], 60000);

  const [busy, setBusy] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState<GigForm>(EMPTY_GIG);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("open");
  const [departmentFilter, setDepartmentFilter] = useState("");
  const [sort, setSort] = useState<PointsSort>("newest");
  const [claimTarget, setClaimTarget] = useState<Gig | null>(null);

  const departmentName = (gig: Gig) =>
    gig.department_name ?? departments?.find((department) => department.department_id === gig.department_id)?.name;

  const filteredGigs = useMemo(
    () => (gigs ?? []).filter((gig) => !departmentFilter || gig.department_id === departmentFilter),
    [gigs, departmentFilter],
  );

  const { board, myGigs, mySubmitted, myApproved, review, history } = useMemo(() => {
    const isMine = (gig: Gig) => !!user && gig.claimed_by === user.user_id;
    const sortGigs = (list: Gig[]) => {
      const next = [...list];
      if (sort === "high" || sort === "low") {
        next.sort((a, b) => (sort === "high" ? b.points - a.points : a.points - b.points) || newestFirst(a, b));
        return next;
      }
      // Newest first, keeping open gigs ahead of reopened ones.
      next.sort((a, b) => {
        if (a.status !== b.status) {
          if (a.status === "open") return -1;
          if (b.status === "open") return 1;
        }
        return newestFirst(a, b);
      });
      return next;
    };
    const mine = filteredGigs.filter((gig) => isMine(gig) && gig.status !== "open");
    return {
      board: sortGigs(filteredGigs.filter((gig) => gig.status === "open" || gig.status === "reopened")),
      myGigs: sortGigs(mine),
      mySubmitted: mine.filter((gig) => gig.status === "submitted"),
      myApproved: mine.filter((gig) => gig.status === "approved"),
      review: filteredGigs.filter((gig) => gig.status === "submitted" && !isMine(gig)).sort(newestFirst),
      history: filteredGigs.filter((gig) => gig.status === "approved" && !isMine(gig)).sort(newestFirst),
    };
  }, [filteredGigs, user, sort]);

  const act = async (
    gig: Gig,
    action: "claim" | "submit" | "approve" | "reopen",
    success: string,
  ): Promise<boolean> => {
    if (readOnly || busy !== null) return false;
    setBusy(`${gig.gig_id}:${action}`);
    try {
      await api(`/api/gigs/${gig.gig_id}/${action}`, { method: "POST" });
      toast.push("success", success);
      await reload();
      return true;
    } catch (err) {
      toast.push("error", err instanceof Error ? err.message : "That action did not go through");
      return false;
    } finally {
      setBusy(null);
    }
  };

  const confirmClaim = async () => {
    if (!claimTarget) return;
    const ok = await act(claimTarget, "claim", "Gig claimed — a task was added to your Tasks.");
    if (ok) {
      setClaimTarget(null);
      setStatusFilter("mine");
    }
  };

  const create = async (event: FormEvent) => {
    event.preventDefault();
    const points = Number(form.points);
    setFormError(null);
    if (!Number.isFinite(points) || points < 1) {
      setFormError("Points must be a positive number");
      return;
    }
    setSaving(true);
    const payload: GigCreateRequest = {
      title: form.title.trim(),
      description: form.description.trim(),
      requirements: form.requirements.trim(),
      points,
      department_id: form.department_id || undefined,
      deadline: form.deadline || undefined,
      effort: form.effort.trim() || undefined,
    };
    try {
      await api<Gig>("/api/gigs", { method: "POST", body: payload });
      toast.push("success", "Gig posted — volunteers can claim it now");
      setCreateOpen(false);
      setForm(EMPTY_GIG);
      void reload();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Could not post the gig");
    } finally {
      setSaving(false);
    }
  };

  const isBusy = (gig: Gig, action: string) => busy === `${gig.gig_id}:${action}`;

  const actionsFor = (gig: Gig, scope: "board" | "mine" | "review" | "history") => {
    if (readOnly) return null;
    if (scope === "board") {
      return (
        <Button
          variant="secondary"
          className="px-3 py-1.5 text-xs"
          disabled={busy !== null}
          onClick={() => setClaimTarget(gig)}
        >
          Claim gig
        </Button>
      );
    }
    if (scope === "mine") {
      if (gig.status === "reopened") {
        return (
          <span className="inline-flex items-center rounded-full bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-700 ring-1 ring-inset ring-amber-600/15 dark:bg-amber-500/10 dark:text-amber-300 dark:ring-amber-400/20">
            Back on the board
          </span>
        );
      }
      if (gig.status === "claimed") {
        return (
          <Button
            className="px-3 py-1.5 text-xs"
            loading={isBusy(gig, "submit")}
            disabled={busy !== null}
            onClick={() => void act(gig, "submit", "Submitted to your coordinator for review.")}
          >
            <Send className="h-3.5 w-3.5" aria-hidden /> Submit for review
          </Button>
        );
      }
      if (gig.status === "submitted") {
        return (
          <span className="inline-flex items-center rounded-full bg-violet-50 px-2.5 py-1 text-[11px] font-semibold text-violet-700 ring-1 ring-inset ring-violet-600/15 dark:bg-violet-500/10 dark:text-violet-300 dark:ring-violet-400/20">
            Awaiting coordinator approval
          </span>
        );
      }
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-700 ring-1 ring-inset ring-emerald-600/15 dark:bg-emerald-500/10 dark:text-emerald-300 dark:ring-emerald-400/20">
          <Check className="h-3 w-3" aria-hidden /> Approved — points awarded
        </span>
      );
    }
    if (scope === "review") {
      return (
        <div className="flex flex-wrap justify-end gap-2">
          <Button
            className="px-3 py-1.5 text-xs"
            loading={isBusy(gig, "approve")}
            disabled={busy !== null}
            onClick={() => void act(gig, "approve", "Approved — points awarded to the claimant.")}
          >
            <Check className="h-3.5 w-3.5" aria-hidden /> Approve
          </Button>
          <Button
            variant="secondary"
            className="px-3 py-1.5 text-xs"
            loading={isBusy(gig, "reopen")}
            disabled={busy !== null}
            onClick={() => void act(gig, "reopen", "Gig reopened — it is back on the community board.")}
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden /> Reopen
          </Button>
        </div>
      );
    }
    return (
      <Button
        variant="secondary"
        className="px-3 py-1.5 text-xs"
        loading={isBusy(gig, "reopen")}
        disabled={busy !== null}
        onClick={() => void act(gig, "reopen", "Gig reopened — it is back on the community board.")}
      >
        <RotateCcw className="h-3.5 w-3.5" aria-hidden /> Reopen
      </Button>
    );
  };

  const hasAnyGigs = (gigs ?? []).length > 0;
  const hasMine = (gigs ?? []).some((gig) => !!user && gig.claimed_by === user.user_id);

  const renderList = (list: Gig[], scope: "board" | "mine" | "review" | "history") => (
    <div className="divide-y divide-stone-100 dark:divide-stone-800">
      {list.map((gig) => (
        <GigRow
          key={gig.gig_id}
          gig={gig}
          meta={departmentName(gig)}
          highlight={scope === "board" && isNewGig(gig)}
          showTaskLink={scope === "mine"}
          showReopenedNote={scope === "mine"}
          actions={actionsFor(gig, scope)}
        />
      ))}
    </div>
  );

  const noMatch = (fallback: string) =>
    departmentFilter ? "No gigs match this department filter." : fallback;

  return (
    <div>
      <PageHeader
        title="Gigs"
        subtitle={
          volunteer
            ? "Small jobs you can claim, finish in your own time, and earn credits for"
            : "Small jobs anyone can claim — review completed work and keep the board moving"
        }
        actions={
          <AdminOnly>
            <Button onClick={() => setCreateOpen(true)}>
              <Plus className="h-4 w-4" aria-hidden /> New gig
            </Button>
          </AdminOnly>
        }
      />

      {readOnly && (
        <div className="mb-6 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200">
          This event is archived, so the gig board is read-only.
        </div>
      )}

      <div className="mb-6 flex items-start gap-2.5 rounded-xl border border-stone-200/80 bg-white/60 px-4 py-3 dark:border-stone-800/80 dark:bg-white/[0.02]">
        <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-brand-600 dark:text-brand-300" aria-hidden />
        <p className="text-sm leading-relaxed text-stone-600 dark:text-stone-300">
          Gigs are open tasks you can claim. Check the effort and deadline, submit when done, and a coordinator
          approves your points.
        </p>
      </div>

      {loading && !gigs ? (
        <SkeletonList rows={4} />
      ) : error && !gigs ? (
        <p className="text-sm text-red-600 dark:text-red-400">{error}</p>
      ) : !hasAnyGigs ? (
        <EmptyState
          icon={<Briefcase className="h-10 w-10" aria-hidden />}
          title="No gigs yet"
          description={
            volunteer
              ? "Check back soon — new small jobs appear here as leadership posts them."
              : "Post a small job volunteers can claim on their own time."
          }
          action={
            <AdminOnly>
              <Button onClick={() => setCreateOpen(true)}>
                <Plus className="h-4 w-4" aria-hidden /> New gig
              </Button>
            </AdminOnly>
          }
        />
      ) : (
        <div className="space-y-6">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
            <Tabs<StatusFilter>
              tabs={[
                { id: "open", label: "Open", count: board.length },
                { id: "mine", label: "My gigs", count: myGigs.length },
                {
                  id: "review",
                  label: "Awaiting review",
                  count: canLead ? review.length : mySubmitted.length,
                },
                {
                  id: "approved",
                  label: "Approved",
                  count: canLead ? history.length : myApproved.length,
                },
              ]}
              value={statusFilter}
              onChange={setStatusFilter}
            />
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:w-[420px]">
              <Field label="Department">
                <Select value={departmentFilter} onChange={(e) => setDepartmentFilter(e.target.value)}>
                  <option value="">All departments</option>
                  {(departments ?? []).map((department) => (
                    <option key={department.department_id} value={department.department_id}>
                      {department.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Sort by">
                <Select value={sort} onChange={(e) => setSort(e.target.value as PointsSort)}>
                  <option value="newest">Newest first</option>
                  <option value="high">Points: high to low</option>
                  <option value="low">Points: low to high</option>
                </Select>
              </Field>
            </div>
          </div>

          {statusFilter === "open" && (
            <Card className="overflow-hidden">
              <CardHeader title={`Open gigs (${board.length})`} />
              {board.length === 0 ? (
                <p className="px-5 py-6 text-sm text-stone-500 dark:text-stone-400">
                  {noMatch("Nothing open right now. Claimed gigs are being worked on — check back soon.")}
                </p>
              ) : (
                renderList(board, "board")
              )}
            </Card>
          )}

          {statusFilter === "mine" && (
            <Card className="editorial-accent overflow-hidden">
              <CardHeader title={`My gigs (${myGigs.length})`} />
              {myGigs.length === 0 ? (
                <div className="p-5">
                  {departmentFilter || hasMine ? (
                    <p className="text-sm text-stone-500 dark:text-stone-400">
                      {noMatch("You haven't claimed any gigs yet.")}
                    </p>
                  ) : (
                    <EmptyState
                      icon={<Briefcase className="h-8 w-8" aria-hidden />}
                      title="No gigs claimed yet"
                      description="Gigs you claim show up here with their status — claimed, submitted, and approved. If one goes quiet, it returns to the board while you keep the task."
                      action={
                        <Button variant="secondary" onClick={() => setStatusFilter("open")}>
                          Browse open gigs
                        </Button>
                      }
                    />
                  )}
                </div>
              ) : (
                renderList(myGigs, "mine")
              )}
            </Card>
          )}

          {statusFilter === "review" &&
            (canLead ? (
              <Card className="overflow-hidden">
                <CardHeader title={`Waiting for review (${review.length})`} />
                {review.length === 0 ? (
                  <p className="px-5 py-6 text-sm text-stone-500 dark:text-stone-400">
                    {noMatch("Nothing waiting for review right now.")}
                  </p>
                ) : (
                  renderList(review, "review")
                )}
              </Card>
            ) : (
              <Card className="overflow-hidden">
                <CardHeader title={`Awaiting approval (${mySubmitted.length})`} />
                {mySubmitted.length === 0 ? (
                  <p className="px-5 py-6 text-sm text-stone-500 dark:text-stone-400">
                    {noMatch("You have no gigs waiting for approval right now.")}
                  </p>
                ) : (
                  renderList(mySubmitted, "mine")
                )}
              </Card>
            ))}

          {statusFilter === "approved" &&
            (canLead ? (
              <Card className="overflow-hidden">
                <CardHeader title={`Approved by the team (${history.length})`} />
                {history.length === 0 ? (
                  <p className="px-5 py-6 text-sm text-stone-500 dark:text-stone-400">
                    {noMatch("No approved gigs yet — completed work will appear here.")}
                  </p>
                ) : (
                  renderList(history, "history")
                )}
              </Card>
            ) : (
              <Card className="overflow-hidden">
                <CardHeader title={`Approved gigs (${myApproved.length})`} />
                {myApproved.length === 0 ? (
                  <p className="px-5 py-6 text-sm text-stone-500 dark:text-stone-400">
                    {noMatch("No approved gigs yet — points land here once a coordinator signs off.")}
                  </p>
                ) : (
                  renderList(myApproved, "mine")
                )}
              </Card>
            ))}
        </div>
      )}

      <Modal
        open={!!claimTarget}
        onClose={() => {
          if (!claimTarget || !isBusy(claimTarget, "claim")) setClaimTarget(null);
        }}
        title="Claim this gig"
      >
        {claimTarget && (
          <div className="space-y-4">
            <div className="rounded-xl border border-stone-200/80 bg-stone-50/60 px-4 py-3 dark:border-stone-800/80 dark:bg-white/[0.02]">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <p className="min-w-0 text-sm font-semibold text-stone-900 dark:text-stone-100">{claimTarget.title}</p>
                <PointsPill points={claimTarget.points} />
              </div>
              {departmentName(claimTarget) && (
                <p className="mt-1 text-xs text-stone-500 dark:text-stone-400">{departmentName(claimTarget)}</p>
              )}
            </div>
            <div className="space-y-2 rounded-xl border border-stone-200/80 bg-stone-50/60 px-4 py-3 text-sm leading-relaxed text-stone-600 dark:border-stone-800/80 dark:bg-white/[0.02] dark:text-stone-300">
              <p className="flex items-start gap-2">
                <Info className="mt-0.5 h-4 w-4 shrink-0 text-brand-600 dark:text-brand-300" aria-hidden />
                <span>
                  Claiming adds this gig to <span className="font-semibold text-stone-800 dark:text-stone-100">My gigs</span>{" "}
                  and creates a task in <span className="font-semibold text-stone-800 dark:text-stone-100">Tasks</span> so
                  you can track progress.
                </span>
              </p>
              <p className="pl-6">
                If there's no progress for 48 hours, the gig goes back on the board for someone else — you keep your
                task and get a notification.
              </p>
              <p className="pl-6">
                When the work is done, submit it for a coordinator to approve your points.
              </p>
            </div>
            <div className="flex flex-wrap justify-end gap-2 pt-1">
              <Button
                variant="secondary"
                onClick={() => setClaimTarget(null)}
                disabled={!!claimTarget && isBusy(claimTarget, "claim")}
              >
                Cancel
              </Button>
              <Button loading={!!claimTarget && isBusy(claimTarget, "claim")} onClick={() => void confirmClaim()}>
                Claim gig
              </Button>
            </div>
          </div>
        )}
      </Modal>

      <AdminOnly>
        <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="Post a gig" wide>
          <form onSubmit={(event) => void create(event)} className="space-y-4">
            {formError && (
              <p role="alert" className="text-sm text-red-600 dark:text-red-400">
                {formError}
              </p>
            )}
            <Field label="Title">
              <Input
                required
                value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
                placeholder="Take photos at the bake sale"
              />
            </Field>
            <Field label="Description" hint="What the job involves, in plain language.">
              <Textarea
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
                placeholder="Snap a few pictures of the stall and the volunteers, then share them with the team."
              />
            </Field>
            <Field label="Requirements" hint="Optional — skills, tools or time needed.">
              <Textarea
                value={form.requirements}
                onChange={(e) => setForm({ ...form, requirements: e.target.value })}
                placeholder="A phone camera; about 30 minutes"
              />
            </Field>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <Field label="Points" hint="Credits earned when leadership approves the work.">
                <Input
                  required
                  type="number"
                  min={1}
                  step={1}
                  value={form.points}
                  onChange={(e) => setForm({ ...form, points: e.target.value })}
                />
              </Field>
              <Field label="Deadline" hint="Optional — the date it should be done by.">
                <Input
                  type="date"
                  value={form.deadline}
                  onChange={(e) => setForm({ ...form, deadline: e.target.value })}
                />
              </Field>
              <Field label="Department" hint="Optional — who the gig is best suited for.">
                <Select
                  value={form.department_id}
                  onChange={(e) => setForm({ ...form, department_id: e.target.value })}
                >
                  <option value="">Anyone</option>
                  {(departments ?? []).map((department) => (
                    <option key={department.department_id} value={department.department_id}>
                      {department.name}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
            <Field
              label="Estimated effort"
              hint="Optional — a rough idea helps volunteers pick work that fits."
            >
              <Input
                value={form.effort}
                onChange={(e) => setForm({ ...form, effort: e.target.value })}
                placeholder="2–3 hours"
                maxLength={40}
              />
            </Field>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="secondary" onClick={() => setCreateOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" loading={saving}>
                Post gig
              </Button>
            </div>
          </form>
        </Modal>
      </AdminOnly>
    </div>
  );
}
