import { useMemo, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { ArrowLeftRight, ArrowRight, Check, FileText, Info, MessageCircleQuestion, X } from "lucide-react";
import { api } from "../api/client";
import type { Handover } from "../api/types";
import { useResource } from "../hooks/useResource";
import { useVolunteerMode } from "../hooks/useVolunteerMode";
import { useAuth } from "../state/AuthContext";
import { useToast } from "../state/ToastContext";
import {
  Badge,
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
import { formatDate, timeAgo } from "../lib/format";

const STATUS_FILTERS = ["All", "pending", "clarification_requested", "accepted", "rejected", "cancelled"] as const;
const VOLUNTEER_FILTERS = ["pending", "clarification_requested", "accepted", "rejected", "All"] as const;

type StatusFilter = (typeof STATUS_FILTERS)[number];
type Direction = "incoming" | "outgoing" | "team";
type InlineAction = "reject" | "clarify";

const STATUS_LABELS: Record<string, string> = {
  pending: "Waiting",
  clarification_requested: "Question",
  accepted: "Accepted",
  rejected: "Declined",
  cancelled: "Cancelled",
  draft: "Draft",
};

const STATUS_TONES: Record<string, string> = {
  pending: "bg-amber-50 text-amber-700 ring-amber-600/15 dark:bg-amber-500/10 dark:text-amber-300 dark:ring-amber-400/20",
  clarification_requested: "bg-blue-50 text-blue-700 ring-blue-600/15 dark:bg-blue-500/10 dark:text-blue-300 dark:ring-blue-400/20",
  accepted: "bg-emerald-50 text-emerald-700 ring-emerald-600/15 dark:bg-emerald-500/10 dark:text-emerald-300 dark:ring-emerald-400/20",
  rejected: "bg-red-50 text-red-700 ring-red-600/15 dark:bg-red-500/10 dark:text-red-300 dark:ring-red-400/20",
  cancelled: "bg-stone-100 text-stone-500 ring-stone-500/15 dark:bg-stone-800 dark:text-stone-400 dark:ring-stone-400/20",
  draft: "border border-dashed border-stone-300 bg-transparent text-stone-600 ring-transparent dark:border-stone-600 dark:text-stone-300",
};

function HandoverBadge({ status, className = "" }: { status: string; className?: string }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-[11px] font-medium ring-1 ring-inset ${STATUS_TONES[status] ?? STATUS_TONES.cancelled} ${className}`}
    >
      <span className="h-1.5 w-1.5 rounded-full bg-current opacity-70" aria-hidden />
      {STATUS_LABELS[status] ?? status.replace(/_/g, " ")}
    </span>
  );
}

export function Handovers() {
  const { user } = useAuth();
  const toast = useToast();
  const volunteer = useVolunteerMode();
  const [direction, setDirection] = useState<Direction>("incoming");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>(volunteer ? "pending" : "All");
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState("all");

  const endpoint = useMemo(() => {
    const params = new URLSearchParams({ direction });
    if (statusFilter !== "All") params.set("status", statusFilter);
    return `/api/handovers?${params.toString()}`;
  }, [direction, statusFilter]);

  const { data, loading, error, reload } = useResource<Handover[]>(() => api(endpoint), [endpoint], 15000);
  // Drafts are private to their author, so they get their own section rather
  // than appearing in the inbox tabs.
  const { data: drafts, reload: reloadDrafts } = useResource<Handover[]>(
    () => (user ? api("/api/handovers?direction=outgoing&status=draft") : Promise.resolve([])),
    [user?.user_id],
    15000,
  );

  const [acceptingId, setAcceptingId] = useState<string | null>(null);
  const [actionTarget, setActionTarget] = useState<{ handover: Handover; kind: InlineAction } | null>(null);
  const [actionText, setActionText] = useState("");
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const handovers = useMemo(() => (data ?? []).filter((h) => h.status !== "draft"), [data]);
  const myDrafts = useMemo(() => drafts ?? [], [drafts]);

  const scopes = useMemo(() => {
    const found = new Map<string, string>();
    handovers.forEach((h) => {
      if (h.department_id) found.set(h.department_id, h.department_name || "Department");
    });
    return Array.from(found, ([id, name]) => ({ id, name }));
  }, [handovers]);

  const filtered = useMemo(() => {
    let list = handovers;
    if (scope === "main") {
      list = list.filter((h) => !h.department_id);
    } else if (scope !== "all") {
      list = list.filter((h) => h.department_id === scope);
    }
    if (query.trim()) {
      const needle = query.toLowerCase();
      list = list.filter(
        (h) =>
          (h.task_title ?? "").toLowerCase().includes(needle) ||
          (h.previous_owner_name ?? "").toLowerCase().includes(needle) ||
          (h.proposed_owner_name ?? "").toLowerCase().includes(needle),
      );
    }
    return list;
  }, [handovers, query, scope]);

  const reloadAll = async () => {
    await Promise.all([reload(), reloadDrafts()]);
  };

  const accept = async (handover: Handover) => {
    if (acceptingId) return;
    setAcceptingId(handover.handover_id);
    try {
      await api(`/api/handovers/${handover.handover_id}/accept`, { method: "POST" });
      toast.push("success", "Handover accepted — the previous owner and coordinators can see it.");
      await reloadAll();
    } catch (err) {
      toast.push("error", err instanceof Error ? err.message : "Could not accept the handover");
    } finally {
      setAcceptingId(null);
    }
  };

  const openAction = (handover: Handover, kind: InlineAction) => {
    setActionTarget({ handover, kind });
    setActionText("");
    setActionError(null);
  };

  const runAction = async (event: FormEvent) => {
    event.preventDefault();
    if (!actionTarget || !actionText.trim() || actionBusy) return;
    setActionBusy(true);
    setActionError(null);
    try {
      if (actionTarget.kind === "reject") {
        await api(`/api/handovers/${actionTarget.handover.handover_id}/reject`, {
          method: "POST",
          body: { reason: actionText.trim() },
        });
        toast.push(
          "success",
          "Handover declined — your reason is posted to the task for the previous owner.",
        );
      } else {
        await api(`/api/handovers/${actionTarget.handover.handover_id}/clarify`, {
          method: "POST",
          body: { question: actionText.trim() },
        });
        toast.push("success", "Your message was sent to the other member and coordinators.");
      }
      setActionTarget(null);
      setActionText("");
      await reloadAll();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "That action did not go through");
    } finally {
      setActionBusy(false);
    }
  };

  return (
    <div>
      <PageHeader
        title="Handover inbox"
        subtitle={volunteer ? "Tasks handed to you, and questions waiting on you" : "Responsibility transfers with full context"}
      />

      <div className="mb-6 flex items-start gap-3 rounded-xl border border-stone-200 bg-stone-50/80 px-4 py-3 dark:border-stone-800 dark:bg-stone-900/60">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-brand-600 dark:text-brand-400" aria-hidden />
        <p className="text-sm leading-relaxed text-stone-600 dark:text-stone-300">
          A handover transfers a task with context. Accept, ask a question, or decline — drafts stay private to you
          until you send them.
        </p>
      </div>

      {myDrafts.length > 0 && (
        <Card className="mb-6 overflow-hidden">
          <CardHeader
            title={`Your drafts (${myDrafts.length})`}
            action={<span className="text-xs text-stone-500 dark:text-stone-400">Only you can see these until you send them</span>}
          />
          <div className="divide-y divide-stone-100 dark:divide-stone-800">
            {myDrafts.map((draft) => (
              <div key={draft.handover_id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link
                      to={`/handovers/${draft.handover_id}`}
                      className="truncate text-sm font-medium text-stone-900 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 dark:text-stone-100"
                    >
                      {draft.task_title || "Task handover"}
                    </Link>
                    <HandoverBadge status="draft" className="shrink-0" />
                  </div>
                  <p className="mt-0.5 text-xs text-stone-500 dark:text-stone-400">
                    to {draft.proposed_owner_name ?? "a team member"} · saved {timeAgo(draft.created_at)}
                  </p>
                </div>
                <Link to={`/handovers/${draft.handover_id}`}>
                  <Button variant="secondary" className="min-h-11 px-3 py-1.5 text-xs">
                    <FileText className="h-3.5 w-3.5" aria-hidden /> Continue draft
                  </Button>
                </Link>
              </div>
            ))}
          </div>
        </Card>
      )}

      <div className="mb-5 space-y-3">
        <Tabs<Direction>
          tabs={[
            { id: "incoming", label: "Incoming", count: handovers.filter((h) => h.proposed_owner_id === user?.user_id).length },
            { id: "outgoing", label: "Outgoing" },
            ...(volunteer ? [] : [{ id: "team" as const, label: "All team" }]),
          ]}
          value={direction}
          onChange={setDirection}
        />
        <div>
          <p className="eyebrow mb-2">{volunteer ? "Your queue" : "Status"}</p>
          <div className="flex flex-wrap items-center gap-2">
            {(volunteer ? VOLUNTEER_FILTERS : STATUS_FILTERS).map((status) => (
              <button
                key={status}
                onClick={() => setStatusFilter(status)}
                aria-pressed={statusFilter === status}
                className={`rounded-full px-3 py-1.5 text-xs font-medium transition ${
                  statusFilter === status
                    ? "bg-brand-600 text-white"
                    : "bg-stone-100 text-stone-600 hover:bg-stone-200 dark:bg-stone-800 dark:text-stone-300 dark:hover:bg-stone-700"
                }`}
              >
                {STATUS_LABELS[status] ?? status.replace(/_/g, " ")}
              </button>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {!volunteer && (
            <Select
              value={scope}
              onChange={(e) => setScope(e.target.value)}
              className="w-full sm:w-44"
              aria-label="Filter by department"
            >
              <option value="all">All scopes</option>
              <option value="main">Main team</option>
              {scopes.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.name}
                </option>
              ))}
            </Select>
          )}
          <Input
            placeholder="Search handovers…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="w-full sm:ml-auto sm:max-w-xs"
            aria-label="Search handovers"
          />
        </div>
      </div>

      <div className="mb-3 flex items-center gap-2">
        <span className="h-0.5 w-8 rounded-full bg-brand-600" aria-hidden />
        <p className="eyebrow">{volunteer && statusFilter === "pending" ? "Waiting on you" : "Handovers"}</p>
      </div>

      {loading && !data ? (
        <SkeletonList rows={3} />
      ) : error ? (
        <p className="text-sm text-red-600 dark:text-red-400">{error}</p>
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={<ArrowLeftRight className="h-10 w-10" aria-hidden />}
          title="No handovers here"
          description={
            volunteer && statusFilter === "pending" && direction === "incoming"
              ? "Nothing needs your answer right now. Check another status when you're ready, or refresh to see new handovers."
              : direction === "incoming"
                ? "When someone hands a task over to you, it appears here with the complete context. Nothing is waiting on you in this filter."
                : direction === "outgoing"
                  ? "Handovers you send appear here. Anything you save as a draft stays in the “Your drafts” section above until you send it."
                  : "No handovers match this filter yet. Try another status or clear the search."
          }
          action={
            <Button variant="secondary" onClick={() => void reload()}>
              Refresh
            </Button>
          }
        />
      ) : (
        <div className="space-y-3">
          {filtered.map((handover) => {
            const canAct = handover.status === "pending" && handover.proposed_owner_id === user?.user_id;
            return (
              <div
                key={handover.handover_id}
                className={`card-base p-4 transition hover:border-brand-300 dark:hover:border-brand-700 ${
                  handover.status === "pending" ? "editorial-accent" : ""
                }`}
              >
                <Link
                  to={`/handovers/${handover.handover_id}`}
                  className="block rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2 text-sm">
                      <span className="truncate font-medium text-stone-900 dark:text-stone-100">{handover.task_title || "Task handover"}</span>
                      <HandoverBadge status={handover.status} className="shrink-0" />
                      {handover.department_name && <Badge value={handover.department_name} className="shrink-0" />}
                    </div>
                    <span className="text-xs text-stone-400">sent {timeAgo(handover.created_at)}</span>
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-2 text-sm text-stone-600 dark:text-stone-300">
                    <span className="font-medium">{handover.previous_owner_name}</span>
                    <ArrowRight className="h-3.5 w-3.5 text-stone-400" aria-hidden />
                    <span className="font-medium">{handover.proposed_owner_name}</span>
                    {handover.deadline && <span className="text-xs text-stone-500">· target {formatDate(handover.deadline)}</span>}
                  </div>
                </Link>
                {canAct && (
                  <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-stone-100 pt-3 dark:border-stone-800">
                    <Button
                      className="min-h-11 px-3 py-1.5 text-xs"
                      loading={acceptingId === handover.handover_id}
                      disabled={acceptingId !== null && acceptingId !== handover.handover_id}
                      onClick={() => void accept(handover)}
                    >
                      <Check className="h-3.5 w-3.5" aria-hidden /> Accept
                    </Button>
                    <Button
                      variant="secondary"
                      className="min-h-11 px-3 py-1.5 text-xs"
                      disabled={acceptingId !== null || actionBusy}
                      onClick={() => openAction(handover, "reject")}
                    >
                      <X className="h-3.5 w-3.5" aria-hidden /> Decline
                    </Button>
                    <Button
                      variant="ghost"
                      className="min-h-11 px-3 py-1.5 text-xs"
                      disabled={acceptingId !== null || actionBusy}
                      onClick={() => openAction(handover, "clarify")}
                    >
                      <MessageCircleQuestion className="h-3.5 w-3.5" aria-hidden /> Ask a question
                    </Button>
                    <Link
                      to={`/handovers/${handover.handover_id}`}
                      className="ml-auto inline-flex min-h-11 items-center text-xs font-medium text-brand-600 hover:underline dark:text-brand-400"
                    >
                      Open full handover
                    </Link>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      <Modal
        open={!!actionTarget}
        onClose={() => {
          if (!actionBusy) setActionTarget(null);
        }}
        title={actionTarget?.kind === "reject" ? "Decline this handover" : "Ask a question"}
      >
        {actionTarget && (
          <form onSubmit={(event) => void runAction(event)} className="space-y-4">
            <p className="text-sm leading-relaxed text-stone-600 dark:text-stone-300">
              {actionTarget.kind === "reject"
                ? `The task stays with ${actionTarget.handover.previous_owner_name ?? "the previous owner"}. Your reason is posted to the task discussion.`
                : `Your question goes to ${actionTarget.handover.previous_owner_name ?? "the previous owner"}. The handover waits until they respond.`}
            </p>
            <Field label={actionTarget.kind === "reject" ? "Reason *" : "Your question *"}>
              <Textarea
                autoFocus
                required
                value={actionText}
                onChange={(e) => setActionText(e.target.value)}
                placeholder={
                  actionTarget.kind === "reject"
                    ? "I don't have capacity this month…"
                    : "Which file is the latest?"
                }
              />
            </Field>
            {actionError && (
              <p role="alert" className="text-sm text-red-600 dark:text-red-400">
                {actionError}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setActionTarget(null)} disabled={actionBusy}>
                Cancel
              </Button>
              <Button
                type="submit"
                variant={actionTarget.kind === "reject" ? "danger" : "primary"}
                loading={actionBusy}
              >
                {actionTarget.kind === "reject" ? "Decline handover" : "Send question"}
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
