import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowLeftRight, ArrowRight } from "lucide-react";
import { api } from "../api/client";
import type { Handover } from "../api/types";
import { useResource } from "../hooks/useResource";
import { useVolunteerMode } from "../hooks/useVolunteerMode";
import { useAuth } from "../state/AuthContext";
import { Badge, Button, EmptyState, Input, PageHeader, Select, SkeletonList, Tabs } from "../components/ui";
import { formatDate, timeAgo } from "../lib/format";

const STATUS_FILTERS = ["All", "pending", "clarification_requested", "accepted", "rejected", "cancelled"] as const;
const VOLUNTEER_FILTERS = ["pending", "clarification_requested", "accepted", "rejected", "All"] as const;

type StatusFilter = (typeof STATUS_FILTERS)[number];
type Direction = "incoming" | "outgoing" | "team";

const STATUS_LABELS: Record<string, string> = {
  pending: "Waiting",
  clarification_requested: "Question",
  accepted: "Accepted",
  rejected: "Declined",
  cancelled: "Cancelled",
};

const STATUS_TONES: Record<string, string> = {
  pending: "bg-amber-50 text-amber-700 ring-amber-600/15 dark:bg-amber-500/10 dark:text-amber-300 dark:ring-amber-400/20",
  clarification_requested: "bg-blue-50 text-blue-700 ring-blue-600/15 dark:bg-blue-500/10 dark:text-blue-300 dark:ring-blue-400/20",
  accepted: "bg-emerald-50 text-emerald-700 ring-emerald-600/15 dark:bg-emerald-500/10 dark:text-emerald-300 dark:ring-emerald-400/20",
  rejected: "bg-red-50 text-red-700 ring-red-600/15 dark:bg-red-500/10 dark:text-red-300 dark:ring-red-400/20",
  cancelled: "bg-stone-100 text-stone-500 ring-stone-500/15 dark:bg-stone-800 dark:text-stone-400 dark:ring-stone-400/20",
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

  const scopes = useMemo(() => {
    const found = new Map<string, string>();
    (data ?? []).forEach((h) => {
      if (h.department_id) found.set(h.department_id, h.department_name || "Department");
    });
    return Array.from(found, ([id, name]) => ({ id, name }));
  }, [data]);

  const filtered = useMemo(() => {
    let list = data ?? [];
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
  }, [data, query, scope]);

  return (
    <div>
      <PageHeader
        title="Handover inbox"
        subtitle={volunteer ? "Tasks handed to you, and questions waiting on you" : "Responsibility transfers with full context"}
      />

      <div className="mb-5 space-y-3">
        <Tabs<Direction>
          tabs={[
            { id: "incoming", label: "Incoming", count: (data ?? []).filter((h) => h.proposed_owner_id === user?.user_id).length },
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
              ? "Nothing needs your answer right now. Check another status when you're ready."
              : direction === "incoming"
                ? "When someone hands a task over to you, it appears here with the complete context."
                : "Handovers you request will show up here until they are resolved."
          }
          action={
            <Button variant="secondary" onClick={() => void reload()}>
              Refresh
            </Button>
          }
        />
      ) : (
        <div className="space-y-3">
          {filtered.map((handover) => (
            <Link
              key={handover.handover_id}
              to={`/handovers/${handover.handover_id}`}
              className={`card-base block p-4 transition hover:border-brand-300 dark:hover:border-brand-700 ${
                handover.status === "pending" ? "editorial-accent" : ""
              }`}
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
          ))}
        </div>
      )}
    </div>
  );
}
