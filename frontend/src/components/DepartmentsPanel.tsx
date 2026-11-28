import { useState, type FormEvent } from "react";
import { ExternalLink, Plus, Trash2, Users } from "lucide-react";
import { api } from "../api/client";
import type { Department, DepartmentMember, DepartmentRole, Event, Invitation } from "../api/types";
import { useResource } from "../hooks/useResource";
import { useMembers } from "../hooks/useMembers";
import { useAuth } from "../state/AuthContext";
import { useToast } from "../state/ToastContext";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  ConfirmDialog,
  EmptyState,
  Field,
  Input,
  Modal,
  Select,
  SkeletonList,
  Textarea,
} from "./ui";

const EMPTY_DEPT = { name: "", description: "", event_id: "", coordinator_id: "" };
const EMPTY_MEMBER = { user_id: "", role: "volunteer" as DepartmentRole };
const EMPTY_INVITE = { email: "", role: "volunteer" as DepartmentRole };

export function DepartmentsPanel() {
  const { user, team, refresh } = useAuth();
  const toast = useToast();
  const members = useMembers();
  const teamId = team?.team_id ?? "";

  const {
    data: departments,
    loading,
    reload,
  } = useResource<Department[]>(() => api("/api/departments"), [], 15000);
  const { data: events } = useResource<Event[]>(() => api("/api/events"), [], 60000);

  const [createOpen, setCreateOpen] = useState(false);
  const [createForm, setCreateForm] = useState(EMPTY_DEPT);
  const [createError, setCreateError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [toDelete, setToDelete] = useState<Department | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [manageFor, setManageFor] = useState<Department | null>(null);
  const [memberForm, setMemberForm] = useState(EMPTY_MEMBER);
  const [memberBusy, setMemberBusy] = useState(false);
  const [memberToRemove, setMemberToRemove] = useState<DepartmentMember | null>(null);
  const [inviteFor, setInviteFor] = useState<Department | null>(null);
  const [inviteForm, setInviteForm] = useState(EMPTY_INVITE);
  const [invite, setInvite] = useState<Invitation | null>(null);
  const [inviteError, setInviteError] = useState<string | null>(null);

  const { data: managedMembers, reload: reloadMembers } = useResource<DepartmentMember[]>(
    () =>
      manageFor && teamId
        ? api(`/api/teams/${teamId}/departments/${manageFor.department_id}/members`)
        : Promise.resolve([]),
    [teamId, manageFor?.department_id],
    0,
  );

  const refreshAll = async () => {
    await Promise.all([reload(), refresh()]);
  };

  const createDepartment = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setCreateError(null);
    try {
      await api(`/api/teams/${teamId}/departments`, {
        method: "POST",
        body: {
          name: createForm.name.trim(),
          description: createForm.description.trim(),
          event_id: createForm.event_id,
          coordinator_id: createForm.coordinator_id,
        },
      });
      toast.push("success", "Department created with its own Drive folder");
      setCreateOpen(false);
      setCreateForm(EMPTY_DEPT);
      await refreshAll();
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : "Could not create department");
    } finally {
      setSaving(false);
    }
  };

  const deleteDepartment = async () => {
    if (!toDelete) return;
    setDeleting(true);
    try {
      await api(`/api/teams/${teamId}/departments/${toDelete.department_id}`, { method: "DELETE" });
      toast.push("success", "Department removed — its Drive folder was kept");
      setToDelete(null);
      await refreshAll();
    } catch (err) {
      toast.push("error", err instanceof Error ? err.message : "Could not remove department");
    } finally {
      setDeleting(false);
    }
  };

  const addMember = async (event: FormEvent) => {
    event.preventDefault();
    if (!manageFor || !memberForm.user_id) return;
    setMemberBusy(true);
    try {
      await api(`/api/teams/${teamId}/departments/${manageFor.department_id}/members`, {
        method: "POST",
        body: memberForm,
      });
      toast.push("success", `Added to ${manageFor.name} as ${memberForm.role}`);
      setMemberForm(EMPTY_MEMBER);
      await Promise.all([reloadMembers(), reload()]);
    } catch (err) {
      toast.push("error", err instanceof Error ? err.message : "Could not add member");
    } finally {
      setMemberBusy(false);
    }
  };

  const changeRole = async (member: DepartmentMember, role: DepartmentRole) => {
    if (!manageFor) return;
    try {
      await api(`/api/teams/${teamId}/departments/${manageFor.department_id}/members/${member.user_id}`, {
        method: "PATCH",
        body: { role },
      });
      toast.push("success", `${member.name || "Member"} is now ${role} in ${manageFor.name}`);
      await Promise.all([reloadMembers(), reload()]);
    } catch (err) {
      toast.push("error", err instanceof Error ? err.message : "Role update failed");
    }
  };

  const removeMember = async () => {
    if (!manageFor || !memberToRemove) return;
    setMemberBusy(true);
    try {
      await api(`/api/teams/${teamId}/departments/${manageFor.department_id}/members/${memberToRemove.user_id}`, {
        method: "DELETE",
      });
      toast.push("success", `${memberToRemove.name || "Member"} removed from ${manageFor.name}`);
      setMemberToRemove(null);
      await Promise.all([reloadMembers(), reload()]);
    } catch (err) {
      toast.push("error", err instanceof Error ? err.message : "Removal failed");
    } finally {
      setMemberBusy(false);
    }
  };

  const sendInvite = async (event: FormEvent) => {
    event.preventDefault();
    if (!inviteFor) return;
    setMemberBusy(true);
    setInviteError(null);
    try {
      const result = await api<Invitation>(
        `/api/teams/${teamId}/departments/${inviteFor.department_id}/invitations`,
        { method: "POST", body: inviteForm },
      );
      setInvite(result);
      setInviteForm(EMPTY_INVITE);
      toast.push("success", "Department invitation created — share the link");
    } catch (err) {
      setInviteError(err instanceof Error ? err.message : "Could not create invitation");
    } finally {
      setMemberBusy(false);
    }
  };

  const canCreate = ["owner", "admin", "council", "teacher"].includes(user?.role ?? "");

  return (
    <Card className="mb-6">
      <CardHeader
        title="Departments"
        action={
          canCreate && (
            <Button
              variant="secondary"
              onClick={() => {
                setCreateForm({ ...EMPTY_DEPT, event_id: events?.[0]?.event_id ?? "" });
                setCreateError(null);
                setCreateOpen(true);
              }}
            >
              <Plus className="h-4 w-4" aria-hidden /> New department
            </Button>
          )
        }
      />

      {loading && !departments ? (
        <div className="p-5">
          <SkeletonList rows={3} />
        </div>
      ) : !departments?.length ? (
        <EmptyState
          icon={<Users className="h-10 w-10" aria-hidden />}
          title="No departments yet"
          description="Create a department inside an event to give each group its own tasks, members and Drive folder."
        />
      ) : (
        <div className="divide-y divide-stone-100 dark:divide-stone-800">
          {departments.map((department) => {
            const canManage = !!department.can_manage || canCreate;
            return (
              <div key={department.department_id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-medium text-stone-900 dark:text-stone-100">{department.name}</p>
                    {department.my_role && <Badge value={department.my_role} />}
                    {department.status !== "Active" && <Badge value={department.status} />}
                  </div>
                  <p className="mt-0.5 line-clamp-2 text-sm text-stone-500 dark:text-stone-400">
                    {department.event_name || "Event"} · {department.description || "No description"}
                  </p>
                  <p className="mt-1 text-xs text-stone-400">
                    {department.member_count ?? 0} members · Coordinator: {department.coordinator_id ? "assigned" : "—"}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {department.folder_url && (
                    <a href={department.folder_url} target="_blank" rel="noreferrer">
                      <Button variant="ghost">
                        <ExternalLink className="h-4 w-4" aria-hidden /> Drive
                      </Button>
                    </a>
                  )}
                  {canManage && (
                    <>
                      <Button variant="ghost" onClick={() => setManageFor(department)}>Members</Button>
                      <Button variant="ghost" onClick={() => { setInviteFor(department); setInvite(null); setInviteError(null); }}>
                        Invite
                      </Button>
                      <Button variant="ghost" onClick={() => setToDelete(department)} aria-label={`Remove ${department.name}`}>
                        <Trash2 className="h-4 w-4" aria-hidden />
                      </Button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="New department">
        <form onSubmit={createDepartment} className="space-y-4">
          {createError && <p className="text-sm text-red-600 dark:text-red-400">{createError}</p>}
          <Field label="Department name">
            <Input required value={createForm.name} onChange={(e) => setCreateForm({ ...createForm, name: e.target.value })} />
          </Field>
          <Field label="Event">
            <Select value={createForm.event_id} onChange={(e) => setCreateForm({ ...createForm, event_id: e.target.value })}>
              <option value="">No event</option>
              {(events ?? []).map((event) => (
                <option key={event.event_id} value={event.event_id}>{event.name}</option>
              ))}
            </Select>
          </Field>
          <Field label="Coordinator">
            <Select value={createForm.coordinator_id} onChange={(e) => setCreateForm({ ...createForm, coordinator_id: e.target.value })}>
              <option value="">Unassigned</option>
              {members.map((member) => (
                <option key={member.user_id} value={member.user_id}>{member.name}</option>
              ))}
            </Select>
          </Field>
          <Field label="Description">
            <Textarea value={createForm.description} onChange={(e) => setCreateForm({ ...createForm, description: e.target.value })} />
          </Field>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setCreateOpen(false)}>Cancel</Button>
            <Button type="submit" loading={saving}>Create department</Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={!!toDelete}
        onClose={() => setToDelete(null)}
        onConfirm={() => void deleteDepartment()}
        title="Remove department"
        message={`Remove “${toDelete?.name ?? ""}”? Its Drive folder is kept so no files are lost.`}
        loading={deleting}
      />

      <Modal open={!!manageFor} onClose={() => setManageFor(null)} title={`Manage ${manageFor?.name ?? "department"}`} wide>
        <form onSubmit={addMember} className="mb-4 flex flex-wrap items-end gap-2 rounded-xl bg-stone-50 p-3 dark:bg-stone-900/60">
          <div className="min-w-[160px] flex-1">
            <Field label="Add member">
              <Select value={memberForm.user_id} onChange={(e) => setMemberForm({ ...memberForm, user_id: e.target.value })}>
                <option value="">Choose a team member</option>
                {members.map((member) => (
                  <option key={member.user_id} value={member.user_id}>{member.name}</option>
                ))}
              </Select>
            </Field>
          </div>
          <div className="w-32">
            <Field label="Role">
              <Select value={memberForm.role} onChange={(e) => setMemberForm({ ...memberForm, role: e.target.value as DepartmentRole })}>
                <option value="coordinator">coordinator</option>
                <option value="volunteer">volunteer</option>
              </Select>
            </Field>
          </div>
          <Button type="submit" loading={memberBusy} disabled={!memberForm.user_id}>Add</Button>
        </form>
        <div className="divide-y divide-stone-100 dark:divide-stone-800">
          {(managedMembers ?? []).map((member) => (
            <div key={member.user_id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
              <span className="text-sm">{member.name || member.user_id}</span>
              <div className="flex items-center gap-2">
                <Select value={member.role} onChange={(e) => void changeRole(member, e.target.value as DepartmentRole)} aria-label={`Role of ${member.name || member.user_id}`}>
                  <option value="coordinator">coordinator</option>
                  <option value="volunteer">volunteer</option>
                </Select>
                <Button variant="ghost" onClick={() => setMemberToRemove(member)} aria-label={`Remove ${member.name || member.user_id}`}>
                  <Trash2 className="h-4 w-4" aria-hidden />
                </Button>
              </div>
            </div>
          ))}
          {!managedMembers?.length && <p className="py-4 text-sm text-stone-500">No members in this department yet.</p>}
        </div>
      </Modal>

      <ConfirmDialog
        open={!!memberToRemove}
        onClose={() => setMemberToRemove(null)}
        onConfirm={() => void removeMember()}
        title="Remove member"
        message={`Remove ${memberToRemove?.name || "this member"} from ${manageFor?.name ?? "this department"}?`}
        loading={memberBusy}
      />

      <Modal open={!!inviteFor} onClose={() => setInviteFor(null)} title={`Invite to ${inviteFor?.name ?? "department"}`}>
        <form onSubmit={sendInvite} className="space-y-4">
          {inviteError && <p className="text-sm text-red-600 dark:text-red-400">{inviteError}</p>}
          <Field label="Email">
            <Input type="email" required value={inviteForm.email} onChange={(e) => setInviteForm({ ...inviteForm, email: e.target.value })} />
          </Field>
          <Field label="Department role">
            <Select value={inviteForm.role} onChange={(e) => setInviteForm({ ...inviteForm, role: e.target.value as DepartmentRole })}>
              <option value="coordinator">coordinator</option>
              <option value="volunteer">volunteer</option>
            </Select>
          </Field>
          {invite?.invite_url && (
            <div className="flex items-center gap-2 rounded-lg bg-stone-100 p-2 dark:bg-stone-900">
              <p className="min-w-0 flex-1 break-all text-sm">{invite.invite_url}</p>
              <Button type="button" variant="ghost" onClick={() => void navigator.clipboard.writeText(invite.invite_url!)}>Copy</Button>
            </div>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setInviteFor(null)}>Cancel</Button>
            <Button type="submit" loading={memberBusy}>Create invite</Button>
          </div>
        </form>
      </Modal>
    </Card>
  );
}
