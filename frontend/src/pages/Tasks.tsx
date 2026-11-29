import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ListChecks, Plus } from "lucide-react";
import { api } from "../api/client";
import type { Department, Task } from "../api/types";
import { useResource } from "../hooks/useResource";
import { useMembers } from "../hooks/useMembers";
import { useDepartmentMembers } from "../hooks/useDepartmentMembers";
import { useVolunteerMode } from "../hooks/useVolunteerMode";
import { useAuth } from "../state/AuthContext";
import { useToast } from "../state/ToastContext";
import { AdminOnly } from "../components/AdminOnly";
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
  Textarea,
} from "../components/ui";
import { formatDate, isOverdue } from "../lib/format";

const TASK_STATUSES = ["All", "Not Started", "In Progress", "Blocked", "Under Review", "Completed"] as const;
const VOLUNTEER_STATUSES = ["Open", "In Progress", "Under Review", "All"] as const;

type StatusFilter = (typeof TASK_STATUSES)[number] | "Open";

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

export function Tasks() {
  const { user } = useAuth();
  const volunteer = useVolunteerMode();
  const members = useMembers();
  const toast = useToast();
  const [statusFilter, setStatusFilter] = useState<StatusFilter>(volunteer ? "Open" : "All");
  const [mineOnly, setMineOnly] = useState(volunteer);
  const [assigneeFilter, setAssigneeFilter] = useState("");
  const [departmentFilter, setDepartmentFilter] = useState("");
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

  const { data: tasks, loading, error, reload } = useResource<Task[]>(() => api(queryPart), [queryPart], 15000);
  const { data: departments } = useResource<Department[]>(() => api("/api/departments"), [], 60000);
  // "Open" spans several backend statuses, so it is applied after the fetch.
  const visibleTasks = useMemo(
    () => (statusFilter === "Open" ? (tasks ?? []).filter((task) => task.status !== "Completed") : tasks ?? []),
    [tasks, statusFilter],
  );
  const selectedDepartmentId = form.department_id;
  const { members: departmentAssignees } = useDepartmentMembers(selectedDepartmentId || null);
  const assignable = selectedDepartmentId ? departmentAssignees : members;

  const departmentName = (id: string) => departments?.find((d) => d.department_id === id)?.name;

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
          <AdminOnly>
            <Button onClick={() => setCreateOpen(true)}>
              <Plus className="h-4 w-4" aria-hidden /> New task
            </Button>
          </AdminOnly>
        }
      />

      <div className="mb-4 space-y-3">
        <div>
          <p className="eyebrow mb-2">{volunteer ? "Your work" : "Task status"}</p>
          <div className="flex flex-wrap items-center gap-2">
            {(volunteer ? VOLUNTEER_STATUSES : TASK_STATUSES).map((status) => (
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
                {status}
              </button>
            ))}
          </div>
        </div>
        {volunteer ? (
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-xl bg-stone-200/60 p-1 ring-1 ring-inset ring-stone-200/70 dark:bg-stone-800/60 dark:ring-stone-700/60" role="group" aria-label="Task scope">
              <button
                onClick={() => setMineOnly(true)}
                aria-pressed={mineOnly}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${mineOnly ? "bg-white text-stone-900 shadow-sm dark:bg-stone-700 dark:text-stone-50" : "text-stone-500 hover:text-stone-800 dark:text-stone-400 dark:hover:text-stone-200"}`}
              >
                Assigned to me
              </button>
              <button
                onClick={() => setMineOnly(false)}
                aria-pressed={!mineOnly}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${!mineOnly ? "bg-white text-stone-900 shadow-sm dark:bg-stone-700 dark:text-stone-50" : "text-stone-500 hover:text-stone-800 dark:text-stone-400 dark:hover:text-stone-200"}`}
              >
                All visible
              </button>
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
              onChange={(e) => setAssigneeFilter(e.target.value)}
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
              onChange={(e) => setDepartmentFilter(e.target.value)}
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

      {loading && !tasks ? (
        <SkeletonList rows={5} />
      ) : error ? (
        <p className="text-sm text-red-600 dark:text-red-400">{error}</p>
      ) : visibleTasks.length === 0 ? (
        <EmptyState
          icon={<ListChecks className="h-10 w-10" aria-hidden />}
          title={volunteer ? "No tasks in this view" : "No tasks found"}
          description={
            volunteer
              ? "Try another status, or switch to all visible work."
              : "Try different filters, or create a task to get work moving."
          }
          action={
            <AdminOnly>
              <Button onClick={() => setCreateOpen(true)}>
                <Plus className="h-4 w-4" aria-hidden /> New task
              </Button>
            </AdminOnly>
          }
        />
      ) : (
        <Card className={volunteer ? "editorial-accent overflow-hidden" : "overflow-hidden"}>
          <div className="divide-y divide-stone-100 dark:divide-stone-800">
            {visibleTasks.map((task) => {
              const assignee = members.find((m) => m.user_id === task.assigned_to)?.name ?? "Unassigned";
              const overdue = isOverdue(task.deadline, task.status);
              return (
                <Link key={task.task_id} to={`/tasks/${task.task_id}`} className="flex items-center justify-between gap-3 px-4 py-3 transition hover:bg-stone-50 dark:hover:bg-stone-800/60 sm:px-5">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-stone-900 dark:text-stone-100">{task.title}</p>
                    <p className="truncate text-xs text-stone-500">
                      {task.department_id ? `${departmentName(task.department_id) ?? "Department"} · ` : ""}
                      {assignee} · {task.deadline ? (overdue ? "overdue " : "due ") + formatDate(task.deadline) : "no deadline"}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <Badge value={task.priority} className="hidden sm:inline-flex" />
                    <Badge value={task.status} />
                  </div>
                </Link>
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
