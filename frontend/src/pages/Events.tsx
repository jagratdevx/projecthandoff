import { useState } from "react";
import { Link } from "react-router-dom";
import { CalendarDays, Plus } from "lucide-react";
import { api } from "../api/client";
import type { Department, Event } from "../api/types";
import { useResource } from "../hooks/useResource";
import { useVolunteerMode } from "../hooks/useVolunteerMode";
import { useAuth } from "../state/AuthContext";
import { useToast } from "../state/ToastContext";
import { AdminOnly } from "../components/AdminOnly";
import { Badge, Button, EmptyState, Field, Input, Modal, PageHeader, ProgressBar, Select, SkeletonList, Tabs, Textarea } from "../components/ui";
import { DepartmentsPanel } from "../components/DepartmentsPanel";
import { formatDate } from "../lib/format";

const EMPTY_FORM = { name: "", description: "", start_date: "", end_date: "", status: "Planning" };
type EventsTab = "events" | "departments";

export function Events() {
  const toast = useToast();
  const { user, team, departments: myDepartments } = useAuth();
  const volunteer = useVolunteerMode();
  const { data, loading, error, reload } = useResource<Event[]>(() => api("/api/events"), [], 15000);
  const { data: visibleDepartments } = useResource<Department[]>(
    () => (team ? api<Department[]>("/api/departments") : Promise.resolve([])),
    [team?.team_id],
    30000,
  );
  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [tab, setTab] = useState<EventsTab>("events");

  // A department coordinator keeps the Events tab, but only for the events
  // that contain a department they lead.
  const fullAccess = ["owner", "admin", "council", "teacher"].includes(user?.role ?? "");
  const coordinatedIds = new Set(
    myDepartments.filter((department) => department.role === "coordinator").map((department) => department.department_id),
  );
  const coordinatorOnly = !fullAccess && coordinatedIds.size > 0;
  const scopedDepartments = coordinatorOnly
    ? (visibleDepartments ?? []).filter((department) => coordinatedIds.has(department.department_id))
    : (visibleDepartments ?? []);
  const visibleEventIds = new Set(scopedDepartments.map((department) => department.event_id));
  const events = coordinatorOnly
    ? (data ?? []).filter((event) => visibleEventIds.has(event.event_id))
    : (data ?? []);

  const create = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setFormError(null);
    try {
      await api("/api/events", { method: "POST", body: form });
      toast.push("success", "Event created");
      setCreateOpen(false);
      setForm(EMPTY_FORM);
      void reload();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Failed to create event");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div>
      <PageHeader
        title="Events"
        subtitle={
          coordinatorOnly
            ? "Your department's events and competitions"
            : volunteer
              ? "Find your event and get to work"
              : "School events and competitions, organized by department"
        }
        actions={
          fullAccess ? (
            <Button onClick={() => setCreateOpen(true)}>
              <Plus className="h-4 w-4" aria-hidden /> New event
            </Button>
          ) : undefined
        }
      />

      <div className="mb-4">
        <Tabs<EventsTab>
          tabs={[
            { id: "events", label: "Events" },
            ...(volunteer ? [] : [{ id: "departments" as const, label: "Departments" }]),
          ]}
          value={tab}
          onChange={setTab}
        />
      </div>

      {tab === "events" && (
        <>
          <div className="mb-3 flex items-center gap-2">
            <span className="h-0.5 w-8 rounded-full bg-brand-600" aria-hidden />
            <p className="eyebrow">{volunteer ? "Find your event" : "Event lineup"}</p>
          </div>
          {loading && !data ? (
            <SkeletonList rows={3} />
          ) : error ? (
            <p className="text-sm text-red-600 dark:text-red-400">{error}</p>
          ) : events.length === 0 ? (
            <EmptyState
              icon={<CalendarDays className="h-10 w-10" aria-hidden />}
              title={volunteer ? "No events to show" : "No events planned yet"}
              description={
                volunteer
                  ? "When an organizer adds an event, it will appear here."
                  : "Create your first event — a science fair, sports day, or competition — and organize it into departments."
              }
              action={
                <AdminOnly>
                  <Button onClick={() => setCreateOpen(true)}>
                    <Plus className="h-4 w-4" aria-hidden /> New event
                  </Button>
                </AdminOnly>
              }
            />
          ) : (
            <div className="grid gap-4 sm:grid-cols-2">
              {events.map((event) => (
                <Link
                  key={event.event_id}
                  to={`/events/${event.event_id}`}
                  className={`card-base block p-5 transition hover:border-brand-300 dark:hover:border-brand-700 ${event.status === "Active" ? "editorial-accent" : ""}`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <p className="font-medium text-stone-900 dark:text-stone-50">{event.name}</p>
                    <Badge value={event.status} />
                  </div>
                  <p className="mt-0.5 line-clamp-2 text-sm text-stone-500 dark:text-stone-400">{event.description || "No description"}</p>
                  <p className="mt-2 text-xs text-stone-500">
                    {event.start_date ? formatDate(event.start_date) : "TBD"}
                    {event.end_date ? ` → ${formatDate(event.end_date)}` : ""}
                  </p>
                  <ProgressBar completed={event.progress?.completed ?? 0} total={event.progress?.total ?? 0} className="mt-3" />
                </Link>
              ))}
            </div>
          )}
        </>
      )}

      {!volunteer && tab === "departments" && (
        <AdminOnly>
          <DepartmentsPanel />
        </AdminOnly>
      )}

      <AdminOnly>
        <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="Create event">
        <form onSubmit={create} className="space-y-4">
          {formError && <p className="text-sm text-red-600 dark:text-red-400">{formError}</p>}
          <Field label="Name">
            <Input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Regional Robotics Final" />
          </Field>
          <Field label="Description">
            <Textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
          </Field>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Start date">
              <Input type="date" value={form.start_date} onChange={(e) => setForm({ ...form, start_date: e.target.value })} />
            </Field>
            <Field label="End date">
              <Input type="date" value={form.end_date} onChange={(e) => setForm({ ...form, end_date: e.target.value })} />
            </Field>
          </div>
          <Field label="Status">
            <Select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
              {["Planning", "Active", "Completed", "Cancelled"].map((s) => (
                <option key={s}>{s}</option>
              ))}
            </Select>
          </Field>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={saving}>
              Create event
            </Button>
          </div>
        </form>
        </Modal>
      </AdminOnly>
    </div>
  );
}
