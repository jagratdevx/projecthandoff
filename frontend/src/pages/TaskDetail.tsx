import { useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ArrowLeftRight, FileDown, FileText, History, PenLine, Send, Trash2, Upload } from "lucide-react";
import { api, downloadAttachment } from "../api/client";
import type { Activity, Attachment, Comment, Handover, Department, Task, TaskStatus, TaskStatusRequest, User } from "../api/types";
import { useResource } from "../hooks/useResource";
import { useAuth } from "../state/AuthContext";
import { useToast } from "../state/ToastContext";
import {
  Avatar,
  Badge,
  Button,
  Card,
  CardHeader,
  ConfirmDialog,
  Field,
  Input,
  Modal,
  PageHeader,
  Select,
  SkeletonList,
  Textarea,
} from "../components/ui";
import { formatDate, timeAgo } from "../lib/format";

interface TaskDetailData {
  task: Task;
  comments: Comment[];
  attachments: Attachment[];
  handovers: Handover[];
  activity: Activity[];
  members: User[];
  names: Record<string, string>;
}

interface HandoverForm {
  department_id: string;
  proposed_owner_id: string;
  completed_work: string;
  remaining_work: string;
  current_state: string;
  blockers: string;
  next_actions: string;
  relevant_files: string;
  deadline: string;
  notes: string;
}

const EMPTY_HANDOVER: HandoverForm = {
  department_id: "",
  proposed_owner_id: "",
  completed_work: "",
  remaining_work: "",
  current_state: "",
  blockers: "",
  next_actions: "",
  relevant_files: "",
  deadline: "",
  notes: "",
};

const TASK_STATUSES: TaskStatus[] = ["Not Started", "In Progress", "Blocked", "Under Review", "Completed"];

interface HandoverTemplate {
  id: string;
  label: string;
  fills: Pick<HandoverForm, "completed_work" | "remaining_work" | "current_state" | "blockers" | "next_actions">;
}

const HANDOVER_TEMPLATES: HandoverTemplate[] = [
  {
    id: "coursework",
    label: "Coursework handoff",
    fills: {
      completed_work: "Read the brief and rubric, drafted the main sections, and gathered the source material.",
      remaining_work: "Finish the analysis, write the conclusion, and check the references.",
      current_state: "The draft is in the shared folder and reads end to end; the conclusion is still a placeholder.",
      blockers: "Waiting on feedback from the tutor. Nothing else is blocking progress.",
      next_actions: "1. Review the draft\n2. Finish the conclusion\n3. Submit by the deadline",
    },
  },
  {
    id: "event",
    label: "Event leads",
    fills: {
      completed_work: "Booked the venue and confirmed the date, drafted the run sheet, and briefed the core volunteers.",
      remaining_work: "Confirm suppliers, finalise the budget, and name a lead for each area.",
      current_state: "Most logistics are set; supplier quotes are still coming in.",
      blockers: "Waiting on two quotes before the budget can be signed off.",
      next_actions: "1. Chase the missing quotes\n2. Confirm area leads\n3. Share the run sheet with the team",
    },
  },
  {
    id: "design",
    label: "Design/files handoff",
    fills: {
      completed_work: "Collected the brand assets and latest copy into one folder and sorted the files by purpose.",
      remaining_work: "Finalise the layouts, export in the required formats, and hand the files to the printer.",
      current_state: "Working files are in the shared folder; print-ready exports have not been made yet.",
      blockers: "Need the final logo from the organiser before exporting.",
      next_actions: "1. Get the final logo\n2. Export print files\n3. Send the link to the printer",
    },
  },
];

/** Handover fields accepted by POST and PATCH /api/handovers. */
function handoverFields(form: HandoverForm) {
  return {
    department_id: form.department_id,
    proposed_owner_id: form.proposed_owner_id,
    completed_work: form.completed_work.trim(),
    remaining_work: form.remaining_work.trim(),
    current_state: form.current_state.trim(),
    blockers: form.blockers.trim(),
    next_actions: form.next_actions.trim(),
    relevant_files: form.relevant_files.trim(),
    deadline: form.deadline,
  };
}

export function TaskDetail() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { user, team } = useAuth();
  const toast = useToast();

  const { data, loading, error, reload } = useResource<TaskDetailData>(() => api(`/api/tasks/${id}`), [id], 15000);
  const { data: statusRequests, reload: reloadStatusRequests } = useResource<TaskStatusRequest[]>(
    () => (id ? api(`/api/tasks/${id}/status-requests`) : Promise.resolve([])),
    [id],
    15000,
  );
  const { data: departments } = useResource<Department[]>(
    () => (team ? api(`/api/teams/${team.team_id}/departments`) : Promise.resolve([])),
    [team?.team_id],
    0,
  );

  const [comment, setComment] = useState("");
  const [posting, setPosting] = useState(false);
  const [statusValue, setStatusValue] = useState<TaskStatus | null>(null);
  const [requestingStatus, setRequestingStatus] = useState<TaskStatus | null>(null);
  const [patching, setPatching] = useState(false);
  const [deletingAttachmentId, setDeletingAttachmentId] = useState<string | null>(null);
  const [deletingTask, setDeletingTask] = useState(false);
  const [reviewingRequest, setReviewingRequest] = useState<{ id: string; action: "approve" | "reject" } | null>(null);
  const [descriptionDraft, setDescriptionDraft] = useState<string | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [handoverOpen, setHandoverOpen] = useState(false);
  const [handoverForm, setHandoverForm] = useState<HandoverForm>(EMPTY_HANDOVER);
  const [handoverError, setHandoverError] = useState<string | null>(null);
  const [savingHandover, setSavingHandover] = useState(false);
  const [savingMode, setSavingMode] = useState<"send" | "draft" | null>(null);
  const [editingDraftId, setEditingDraftId] = useState<string | null>(null);
  const [activeTemplate, setActiveTemplate] = useState<string | null>(null);
  const handoverFormRef = useRef<HTMLFormElement>(null);
  const [uploading, setUploading] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  if (loading && !data) return <SkeletonList rows={4} />;
  if (error || !data) return <p className="text-sm text-red-600 dark:text-red-400">{error ?? "Task not found"}</p>;

  const { task, comments, attachments, handovers, activity, names, members } = data;
  const fullAccess = ["owner", "admin", "council", "teacher"].includes(user?.role ?? "");
  const myDepartmentRole = user?.departments?.find((s) => s.department_id === task.department_id)?.role;
  const canManageTask = fullAccess || myDepartmentRole === "coordinator";
  const canDelete = user && (user.role === "owner" || user.role === "admin" || task.created_by === user.user_id);

  const myPendingRequest = statusRequests?.find(
    (request) => request.status === "pending" && request.requested_by === user?.user_id,
  );
  const statusLockedForVolunteer = !canManageTask && !!myPendingRequest;

  const patchTask = async (patch: Record<string, unknown>, successMessage: string) => {
    if (patching) return;
    setPatching(true);
    try {
      await api(`/api/tasks/${task.task_id}`, { method: "PATCH", body: patch });
      toast.push("success", successMessage);
      setStatusValue(null);
      setDescriptionDraft(null);
      void reload();
    } catch (err) {
      toast.push("error", err instanceof Error ? err.message : "Update failed");
    } finally {
      setPatching(false);
    }
  };

  const requestStatus = async (value: TaskStatus) => {
    if (requestingStatus) return;
    if (myPendingRequest) {
      toast.push("error", "You already have a status change waiting for approval");
      return;
    }
    setRequestingStatus(value);
    try {
      await api(`/api/tasks/${task.task_id}/status-requests`, {
        method: "POST",
        body: { status: value },
      });
      toast.push("success", "Status change request sent to your coordinator and admins.");
      setStatusValue(null);
      void reloadStatusRequests();
    } catch (err) {
      toast.push("error", err instanceof Error ? err.message : "Could not request status change");
    } finally {
      setRequestingStatus(null);
    }
  };

  const reviewStatusRequest = async (requestId: string, action: "approve" | "reject") => {
    if (reviewingRequest) return;
    setReviewingRequest({ id: requestId, action });
    try {
      await api(`/api/tasks/status-requests/${requestId}/${action}`, { method: "POST" });
      toast.push(
        "success",
        action === "approve"
          ? "Status change approved — the requester has been notified."
          : "Status change rejected — the requester has been notified.",
      );
      void reload();
      void reloadStatusRequests();
    } catch (err) {
      toast.push("error", err instanceof Error ? err.message : "Could not review status change");
    } finally {
      setReviewingRequest(null);
    }
  };

  const addComment = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!comment.trim()) return;
    setPosting(true);
    try {
      await api(`/api/tasks/${task.task_id}/comments`, { method: "POST", body: { comment: comment.trim() } });
      setComment("");
      toast.push("success", "Comment posted to the task discussion.");
      void reload();
    } catch (err) {
      toast.push("error", err instanceof Error ? err.message : "Could not post comment");
    } finally {
      setPosting(false);
    }
  };

  const uploadFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setUploading(true);
    try {
      const form = new FormData();
      form.append("file", file);
      form.append("task_id", task.task_id);
      await api("/api/attachments", { form });
      toast.push("success", "File uploaded to Drive");
      void reload();
    } catch (err) {
      toast.push("error", err instanceof Error ? err.message : "Upload failed");
    } finally {
      setUploading(false);
      if (fileInput.current) fileInput.current.value = "";
    }
  };

  const deleteAttachment = async (attachmentId: string) => {
    if (deletingAttachmentId) return;
    setDeletingAttachmentId(attachmentId);
    try {
      await api(`/api/attachments/${attachmentId}`, { method: "DELETE" });
      toast.push("success", "File deleted");
      void reload();
    } catch (err) {
      toast.push("error", err instanceof Error ? err.message : "Delete failed");
    } finally {
      setDeletingAttachmentId(null);
    }
  };

  const deleteTask = async () => {
    if (deletingTask) return;
    setDeletingTask(true);
    try {
      await api(`/api/tasks/${task.task_id}`, { method: "DELETE" });
      toast.push("success", "Task deleted");
      navigate("/tasks");
    } catch (err) {
      toast.push("error", err instanceof Error ? err.message : "Delete failed");
    } finally {
      setDeletingTask(false);
    }
  };

  const openHandover = (draft?: Handover) => {
    setHandoverError(null);
    setActiveTemplate(null);
    if (draft) {
      setEditingDraftId(draft.handover_id);
      setHandoverForm({
        department_id: draft.department_id ?? "",
        proposed_owner_id: draft.proposed_owner_id,
        completed_work: draft.completed_work ?? "",
        remaining_work: draft.remaining_work ?? "",
        current_state: draft.current_state ?? "",
        blockers: draft.blockers ?? "",
        next_actions: draft.next_actions ?? "",
        relevant_files: draft.relevant_files ?? "",
        deadline: draft.deadline ?? "",
        notes: "",
      });
    } else {
      setEditingDraftId(null);
      setHandoverForm({ ...EMPTY_HANDOVER, deadline: task.deadline });
    }
    setHandoverOpen(true);
  };

  const closeHandover = () => {
    if (savingHandover) return;
    setHandoverOpen(false);
    setEditingDraftId(null);
    setActiveTemplate(null);
    setHandoverError(null);
  };

  const applyTemplate = (template: HandoverTemplate) => {
    setHandoverForm((form) => ({ ...form, ...template.fills }));
    setActiveTemplate(template.id);
  };

  const submitHandover = async (mode: "send" | "draft") => {
    setSavingHandover(true);
    setSavingMode(mode);
    setHandoverError(null);
    try {
      if (editingDraftId) {
        await api(`/api/handovers/${editingDraftId}`, { method: "PATCH", body: handoverFields(handoverForm) });
        if (mode === "send") {
          await api(`/api/handovers/${editingDraftId}/submit`, { method: "POST" });
          if (handoverForm.notes.trim()) {
            await api(`/api/tasks/${task.task_id}/comments`, {
              method: "POST",
              body: { comment: `Handover notes: ${handoverForm.notes.trim()}` },
            });
          }
        }
      } else {
        await api("/api/handovers", {
          method: "POST",
          body: {
            ...handoverFields(handoverForm),
            task_id: task.task_id,
            notes: mode === "send" ? handoverForm.notes.trim() : "",
            ...(mode === "draft" ? { save_as_draft: true } : {}),
          },
        });
      }
      const proposedName =
        members.find((member) => member.user_id === handoverForm.proposed_owner_id)?.name ??
        names[handoverForm.proposed_owner_id] ??
        "the proposed owner";
      toast.push(
        "success",
        mode === "send"
          ? `Handover sent to ${proposedName}.`
          : "Draft saved — only you can see it until you send it.",
      );
      setHandoverOpen(false);
      setEditingDraftId(null);
      setActiveTemplate(null);
      setHandoverForm(EMPTY_HANDOVER);
      void reload();
    } catch (err) {
      setHandoverError(err instanceof Error ? err.message : "Failed to save the handover");
    } finally {
      setSavingHandover(false);
      setSavingMode(null);
    }
  };

  const saveDraft = () => {
    if (handoverFormRef.current && !handoverFormRef.current.reportValidity()) return;
    void submitHandover("draft");
  };

  const hasOpenHandover = handovers.some((h) => h.status === "pending" || h.status === "clarification_requested");
  const isAssignee = task.assigned_to === user?.user_id;

  return (
    <div>
      <button onClick={() => navigate("/tasks")} className="mb-3 text-sm text-stone-500 hover:text-stone-900 dark:hover:text-stone-100">
        ← Back to tasks
      </button>

      <PageHeader
        title={task.title}
        subtitle="Task details"
        actions={
          <>
            <Badge value={task.status} />
            <Badge value={task.priority} />
            {(isAssignee || user?.role === "owner" || user?.role === "admin") && !hasOpenHandover && (
              <Button onClick={() => openHandover()}>
                <ArrowLeftRight className="h-4 w-4" aria-hidden /> Hand over
              </Button>
            )}
            {canDelete && (
              <Button variant="ghost" onClick={() => setDeleteOpen(true)} aria-label="Delete task">
                <Trash2 className="h-4 w-4" aria-hidden />
              </Button>
            )}
          </>
        }
      />

      {statusLockedForVolunteer && myPendingRequest && (
        <div
          aria-live="polite"
          className="mb-6 flex flex-wrap items-center gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 dark:border-amber-800 dark:bg-amber-950/50"
        >
          <p className="flex-1 text-sm leading-relaxed text-amber-900 dark:text-amber-200">
            Status change to <span className="font-semibold">{myPendingRequest.requested_status}</span> requested{" "}
            {timeAgo(myPendingRequest.created_at)}. A coordinator will approve or reject it — you can send another
            request once this one is resolved.
          </p>
          <Badge value="pending" />
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        {/* Main column */}
        <div className="space-y-6 lg:col-span-2">
          {/* Properties */}
          <Card className="p-5">
            <div className="grid gap-4 sm:grid-cols-4">
              <div className={canManageTask ? "" : "sm:col-span-4"}>
                <Field
                  label={canManageTask ? "Status" : "Update the status"}
                  hint={
                    canManageTask
                      ? undefined
                      : myPendingRequest
                        ? `Requested “${myPendingRequest.requested_status}” ${timeAgo(myPendingRequest.created_at)} — waiting for a coordinator to approve.`
                        : "Tap the status the task should be in. It goes to a coordinator as a request; the task updates once they approve."
                  }
                >
                  {task.gig_id ? (
                    <div className="space-y-1.5">
                      <p className="text-sm leading-relaxed text-stone-600 dark:text-stone-300">
                        This task is reviewed through its gig. Submit the work from the Gigs board — approval there
                        marks this task complete.
                      </p>
                      <Link to="/gigs" className="link-accent text-sm">
                        Open the Gigs board
                      </Link>
                    </div>
                  ) : canManageTask ? (
                    <Select
                      value={statusValue ?? task.status}
                      disabled={statusLockedForVolunteer || patching}
                      onChange={(e) => {
                        const value = e.target.value as TaskStatus;
                        setStatusValue(value);
                        void patchTask({ status: value }, `Status set to ${value}`);
                      }}
                    >
                      {TASK_STATUSES.map((s) => (
                        <option key={s}>{s}</option>
                      ))}
                    </Select>
                  ) : (
                    <div role="group" aria-label="Request a status change" className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                      {TASK_STATUSES.map((status) => {
                        const isCurrent = task.status === status;
                        const sending = requestingStatus === status;
                        return (
                          <Button
                            key={status}
                            type="button"
                            variant="secondary"
                            loading={sending}
                            disabled={statusLockedForVolunteer || isCurrent || requestingStatus !== null}
                            aria-pressed={isCurrent}
                            aria-busy={sending || undefined}
                            onClick={() => void requestStatus(status)}
                            className={`min-h-11 justify-center px-2 text-xs ${
                              isCurrent
                                ? "border-brand-300 bg-brand-50/70 text-brand-800 dark:border-brand-700 dark:bg-brand-500/10 dark:text-brand-200"
                                : ""
                            }`}
                          >
                            {sending ? "Sending…" : isCurrent ? `${status} · current` : status}
                          </Button>
                        );
                      })}
                    </div>
                  )}
                </Field>
              </div>
              <Field label="Priority">
                <Select
                  defaultValue={task.priority}
                  disabled={!canManageTask || patching}
                  onChange={(e) => void patchTask({ priority: e.target.value }, "Priority updated")}
                >
                  {["Low", "Medium", "High", "Critical"].map((p) => (
                    <option key={p}>{p}</option>
                  ))}
                </Select>
              </Field>
              <Field label="Assignee">
                <Select
                  defaultValue={task.assigned_to}
                  disabled={!canManageTask || patching}
                  onChange={(e) => void patchTask({ assigned_to: e.target.value || undefined }, "Assignee updated")}
                >
                  <option value="">Unassigned</option>
                  {members.map((m) => (
                    <option key={m.user_id} value={m.user_id}>
                      {m.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Deadline">
                <Input
                  type="date"
                  defaultValue={task.deadline}
                  disabled={!canManageTask || patching}
                  onChange={(e) => void patchTask({ deadline: e.target.value }, "Deadline updated")}
                />
              </Field>
            </div>
            <div className="mt-4 border-t border-stone-100 pt-4 dark:border-stone-800">
              <Field label="Description">
                {descriptionDraft === null ? (
                  <button
                    disabled={!canManageTask}
                    onClick={() => setDescriptionDraft(task.description)}
                    className="w-full rounded-lg border border-dashed border-stone-300 px-3 py-2.5 text-left text-sm text-stone-600 transition hover:border-brand-400 disabled:cursor-not-allowed disabled:opacity-60 dark:border-stone-700 dark:text-stone-300"
                  >
                    {task.description || "Click to add a description…"}
                  </button>
                ) : (
                  <div className="space-y-2">
                    <Textarea
                      autoFocus
                      rows={4}
                      value={descriptionDraft}
                      onChange={(e) => setDescriptionDraft(e.target.value)}
                    />
                    <div className="flex justify-end gap-2">
                      <Button variant="secondary" onClick={() => setDescriptionDraft(null)}>
                        Cancel
                      </Button>
                      <Button
                        loading={patching}
                        onClick={() =>
                          void patchTask({ description: descriptionDraft }, "Description updated")
                        }
                      >
                        Save
                      </Button>
                    </div>
                  </div>
                )}
              </Field>
              <p className="mt-3 text-xs text-stone-400">
                Created {formatDate(task.created_at)} · version {task.version} · updated {timeAgo(task.updated_at)}
              </p>
            </div>
          </Card>

          {!!statusRequests?.length && (
            <Card>
              <CardHeader title={`Status change requests (${statusRequests.filter((r) => r.status === "pending").length})`} />
              <div className="divide-y divide-stone-100 dark:divide-stone-800">
                {statusRequests.map((request) => (
                  <div key={request.request_id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
                    <div className="min-w-0">
                      <p className="text-sm text-stone-800 dark:text-stone-200">
                        {request.requested_by_name || "A member"} → <Badge value={request.requested_status} />
                      </p>
                      <p className="text-xs text-stone-500">
                        {request.note || "No note"} · {timeAgo(request.created_at)} · {request.status}
                      </p>
                    </div>
                    {canManageTask && request.status === "pending" && (
                      <div className="flex gap-2">
                        <Button
                          loading={reviewingRequest?.id === request.request_id && reviewingRequest.action === "approve"}
                          disabled={reviewingRequest !== null && reviewingRequest.id !== request.request_id}
                          onClick={() => void reviewStatusRequest(request.request_id, "approve")}
                        >
                          Approve
                        </Button>
                        <Button
                          variant="secondary"
                          loading={reviewingRequest?.id === request.request_id && reviewingRequest.action === "reject"}
                          disabled={reviewingRequest !== null && reviewingRequest.id !== request.request_id}
                          onClick={() => void reviewStatusRequest(request.request_id, "reject")}
                        >
                          Reject
                        </Button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </Card>
          )}

          {/* Handovers */}
          <Card>
            <CardHeader title={`Handover history (${handovers.length})`} />
            <div className="divide-y divide-stone-100 dark:divide-stone-800">
              {handovers.length === 0 && (
                <p className="px-5 py-5 text-sm text-stone-500">
                  No handovers for this task yet. Use “Hand over” to transfer responsibility with full context.
                </p>
              )}
              {handovers.map((handover) =>
                handover.status === "draft" ? (
                  <div key={handover.handover_id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-sm text-stone-700 dark:text-stone-300">
                          Draft for {names[handover.proposed_owner_id] ?? "a team member"}
                        </p>
                        <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-dashed border-stone-300 px-2.5 py-1 text-[11px] font-semibold text-stone-600 dark:border-stone-600 dark:text-stone-300">
                          <span className="h-1.5 w-1.5 rounded-full bg-current opacity-60" aria-hidden />
                          Draft · not sent
                        </span>
                      </div>
                      <p className="mt-0.5 text-xs text-stone-400">
                        saved {timeAgo(handover.created_at)} · only you can see it
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Button variant="secondary" className="min-h-11 px-3 text-xs" onClick={() => openHandover(handover)}>
                        <PenLine className="h-3.5 w-3.5" aria-hidden /> Continue draft
                      </Button>
                      <Link
                        to={`/handovers/${handover.handover_id}`}
                        className="inline-flex min-h-11 items-center rounded-lg px-2 text-xs font-medium text-brand-600 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 dark:text-brand-400"
                      >
                        Open
                      </Link>
                    </div>
                  </div>
                ) : (
                  <Link
                    key={handover.handover_id}
                    to={`/handovers/${handover.handover_id}`}
                    className="block px-5 py-3.5 transition hover:bg-stone-50 dark:hover:bg-stone-800/60"
                  >
                    <div className="flex items-center justify-between gap-3">
                      <p className="text-sm text-stone-700 dark:text-stone-300">
                        {names[handover.previous_owner_id] ?? "Unknown"} → {names[handover.proposed_owner_id] ?? "Unknown"}
                      </p>
                      <Badge value={handover.status} />
                    </div>
                    <p className="mt-0.5 text-xs text-stone-400">sent {timeAgo(handover.created_at)}</p>
                  </Link>
                ),
              )}
            </div>
          </Card>

          {/* Comments */}
          <Card>
            <CardHeader title={`Discussion (${comments.length})`} />
            <div className="divide-y divide-stone-100 dark:divide-stone-800">
              {comments.length === 0 && <p className="px-5 py-5 text-sm text-stone-500">No comments yet.</p>}
              {comments.map((entry) => (
                <div key={entry.comment_id} className="flex gap-3 px-5 py-3.5">
                  <Avatar name={names[entry.user_id] ?? "Unknown"} />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm">
                      <span className="font-medium text-stone-900 dark:text-stone-100">{names[entry.user_id] ?? "Unknown"}</span>{" "}
                      <span className="text-xs text-stone-400">{timeAgo(entry.created_at)}</span>
                    </p>
                    <p className="mt-1 whitespace-pre-wrap text-sm text-stone-700 dark:text-stone-300">{entry.comment}</p>
                  </div>
                </div>
              ))}
            </div>
            <form onSubmit={addComment} className="flex items-start gap-2 border-t border-stone-200 p-4 dark:border-stone-800">
              <Textarea
                rows={2}
                placeholder="Write a comment…"
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                aria-label="Write a comment"
              />
              <Button type="submit" loading={posting} disabled={!comment.trim()} aria-label="Post comment">
                <Send className="h-4 w-4" aria-hidden />
              </Button>
            </form>
          </Card>
        </div>

        {/* Side column */}
        <div className="space-y-6">
          {/* Attachments */}
          <Card>
            <CardHeader
              title="Files"
              action={
                <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-brand-600 hover:underline dark:text-brand-400">
                  <Upload className="h-3.5 w-3.5" aria-hidden />
                  {uploading ? "Uploading…" : "Attach"}
                  <input ref={fileInput} type="file" className="hidden" onChange={uploadFile} disabled={uploading} />
                </label>
              }
            />
            <div className="divide-y divide-stone-100 dark:divide-stone-800">
              {attachments.length === 0 && <p className="px-5 py-4 text-sm text-stone-500">No files attached.</p>}
              {attachments.map((file) => (
                <div key={file.attachment_id} className="flex items-center justify-between gap-2 px-4 py-2.5">
                  <button
                    onClick={() => void downloadAttachment(file.attachment_id, file.file_name).catch((e) => toast.push("error", e instanceof Error ? e.message : "Download failed"))}
                    className="flex min-w-0 items-center gap-2 text-left"
                    title="Download file"
                  >
                    <FileDown className="h-4 w-4 shrink-0 text-stone-400" aria-hidden />
                    <span className="truncate text-sm text-stone-700 hover:underline dark:text-stone-300">{file.file_name}</span>
                  </button>
                  <Button
                    variant="ghost"
                    className="p-1"
                    loading={deletingAttachmentId === file.attachment_id}
                    disabled={deletingAttachmentId !== null && deletingAttachmentId !== file.attachment_id}
                    onClick={() => void deleteAttachment(file.attachment_id)}
                    aria-label={`Delete ${file.file_name}`}
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden />
                  </Button>
                </div>
              ))}
            </div>
          </Card>

          {/* History */}
          <Card>
            <CardHeader title="History" />
            <div className="divide-y divide-stone-100 dark:divide-stone-800">
              {activity.length === 0 && (
                <div className="flex items-center gap-2 px-5 py-4 text-sm text-stone-500">
                  <History className="h-4 w-4" aria-hidden /> No history yet.
                </div>
              )}
              {activity.map((entry) => (
                <div key={entry.activity_id} className="px-5 py-2.5">
                  <p className="text-xs text-stone-700 dark:text-stone-300">{entry.description}</p>
                  <p className="mt-0.5 text-[11px] text-stone-400">{timeAgo(entry.timestamp)}</p>
                </div>
              ))}
            </div>
          </Card>
        </div>
      </div>

      {/* Handover modal */}
      <Modal
        open={handoverOpen}
        onClose={closeHandover}
        title={editingDraftId ? "Continue handover draft" : "Hand over this task"}
        wide
      >
        <p className="mb-4 text-sm leading-relaxed text-stone-500 dark:text-stone-400">
          {editingDraftId
            ? "This draft is still private to you — nobody has been notified. Edit anything, then send it when it is ready."
            : "Handing over moves the task to someone else with the full story so nothing gets lost. They can accept, ask a question, or decline. You can also save a draft and finish it later — nobody is notified until you send it."}
        </p>
        {!editingDraftId && (
          <div className="mb-5 rounded-xl border border-stone-200 bg-stone-50/70 p-3 dark:border-stone-800 dark:bg-stone-900/60">
            <p className="text-xs font-semibold uppercase tracking-[0.06em] text-stone-500 dark:text-stone-400">
              Start from a template
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              {HANDOVER_TEMPLATES.map((template) => (
                <Button
                  key={template.id}
                  type="button"
                  variant="secondary"
                  aria-pressed={activeTemplate === template.id}
                  onClick={() => applyTemplate(template)}
                  className={`min-h-11 px-3 py-2 text-xs ${
                    activeTemplate === template.id
                      ? "border-brand-400 bg-brand-50 text-brand-800 dark:border-brand-600 dark:bg-brand-500/10 dark:text-brand-200"
                      : ""
                  }`}
                >
                  <FileText className="h-3.5 w-3.5" aria-hidden /> {template.label}
                </Button>
              ))}
            </div>
            <p className="mt-2 text-xs leading-relaxed text-stone-500 dark:text-stone-400">
              Starter text you can edit — replace anything that doesn't fit this task.
            </p>
          </div>
        )}
        <form
          ref={handoverFormRef}
          onSubmit={(event) => {
            event.preventDefault();
            void submitHandover("send");
          }}
          className="space-y-4"
        >
          {handoverError && (
            <p role="alert" className="text-sm text-red-600 dark:text-red-400">
              {handoverError}
            </p>
          )}
          <Field label="Department" hint="Optional — leave blank to use the task's department.">
            <Select
              value={handoverForm.department_id}
              onChange={(e) => setHandoverForm({ ...handoverForm, department_id: e.target.value })}
            >
              <option value="">Main team</option>
              {(departments ?? []).map((department) => (
                <option key={department.department_id} value={department.department_id}>
                  {department.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Proposed new owner">
            <Select required value={handoverForm.proposed_owner_id} onChange={(e) => setHandoverForm({ ...handoverForm, proposed_owner_id: e.target.value })}>
              <option value="">Select a team member…</option>
              {members
                .filter((m) => m.user_id !== task.assigned_to)
                .map((m) => (
                  <option key={m.user_id} value={m.user_id}>
                    {m.name}
                  </option>
                ))}
            </Select>
          </Field>
          <Field label="Work already completed *">
            <Textarea required value={handoverForm.completed_work} onChange={(e) => setHandoverForm({ ...handoverForm, completed_work: e.target.value })} placeholder="Chassis assembled, motors mounted, tested at low speed…" />
          </Field>
          <Field label="Work remaining">
            <Textarea value={handoverForm.remaining_work} onChange={(e) => setHandoverForm({ ...handoverForm, remaining_work: e.target.value })} placeholder="Wiring, firmware, test run…" />
          </Field>
          <Field label="Current state of the work">
            <Textarea value={handoverForm.current_state} onChange={(e) => setHandoverForm({ ...handoverForm, current_state: e.target.value })} placeholder="Robot powers on but the left drive cuts out…" />
          </Field>
          <Field label="Existing blockers">
            <Textarea value={handoverForm.blockers} onChange={(e) => setHandoverForm({ ...handoverForm, blockers: e.target.value })} placeholder="Waiting on the replacement motor controller…" />
          </Field>
          <Field label="Next recommended actions">
            <Textarea value={handoverForm.next_actions} onChange={(e) => setHandoverForm({ ...handoverForm, next_actions: e.target.value })} placeholder="1. Swap controller 2. Re-run diagnostics…" />
          </Field>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Relevant files" hint="File names or links, comma separated.">
              <Input value={handoverForm.relevant_files} onChange={(e) => setHandoverForm({ ...handoverForm, relevant_files: e.target.value })} placeholder="wiring-diagram.pdf" />
            </Field>
            <Field label="Deadline">
              <Input type="date" value={handoverForm.deadline} onChange={(e) => setHandoverForm({ ...handoverForm, deadline: e.target.value })} />
            </Field>
          </div>
          <Field label="Additional notes" hint="Added as a comment on the task when you send. Notes are not saved with a draft.">
            <Textarea value={handoverForm.notes} onChange={(e) => setHandoverForm({ ...handoverForm, notes: e.target.value })} placeholder="Anything else the new owner should know…" />
          </Field>
          <p className="text-xs leading-relaxed text-stone-500 dark:text-stone-400">
            {editingDraftId
              ? "Saving changes keeps this as a private draft."
              : "“Save as draft” keeps everything private until you send it — you can come back to it from this task."}
          </p>
          <div className="flex flex-wrap justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={closeHandover}>
              Cancel
            </Button>
            <Button
              type="button"
              variant="secondary"
              loading={savingMode === "draft"}
              disabled={savingHandover && savingMode !== "draft"}
              onClick={saveDraft}
            >
              <FileText className="h-4 w-4" aria-hidden /> {editingDraftId ? "Save changes" : "Save as draft"}
            </Button>
            <Button type="submit" loading={savingMode === "send"} disabled={savingHandover && savingMode !== "send"}>
              <Send className="h-4 w-4" aria-hidden /> Send handover
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        onConfirm={deleteTask}
        title="Delete task"
        message={`Delete “${task.title}”? This removes the task and its handover history from the board.`}
        confirmLabel="Delete task"
        loading={deletingTask}
      />
    </div>
  );
}
