import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { CircleAlert, ClipboardCheck, Clock, ListChecks, Plus, Zap } from "lucide-react";
import { api } from "../api/client";
import type { Department, Task, TaskStatusRequest } from "../api/types";
import { useResource } from "../hooks/useResource";
import { useLocalStorage } from "../hooks/useLocalStorage";
import { useMembers } from "../hooks/useMembers";
import { useDepartmentMembers } from "../hooks/useDepartmentMembers";
import { useVolunteerMode } from "../hooks/useVolunteerMode";
import { useAuth } from "../state/AuthContext";
import { useToast } from "../state/ToastContext";
import { AdminOnly } from "../components/AdminOnly";
import { BulkAssignBar } from "../components/BulkAssignBar";
import {
  Badge,
  Button,
  Card,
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

const TASK_STATUSES = ["All", "Not Started", "In Progress", "Blocked", "Under Review", "Completed"] as const;
const VOLUNTEER_STATUSES = ["Open", "In Progress", "Under Review", "All"] as const;
const FULL_ACCESS_ROLES = ["owner", "admin", "council", "teacher"];

type StatusFilter = (typeof TASK_STATUSES)[number] | "Open";
type ScopeTab = "mine" | "all";

interface DeadlineState {
  kind: "overdue" | "due-soon";
  label: string;
  title: string;
}

/**
 * Urgency of a task from its `deadline` (YYYY-MM-DD). Overdue means the day has
 * passed and the work is not Completed; due soon means within the next 3 days.
 */
function deadlineState(deadline: string | undefined, status: string): DeadlineState | null {
  if (!deadline || status === "Completed") return null;
  const due = new Date(`${deadline.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(due.getTime())) return null;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const days = Math.round((due.getTime() - today.getTime()) / 86_400_000);
  if (days < 0) {
    const late = Math.abs(days);
    return {
      kind: "overdue",
      label: `Overdue · ${late}d`,
      title: `Overdue by ${late} day${late === 1 ? "" : "s"}`,
    };
  }
  if (days === 0) return { kind: "due-soon", label: "Due today", title: "Due today" };
  if (days === 1) return { kind: "due-soon", label: "Due tomorrow", title: "Due tomorrow" };
  if (days <= 3) return { kind: "due-soon", label: `Due in ${days} days`, title: `Due in ${days} days` };
  return null;
}

function DeadlineBadge({ state }: { state: DeadlineState }) {
  const overdue = state.kind === "overdue";
  return (
    <span
      className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${
        overdue
          ? "bg-red-50 text-red-700 ring-red-600/15 dark:bg-red-500/10 dark:text-red-300 dark:ring-red-400/20"
          : "bg-amber-50 text-amber-700 ring-amber-600/15 dark:bg-amber-500/10 dark:text-amber-300 dark:ring-amber-400/20"
      }`}
      title={state.title}
    >
      {overdue ? (
        <CircleAlert className="h-3 w-3" aria-hidden />
      ) : (
        <Clock className="h-3 w-3" aria-hidden />
      )}
      {state.label}
    </span>
  );
}

function FromGigBadge() {
  return (
    <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-violet-50 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-violet-700 ring-1 ring-inset ring-violet-600/15 dark:bg-violet-500/10 dark:text-violet-300 dark:ring-violet-400/20">
      <Zap className="h-3 w-3" aria-hidden />
      From gig
    </span>
  );
}

/** Shape of GET /api/tasks/status-requests/pending (array or a count object). */
type PendingStatusResponse = TaskStatusRequest[] | { count?: number; pending?: number };

interface TaskForm {
  title: string;
  description: string;
  department_id: string;
  assigned_to: string;
  deadline: string;
  priority: string;
  status: string;
}

const EMPTY_TASK: TaskForm = {
  title: "",
  description: "",
  department_id: "",
  assigned_to: "",
  deadline: "",
  priority: "Medium",
  status: "Not Started",
};

interface TaskFilters {
  status: StatusFilter;
  mineOnly: boolean;
  assignee: string;
  department: string;
}

export function Tasks() {
  const { user } = useAuth();
  const volunteer = useVolunteerMode();
  const members = useMembers();
  const toast = useToast();
  // Filters survive reloads; first visit still follows the member's mode.
  const [savedFilters, setSavedFilters] = useLocalStorage<TaskFilters>("ph.tasks.filters", {
    status: volunteer ? "Open" : "All",
    mineOnly: volunteer,
    assignee: "",
    department: "",
  });
  const allowedStatuses = volunteer ? VOLUNTEER_STATUSES : TASK_STATUSES;
  const statusFilter: StatusFilter = (allowedStatuses as readonly string[]).includes(savedFilters.status)
    ? savedFilters.status
    : volunteer
      ? "Open"
      : "All";
  const mineOnly = !!savedFilters.mineOnly;
  const assigneeFilter = savedFilters.assignee ?? "";
  const departmentFilter = savedFilters.department ?? "";
  const updateFilters = (patch: Partial<TaskFilters>) => setSavedFilters((previous) => ({ ...previous, ...patch }));
  const [query, setQuery] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState<TaskForm>(EMPTY_TASK);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const queryPart = useMemo(() => {
    const params = new URLSearchParams();
    if (statusFilter !== "All" && statusFilter !== "Open") params.set("status", statusFilter);
    const assignedTo = volunteer ? (mineOnly ? user?.user_id ?? "" : "") : assigneeFilter;
    if (assignedTo) params.set("assigned_to", assignedTo);
    if (!volunteer && departmentFilter) params.set("department_id", departmentFilter);
    if (query.trim()) params.set("q", query.trim());
    const qs = params.toString();
    return `/api/tasks${qs ? `?${qs}` : ""}`;
  }, [statusFilter, volunteer, mineOnly, user?.user_id, assigneeFilter, departmentFilter, query]);

  const { data: tasks, loading, error, reload, setData } = useResource<Task[]>(() => api(queryPart), [queryPart], 15000);
  const { data: departments } = useResource<Department[]>(() => api("/api/departments"), [], 60000);
  // "Open" spans several backend statuses, so it is applied after the fetch.
  const visibleTasks = useMemo(
    () => (statusFilter === "Open" ? (tasks ?? []).filter((task) => task.status !== "Completed") : tasks ?? []),
    [tasks, statusFilter],
  );
  const selectedDepartmentId = form.department_id;
  const { members: departmentAssignees } = useDepartmentMembers(selectedDepartmentId || null);
  const assignable = selectedDepartmentId ? departmentAssignees : members;

  // ------------------------------------------------------ bulk assignment
  // Same rule as TaskDetail: full-access roles, or coordinator of the task's
  // department, may reassign. Volunteers never see the selection controls.
  const fullAccess = FULL_ACCESS_ROLES.includes(user?.role ?? "");
  const coordinatorDepartments = useMemo(
    () =>
      new Set(
        (user?.departments ?? [])
          .filter((membership) => membership.role === "coordinator")
          .map((membership) => membership.department_id),
      ),
    [user?.departments],
  );
  const canManageTask = useCallback(
    (task: Task) => fullAccess || coordinatorDepartments.has(task.department_id),
    [fullAccess, coordinatorDepartments],
  );
  const editableVisible = useMemo(() => visibleTasks.filter(canManageTask), [visibleTasks, canManageTask]);
  const canBulkAssign = editableVisible.length > 0;

  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkMemberId, setBulkMemberId] = useState("");
  const [bulkRunning, setBulkRunning] = useState(false);
  const [bulkProgress, setBulkProgress] = useState<{ done: number; total: number } | null>(null);
  const selectAllRef = useRef<HTMLInputElement>(null);

  const selectedTasks = useMemo(
    () => visibleTasks.filter((task) => selected.has(task.task_id) && canManageTask(task)),
    [visibleTasks, selected, canManageTask],
  );
  const allSelected = editableVisible.length > 0 && editableVisible.every((task) => selected.has(task.task_id));

  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate =
        selectedTasks.length > 0 && selectedTasks.length < editableVisible.length;
    }
  }, [selectedTasks.length, editableVisible.length]);

  const toggleSelected = (taskId: string) => {
    setSelected((previous) => {
      const next = new Set(previous);
      if (next.has(taskId)) next.delete(taskId);
      else next.add(taskId);
      return next;
    });
  };

  const toggleAllVisible = () => {
    setSelected((previous) => {
      const next = new Set(previous);
      if (allSelected) editableVisible.forEach((task) => next.delete(task.task_id));
      else editableVisible.forEach((task) => next.add(task.task_id));
      return next;
    });
  };

  // Members offered in the bulk bar: the shared department when every selected
  // task belongs to one, otherwise the whole team.
  const sharedDepartmentId = useMemo(() => {
    if (selectedTasks.length === 0) return null;
    const ids = new Set(selectedTasks.map((task) => task.department_id || ""));
    if (ids.size !== 1) return null;
    return [...ids][0] || null;
  }, [selectedTasks]);
  const { members: sharedDepartmentMembers } = useDepartmentMembers(sharedDepartmentId);
  const bulkMemberOptions = useMemo(() => {
    if (sharedDepartmentId && sharedDepartmentMembers.length > 0) {
      return sharedDepartmentMembers.map((member) => ({
        user_id: member.user_id,
        name: member.name || member.email || "Member",
      }));
    }
    return members.map((member) => ({ user_id: member.user_id, name: member.name }));
  }, [sharedDepartmentId, sharedDepartmentMembers, members]);

  useEffect(() => {
    if (bulkMemberId && !bulkMemberOptions.some((member) => member.user_id === bulkMemberId)) {
      setBulkMemberId("");
    }
  }, [bulkMemberOptions, bulkMemberId]);

  const applyBulkAssign = async () => {
    if (bulkRunning || !bulkMemberId || selectedTasks.length === 0) return;
    const member = bulkMemberOptions.find((option) => option.user_id === bulkMemberId);
    const targets = selectedTasks.map((task) => ({ id: task.task_id, previous: task.assigned_to }));
    setBulkRunning(true);
    setBulkProgress({ done: 0, total: targets.length });
    // Optimistic: show the new owner immediately, roll back per-task on failure.
    setData((previous) =>
      previous
        ? previous.map((task) =>
            selected.has(task.task_id) ? { ...task, assigned_to: bulkMemberId } : task,
          )
        : previous,
    );
    let succeeded = 0;
    const failed: string[] = [];
    for (const target of targets) {
      try {
        await api(`/api/tasks/${target.id}`, { method: "PATCH", body: { assigned_to: bulkMemberId } });
        succeeded += 1;
      } catch {
        failed.push(target.id);
        setData((previous) =>
          previous
            ? previous.map((task) =>
                task.task_id === target.id ? { ...task, assigned_to: target.previous } : task,
              )
            : previous,
        );
      } finally {
        setBulkProgress((previous) => (previous ? { ...previous, done: previous.done + 1 } : previous));
      }
    }
    setBulkRunning(false);
    setBulkProgress(null);
    setSelected(new Set());
    setBulkMemberId("");
    const who = member?.name ?? "the selected member";
    if (failed.length === 0) {
      toast.push("success", `${succeeded} task${succeeded === 1 ? "" : "s"} assigned to ${who}`);
    } else if (succeeded === 0) {
      toast.push("error", `No tasks were assigned — all ${failed.length} updates failed`);
    } else {
      toast.push(
        "error",
        `${succeeded} of ${targets.length} tasks assigned to ${who}; ${failed.length} failed and were rolled back`,
      );
    }
    void reload();
  };

  // ------------------------------------------------- team approval queue
  // Only reviewers ask for the count; 403 (and any other failure) stays silent.
  const canReviewStatusChanges = fullAccess || coordinatorDepartments.size > 0;
  const [pendingApprovals, setPendingApprovals] = useState<number | null>(null);

  useEffect(() => {
    if (!canReviewStatusChanges) {
      setPendingApprovals(null);
      return;
    }
    let cancelled = false;
    let timer: number | undefined;
    const load = async () => {
      try {
        const data = await api<PendingStatusResponse>("/api/tasks/status-requests/pending", {
          priority: "background",
        });
        if (cancelled) return;
        const count = Array.isArray(data) ? data.length : data?.count ?? data?.pending;
        setPendingApprovals(typeof count === "number" ? count : null);
      } catch {
        /* Not allowed (403), endpoint absent, or offline — keep it hidden. */
      }
      if (!cancelled) timer = window.setTimeout(load, 30000);
    };
    void load();
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [canReviewStatusChanges]);


  const departmentName = (id: string) => departments?.find((d) => d.department_id === id)?.name;

  const emptyTitle = volunteer ? (mineOnly ? "No tasks assigned to you" : "No tasks in this view") : "No tasks found";
  const emptyDescription = volunteer
    ? mineOnly
      ? statusFilter === "Open"
        ? "Nothing open is assigned to you right now. Switch to “All visible” to browse the queue, or ask your coordinator for work."
        : "Nothing matches this status on your list. Switch to “All visible” or pick another status."
      : "No visible tasks match this filter. Try another status, or clear the search."
    : "No tasks match these filters. Clear the search, widen a filter, or create a task to get work moving.";

  const create = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setFormError(null);
    try {
      await api("/api/tasks", {
        method: "POST",
        body: {
          ...form,
          department_id: form.department_id || undefined,
          assigned_to: form.assigned_to || undefined,
        },
      });
      toast.push("success", "Task created");
      setCreateOpen(false);
      setForm(EMPTY_TASK);
      void reload();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Failed to create task");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div>
      <PageHeader
        title="Tasks"
        subtitle={volunteer ? "Work assigned to you, oldest deadlines first" : "Everything assigned across the team"}
        actions={
          <>
            {canReviewStatusChanges && pendingApprovals !== null && pendingApprovals > 0 && (
              <Link
                to="/dashboard"
                className="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800 transition hover:bg-amber-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/70 dark:border-amber-900/60 dark:bg-amber-500/10 dark:text-amber-200 dark:hover:bg-amber-500/20"
              >
                <ClipboardCheck className="h-3.5 w-3.5" aria-hidden />
                {pendingApprovals} status change{pendingApprovals === 1 ? "" : "s"} waiting
              </Link>
            )}
            <AdminOnly>
              <Button onClick={() => setCreateOpen(true)}>
                <Plus className="h-4 w-4" aria-hidden /> New task
              </Button>
            </AdminOnly>
          </>
        }
      />

      <div className="mb-4 space-y-3">
        <div>
          <p className="eyebrow mb-2">{volunteer ? "Your work" : "Task status"}</p>
          <div className="flex flex-wrap items-center gap-2">
            {(volunteer ? VOLUNTEER_STATUSES : TASK_STATUSES).map((status) => (
              <button
                key={status}
                onClick={() => updateFilters({ status })}
                aria-pressed={statusFilter === status}
                className={`rounded-full px-3 py-1.5 text-xs font-medium transition ${
                  statusFilter === status
                    ? "bg-brand-600 text-white"
                    : "bg-stone-100 text-stone-600 hover:bg-stone-200 dark:bg-stone-800 dark:text-stone-300 dark:hover:bg-stone-700"
                }`}
              >
                {status}
              </button>
            ))}
          </div>
        </div>
        {volunteer ? (
          <div className="flex flex-wrap items-center gap-2">
            <div role="group" aria-label="Task scope">
              <Tabs<ScopeTab>
                tabs={[
                  { id: "mine", label: "Assigned to me" },
                  { id: "all", label: "All visible" },
                ]}
                value={mineOnly ? "mine" : "all"}
                onChange={(tab) => updateFilters({ mineOnly: tab === "mine" })}
              />
            </div>
            <Input
              placeholder="Search tasks…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="w-full sm:ml-auto sm:max-w-xs"
              aria-label="Search tasks"
            />
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <Select
              value={assigneeFilter}
              onChange={(e) => updateFilters({ assignee: e.target.value })}
              className="w-full sm:w-auto sm:max-w-[200px]"
              aria-label="Filter by assignee"
            >
              <option value="">Everyone</option>
              <option value={user?.user_id ?? ""}>Assigned to me</option>
              {members
                .filter((m) => m.user_id !== user?.user_id)
                .map((m) => (
                  <option key={m.user_id} value={m.user_id}>
                    {m.name}
                  </option>
                ))}
            </Select>
            <Select
              value={departmentFilter}
              onChange={(e) => updateFilters({ department: e.target.value })}
              className="w-full sm:w-auto sm:max-w-[220px]"
              aria-label="Filter by department"
            >
              <option value="">All departments</option>
              {(departments ?? []).map((d) => (
                <option key={d.department_id} value={d.department_id}>
                  {d.name}
                </option>
              ))}
            </Select>
            <Input
              placeholder="Search tasks…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="w-full sm:ml-auto sm:max-w-xs"
              aria-label="Search tasks"
            />
          </div>
        )}
      </div>

      {canBulkAssign && (
        <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 px-1">
          <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 text-xs font-medium text-stone-600 dark:text-stone-300">
            <input
              ref={selectAllRef}
              type="checkbox"
              checked={allSelected}
              onChange={toggleAllVisible}
              disabled={bulkRunning}
              aria-label="Select all visible tasks"
              className="h-4 w-4 cursor-pointer rounded border-stone-300 accent-brand-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2 dark:border-stone-600 dark:ring-offset-stone-900"
            />
            Select all visible ({editableVisible.length})
          </label>
        </div>
      )}

      {selectedTasks.length > 0 && (
        <BulkAssignBar
          count={selectedTasks.length}
          actionLabel={selectedTasks.every((task) => !!task.assigned_to) ? "Reassign" : "Assign"}
          members={bulkMemberOptions}
          memberId={bulkMemberId}
          onMemberChange={setBulkMemberId}
          onApply={() => void applyBulkAssign()}
          onClear={() => setSelected(new Set())}
          running={bulkRunning}
          progress={bulkProgress}
        />
      )}

      {loading && !tasks ? (
        <SkeletonList rows={5} />
      ) : error ? (
        <p className="text-sm text-red-600 dark:text-red-400">{error}</p>
      ) : visibleTasks.length === 0 ? (
        <EmptyState
          icon={<ListChecks className="h-10 w-10" aria-hidden />}
          title={emptyTitle}
          description={emptyDescription}
          action={
            volunteer && mineOnly ? (
              <Button variant="secondary" onClick={() => updateFilters({ mineOnly: false, status: "All" })}>
                Show all visible work
              </Button>
            ) : (
              <AdminOnly>
                <Button onClick={() => setCreateOpen(true)}>
                  <Plus className="h-4 w-4" aria-hidden /> New task
                </Button>
              </AdminOnly>
            )
          }
        />
      ) : (
        <Card className={volunteer ? "editorial-accent overflow-hidden" : "overflow-hidden"}>
          <div className="divide-y divide-stone-100 dark:divide-stone-800">
            {visibleTasks.map((task) => {
              const assignee = members.find((m) => m.user_id === task.assigned_to)?.name ?? "Unassigned";
              const due = deadlineState(task.deadline, task.status);
              const editable = canManageTask(task);
              return (
                <div
                  key={task.task_id}
                  className="flex items-stretch gap-1 transition hover:bg-stone-50 dark:hover:bg-stone-800/60"
                >
                  {canBulkAssign &&
                    (editable ? (
                      <label className="flex min-h-11 min-w-11 shrink-0 cursor-pointer items-center justify-center pl-2 sm:pl-3">
                        <input
                          type="checkbox"
                          checked={selected.has(task.task_id)}
                          onChange={() => toggleSelected(task.task_id)}
                          disabled={bulkRunning}
                          aria-label={`Select task: ${task.title}`}
                          className="h-4 w-4 cursor-pointer rounded border-stone-300 accent-brand-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2 dark:border-stone-600 dark:ring-offset-stone-900"
                        />
                      </label>
                    ) : (
                      <span className="min-w-11 shrink-0" aria-hidden />
                    ))}
                  <Link
                    to={`/tasks/${task.task_id}`}
                    className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-3 gap-y-1.5 rounded-lg py-3 pr-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/70 sm:pr-5"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex min-w-0 items-center gap-2">
                        <p className="truncate text-sm font-medium text-stone-900 dark:text-stone-100">{task.title}</p>
                        {task.gig_id && <FromGigBadge />}
                      </div>
                      <p className="truncate text-xs text-stone-500">
                        {task.department_id ? `${departmentName(task.department_id) ?? "Department"} · ` : ""}
                        {assignee} · {task.deadline ? `due ${formatDate(task.deadline)}` : "no deadline"}
                      </p>
                    </div>
                    <div className="flex shrink-0 flex-wrap items-center gap-2">
                      {due && <DeadlineBadge state={due} />}
                      <Badge value={task.priority} className="hidden sm:inline-flex" />
                      <Badge value={task.status} />
                    </div>
                  </Link>
                </div>
              );
            })}
          </div>
        </Card>
      )}

      <AdminOnly>
        <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="Create task" wide>
        <form onSubmit={create} className="space-y-4">
          {formError && <p className="text-sm text-red-600 dark:text-red-400">{formError}</p>}
          <Field label="Title">
            <Input required value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="Print flyers for the fair" />
          </Field>
          <Field label="Description">
            <Textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
          </Field>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Department" hint="Members of the selected department can be assigned.">
              <Select value={form.department_id} onChange={(e) => setForm({ ...form, department_id: e.target.value, assigned_to: "" })}>
                <option value="">None</option>
                {(departments ?? []).map((d) => (
                  <option key={d.department_id} value={d.department_id}>
                    {d.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Assignee" hint={selectedDepartmentId ? "Members of the selected department only." : undefined}>
              <Select value={form.assigned_to} onChange={(e) => setForm({ ...form, assigned_to: e.target.value })}>
                <option value="">Unassigned</option>
                {assignable.map((m) => (
                  <option key={m.user_id} value={m.user_id}>
                    {m.name}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Field label="Deadline">
              <Input type="date" value={form.deadline} onChange={(e) => setForm({ ...form, deadline: e.target.value })} />
            </Field>
            <Field label="Priority">
              <Select value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value })}>
                {["Low", "Medium", "High", "Critical"].map((p) => (
                  <option key={p}>{p}</option>
                ))}
              </Select>
            </Field>
            <Field label="Status">
              <Select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
                {["Not Started", "In Progress", "Blocked", "Under Review"].map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </Select>
            </Field>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={saving}>
              Create task
            </Button>
          </div>
        </form>
        </Modal>
      </AdminOnly>
    </div>
  );
}
