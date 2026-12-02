import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowLeftRight, Building2, Download, Paperclip, ShieldCheck, Sparkles } from "lucide-react";
import { api, downloadAttachment } from "../api/client";
import type { Attachment, CreditEntry, CreditsDashboard, Department, Gig, Handover, Task, User } from "../api/types";
import { useResource } from "../hooks/useResource";
import { useAuth } from "../state/AuthContext";
import { Badge, Button, Card, EmptyState, Input, PageHeader, Select, SkeletonList, Tabs } from "../components/ui";
import { formatDate } from "../lib/format";

type Tab = "gigs" | "tasks" | "handovers" | "files" | "departments" | "members" | "credits";
type Sort = "newest" | "points" | "status" | "deadline" | "name";

interface AdminFile extends Attachment {
  uploader_name?: string;
  task_title?: string;
  project_name?: string;
  event_name?: string;
  department_id?: string;
  department_name?: string;
}

const TABS: Array<{ id: Tab; label: string }> = [
  { id: "gigs", label: "Gigs" },
  { id: "tasks", label: "Tasks" },
  { id: "handovers", label: "Handovers" },
  { id: "files", label: "Files" },
  { id: "departments", label: "Departments" },
  { id: "members", label: "Members" },
  { id: "credits", label: "Credits" },
];

const ADMIN_ROLES = new Set(["owner", "admin", "teacher"]);

function newest<T extends { created_at?: string }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => (b.created_at ?? "").localeCompare(a.created_at ?? ""));
}

export function AdminResources() {
  const { user, team } = useAuth();
  const [tab, setTab] = useState<Tab>("gigs");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<Sort>("newest");

  const { data: gigs, loading: gigsLoading, error: gigsError } = useResource<Gig[]>(
    () => (team ? api<Gig[]>("/api/gigs") : Promise.resolve([])),
    [team?.team_id],
    15000,
  );
  const { data: tasks, loading: tasksLoading } = useResource<Task[]>(
    () => (team ? api<Task[]>("/api/tasks") : Promise.resolve([])),
    [team?.team_id],
    15000,
  );
  const { data: handovers, loading: handoversLoading } = useResource<Handover[]>(
    () => (team ? api<Handover[]>("/api/handovers") : Promise.resolve([])),
    [team?.team_id],
    15000,
  );
  const { data: files, loading: filesLoading } = useResource<AdminFile[]>(
    () => (team ? api<AdminFile[]>("/api/attachments") : Promise.resolve([])),
    [team?.team_id],
    15000,
  );
  const { data: departments, loading: departmentsLoading } = useResource<Department[]>(
    () => (team ? api<Department[]>(`/api/teams/${team.team_id}/departments`) : Promise.resolve([])),
    [team?.team_id],
    30000,
  );
  const { data: mine } = useResource<{ members: User[] }>(
    () => (team ? api<{ members: User[] }>("/api/teams/mine") : Promise.resolve({ members: [] })),
    [team?.team_id],
    30000,
  );
  const { data: credits, loading: creditsLoading } = useResource<CreditsDashboard>(
    () => (team ? api<CreditsDashboard>("/api/dashboard/credits") : Promise.resolve({ me: { user_id: "", name: "", points: 0, rank: 0 }, team: [], departments: [] })),
    [team?.team_id],
    30000,
  );

  const members = mine?.members ?? [];
  const names = useMemo(() => {
    const map = new Map<string, string>();
    for (const member of members) map.set(member.user_id, member.name);
    return map;
  }, [members]);
  const departmentNames = useMemo(() => {
    const map = new Map<string, string>();
    for (const department of departments ?? []) map.set(department.department_id, department.name);
    return map;
  }, [departments]);

  if (!user || !ADMIN_ROLES.has(user.role)) {
    return (
      <div>
        <PageHeader title="Resources" subtitle="Admin and teacher view" />
        <EmptyState
          icon={<ShieldCheck className="h-10 w-10" aria-hidden />}
          title="This page is for team leaders"
          description="Only owners, admins and teachers can open the all-resources view. Your work is on the home page."
          action={<Link to="/dashboard" className="link-accent">Back to my work</Link>}
        />
      </div>
    );
  }

  if (!team) {
    return (
      <div>
        <PageHeader title="Resources" subtitle="Everything in one place" />
        <EmptyState
          icon={<Building2 className="h-10 w-10" aria-hidden />}
          title="No team yet"
          description="Create or join a team to see its resources."
          action={<Link to="/team" className="link-accent">Go to team</Link>}
        />
      </div>
    );
  }

  const needle = query.trim().toLowerCase();
  const matches = (...values: Array<string | undefined | null>) =>
    !needle || values.some((value) => (value ?? "").toLowerCase().includes(needle));

  const filteredGigs = (gigs ?? [])
    .filter((gig) => matches(gig.title, gig.description, gig.status, departmentNames.get(gig.department_id ?? "")))
    .sort((a, b) => {
      if (sort === "points") return b.points - a.points;
      if (sort === "status") return a.status.localeCompare(b.status);
      return (b.created_at ?? "").localeCompare(a.created_at ?? "");
    });
  const filteredTasks = (tasks ?? [])
    .filter((task) => matches(task.title, task.status, names.get(task.assigned_to), departmentNames.get(task.department_id)))
    .sort((a, b) => {
      if (sort === "deadline") return (a.deadline || "9999").localeCompare(b.deadline || "9999");
      if (sort === "status") return a.status.localeCompare(b.status);
      return (b.created_at ?? "").localeCompare(a.created_at ?? "");
    });
  const filteredHandovers = newest(
    (handovers ?? []).filter((h) => matches(h.task_title, h.status, names.get(h.proposed_owner_id))),
  );
  const filteredFiles = [...(files ?? [])]
    .filter((file) =>
      matches(
        file.file_name,
        file.uploader_name,
        file.task_title,
        file.project_name,
        file.event_name,
        file.department_name,
      ),
    )
    .sort((a, b) => {
      if (sort === "name") return a.file_name.localeCompare(b.file_name);
      if (sort === "status") return (a.department_name || "").localeCompare(b.department_name || "");
      return (b.uploaded_at ?? "").localeCompare(a.uploaded_at ?? "");
    });
  const filteredDepartments = [...(departments ?? [])]
    .filter((d) => matches(d.name, d.description, d.status))
    .sort((a, b) => a.name.localeCompare(b.name));
  const filteredMembers = [...members]
    .filter((m) => matches(m.name, m.email, m.role))
    .sort((a, b) => a.name.localeCompare(b.name));
  const leaderboard = [...(credits?.team ?? [])].sort((a, b) => b.points - a.points);

  const loading =
    (tab === "gigs" && gigsLoading) ||
    (tab === "tasks" && tasksLoading) ||
    (tab === "handovers" && handoversLoading) ||
    (tab === "files" && filesLoading) ||
    (tab === "departments" && departmentsLoading) ||
    (tab === "credits" && creditsLoading);

  const sortOptions: Array<{ value: Sort; label: string }> =
    tab === "gigs"
      ? [
          { value: "newest", label: "Newest first" },
          { value: "points", label: "Most points" },
          { value: "status", label: "By status" },
        ]
      : tab === "tasks"
        ? [
            { value: "newest", label: "Newest first" },
            { value: "deadline", label: "Deadline" },
            { value: "status", label: "By status" },
          ]
        : tab === "files"
          ? [
              { value: "newest", label: "Newest first" },
              { value: "name", label: "File name (A–Z)" },
              { value: "status", label: "By department" },
            ]
          : [{ value: "newest", label: "Newest first" }];

  return (
    <div>
      <PageHeader
        title="All resources"
        subtitle={`Everything in ${team.name} — visible to owners, admins and teachers`}
      />

      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <Tabs<Tab> tabs={TABS} value={tab} onChange={setTab} />
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search this view…"
            aria-label="Search resources"
            className="sm:w-64"
          />
          <Select
            value={sort}
            onChange={(e) => setSort(e.target.value as Sort)}
            aria-label="Sort resources"
            className="sm:w-44"
          >
            {sortOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </Select>
        </div>
      </div>

      {gigsError && tab === "gigs" && <p className="mb-4 text-sm text-red-600 dark:text-red-400">{gigsError}</p>}

      {loading ? (
        <SkeletonList rows={6} />
      ) : (
        <Card className="overflow-hidden">
          {tab === "gigs" && (
            <ResourceTable
              empty="No gigs match this search."
              headers={["Gig", "Status", "Points", "Department", "Claimed by", "Posted"]}
              rows={filteredGigs.map((gig) => [
                <Link key="t" to="/gigs" className="link-accent">{gig.title}</Link>,
                <Badge key="s" value={gig.status} />,
                <span key="p" className="tabular-nums">{gig.points}</span>,
                departmentNames.get(gig.department_id ?? "") ?? "Team-wide",
                names.get(gig.claimed_by ?? "") ?? "—",
                formatDate(gig.created_at),
              ])}
            />
          )}

          {tab === "tasks" && (
            <ResourceTable
              empty="No tasks match this search."
              headers={["Task", "Status", "Assignee", "Department", "Deadline"]}
              rows={filteredTasks.map((task) => [
                <Link key="t" to={`/tasks/${task.task_id}`} className="link-accent">{task.title}</Link>,
                <Badge key="s" value={task.status} />,
                names.get(task.assigned_to) ?? "Unassigned",
                departmentNames.get(task.department_id) ?? "Team-wide",
                task.deadline ? formatDate(task.deadline) : "—",
              ])}
            />
          )}

          {tab === "handovers" && (
            <ResourceTable
              empty="No handovers match this search."
              headers={["Task", "Status", "From", "To", "Created"]}
              rows={filteredHandovers.map((handover) => [
                <Link key="t" to={`/handovers/${handover.handover_id}`} className="link-accent">
                  {handover.task_title ?? "Handover"}
                </Link>,
                <Badge key="s" value={handover.status} />,
                names.get(handover.previous_owner_id) ?? "—",
                names.get(handover.proposed_owner_id) ?? "—",
                formatDate(handover.created_at),
              ])}
            />
          )}

          {tab === "files" && (
            <ResourceTable
              empty="No files uploaded yet."
              headers={["File", "Linked to", "Department", "Uploaded by", "Uploaded", ""]}
              rows={filteredFiles.map((file) => [
                <span
                  key="file"
                  className="inline-flex items-center gap-2 font-medium text-stone-900 dark:text-stone-100"
                >
                  <Paperclip className="h-4 w-4 shrink-0 text-stone-400" aria-hidden />
                  {file.file_name}
                </span>,
                file.task_title ? (
                  <Link key="link" to={`/tasks/${file.task_id}`} className="link-accent">
                    {file.task_title}
                  </Link>
                ) : (
                  file.project_name || file.event_name || "Team files"
                ),
                file.department_name || "—",
                file.uploader_name || "—",
                formatDate(file.uploaded_at),
                <Button
                  key="download"
                  variant="secondary"
                  className="min-h-9 px-3 py-1"
                  onClick={() => void downloadAttachment(file.attachment_id, file.file_name)}
                >
                  <Download className="h-3.5 w-3.5" aria-hidden /> Download
                </Button>,
              ])}
            />
          )}

          {tab === "departments" && (
            <ResourceTable
              empty="No departments yet."
              headers={["Department", "Coordinator", "Status", "Description"]}
              rows={filteredDepartments.map((department) => [
                <span key="n" className="inline-flex items-center gap-2">
                  <Building2 className="h-4 w-4 text-stone-400" aria-hidden /> {department.name}
                </span>,
                names.get(department.coordinator_id) ?? "—",
                <Badge key="s" value={department.status} />,
                department.description || "—",
              ])}
            />
          )}

          {tab === "members" && (
            <ResourceTable
              empty="No members match this search."
              headers={["Member", "Email", "Role", "Status"]}
              rows={filteredMembers.map((member) => [
                <span key="n" className="font-medium text-stone-900 dark:text-stone-100">{member.name}</span>,
                member.email,
                <Badge key="r" value={member.role} />,
                <Badge key="s" value={member.status} />,
              ])}
            />
          )}

          {tab === "credits" && (
            <ResourceTable
              empty="No credits awarded yet."
              headers={["Rank", "Member", "Points"]}
              rows={leaderboard.map((entry: CreditEntry, index: number) => [
                <span key="r" className="inline-flex items-center gap-1.5 tabular-nums">
                  {entry.points > 0 && index < 3 ? <Sparkles className="h-4 w-4 text-brand-500" aria-hidden /> : null}
                  {index + 1}
                </span>,
                <span key="n" className="font-medium text-stone-900 dark:text-stone-100">{entry.name}</span>,
                <span key="p" className="tabular-nums">{entry.points}</span>,
              ])}
            />
          )}
        </Card>
      )}

      <p className="mt-4 flex items-start gap-2 text-xs text-stone-500 dark:text-stone-400">
        <ArrowLeftRight className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
        Read-only overview. Use the links to open an item, or the normal pages to make changes.
      </p>
    </div>
  );
}

function ResourceTable({
  headers,
  rows,
  empty,
}: {
  headers: string[];
  rows: React.ReactNode[][];
  empty: string;
}) {
  if (!rows.length) {
    return (
      <div className="px-5 py-10 text-center text-sm text-stone-500 dark:text-stone-400">{empty}</div>
    );
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[640px] text-left text-sm">
        <thead className="border-b border-stone-200 text-[11px] uppercase tracking-[0.08em] text-stone-500 dark:border-stone-800 dark:text-stone-400">
          <tr>
            {headers.map((header) => (
              <th key={header} className="px-4 py-3 font-semibold">{header}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((cells, index) => (
            <tr key={index} className="border-b border-stone-100 last:border-0 dark:border-stone-800/70">
              {cells.map((cell, cellIndex) => (
                <td key={cellIndex} className="px-4 py-3 align-middle text-stone-700 dark:text-stone-300">
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default AdminResources;
