import { useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ArrowLeftRight, Check, Compass, MessageCircleQuestion, PenLine, Reply, Send, X } from "lucide-react";
import { api } from "../api/client";
import type { Attachment, Comment, Handover, Task } from "../api/types";
import { useMembers } from "../hooks/useMembers";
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
  EmptyState,
  Field,
  Input,
  Modal,
  PageHeader,
  Select,
  SkeletonList,
  Textarea,
} from "../components/ui";
import { formatDate, timeAgo } from "../lib/format";

interface HandoverDetailData {
  handover: Handover;
  task: Task | null;
  comments: Comment[];
  attachments: Attachment[];
  names: Record<string, string>;
}

interface DraftEdits {
  proposed_owner_id: string;
  completed_work: string;
  remaining_work: string;
  current_state: string;
  blockers: string;
  next_actions: string;
  relevant_files: string;
  deadline: string;
}

function Section({ label, value }: { label: string; value: string }) {
  return (
    <div className="px-5 py-3.5">
      <p className="text-xs font-medium uppercase tracking-wide text-stone-400">{label}</p>
      <p className="mt-1 whitespace-pre-wrap text-sm text-stone-700 dark:text-stone-300">{value || "—"}</p>
    </div>
  );
}

function PromptModal({
  open,
  onClose,
  title,
  description,
  label,
  placeholder,
  submitLabel,
  value,
  onChange,
  onSubmit,
  busy,
  disabled = false,
  hint,
  destructive = false,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  label: string;
  placeholder: string;
  submitLabel: string;
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  busy: boolean;
  disabled?: boolean;
  hint?: string;
  destructive?: boolean;
}) {
  return (
    <Modal open={open} onClose={onClose} title={title}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit();
        }}
        className="space-y-4"
      >
        {description && <p className="text-sm text-stone-500 dark:text-stone-400">{description}</p>}
        <Field label={label}>
          <Textarea required value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} />
        </Field>
        {hint && <p className="text-xs leading-relaxed text-stone-500 dark:text-stone-400">{hint}</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose} disabled={disabled}>
            Cancel
          </Button>
          <Button type="submit" variant={destructive ? "danger" : "primary"} loading={busy}>
            {submitLabel}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function HandoverDetail() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { user } = useAuth();
  const toast = useToast();

  const { data, loading, error, reload } = useResource<HandoverDetailData>(
    () => api(`/api/handovers/${id}`),
    [id],
    15000,
  );
  const members = useMembers(data?.handover.status === "draft");

  const [busy, setBusy] = useState<
    "draft" | "submit" | "accept" | "reject" | "clarify" | "respond" | "cancel" | null
  >(null);
  const [rejectOpen, setRejectOpen] = useState(false);
  const [rejectReason, setRejectReason] = useState("");
  const [clarifyOpen, setClarifyOpen] = useState(false);
  const [clarifyQuestion, setClarifyQuestion] = useState("");
  const [respondOpen, setRespondOpen] = useState(false);
  const [respondMessage, setRespondMessage] = useState("");
  const [cancelOpen, setCancelOpen] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editor, setEditor] = useState<DraftEdits | null>(null);
  const [editorError, setEditorError] = useState<string | null>(null);

  if (loading && !data) return <SkeletonList rows={4} />;
  if (error || !data) return <p className="text-sm text-red-600 dark:text-red-400">{error ?? "Handover not found"}</p>;

  const isBusy = busy !== null;

  const { handover, task, comments, names } = data;
  const isProposedOwner = handover.proposed_owner_id === user?.user_id;
  const isPreviousOwner = handover.previous_owner_id === user?.user_id;
  const isAdmin = ["owner", "admin", "council", "teacher"].includes(user?.role ?? "");
  const canApprove = isProposedOwner || isAdmin || !!handover.can_approve;
  const isDraft = handover.status === "draft";
  const isDraftAuthor = isPreviousOwner || isAdmin;

  const startEditing = () => {
    setEditor({
      proposed_owner_id: handover.proposed_owner_id,
      completed_work: handover.completed_work,
      remaining_work: handover.remaining_work,
      current_state: handover.current_state,
      blockers: handover.blockers,
      next_actions: handover.next_actions,
      relevant_files: handover.relevant_files,
      deadline: handover.deadline ?? "",
    });
    setEditorError(null);
    setEditorOpen(true);
  };

  const saveDraftEdits = async (event: FormEvent) => {
    event.preventDefault();
    if (!editor) return;
    setBusy("draft");
    setEditorError(null);
    try {
      await api(`/api/handovers/${handover.handover_id}`, {
        method: "PATCH",
        body: {
          department_id: handover.department_id ?? "",
          proposed_owner_id: editor.proposed_owner_id,
          completed_work: editor.completed_work.trim(),
          remaining_work: editor.remaining_work.trim(),
          current_state: editor.current_state.trim(),
          blockers: editor.blockers.trim(),
          next_actions: editor.next_actions.trim(),
          relevant_files: editor.relevant_files.trim(),
          deadline: editor.deadline,
        },
      });
      toast.push("success", "Draft saved — only you can see it until you send it.");
      setEditorOpen(false);
      void reload();
    } catch (err) {
      setEditorError(err instanceof Error ? err.message : "Could not save the draft");
    } finally {
      setBusy(null);
    }
  };

  const submitDraft = async () => {
    if (isBusy) return;
    setBusy("submit");
    try {
      await api(`/api/handovers/${handover.handover_id}/submit`, { method: "POST" });
      toast.push(
        "success",
        `Handover sent to ${names[handover.proposed_owner_id] ?? "the proposed owner"}.`,
      );
      void reload();
    } catch (err) {
      toast.push("error", err instanceof Error ? err.message : "Could not submit the handover");
    } finally {
      setBusy(null);
    }
  };

  const act = async (path: string, body: Record<string, unknown> | undefined, successMessage: string) => {
    if (isBusy) return;
    setBusy(path as Exclude<typeof busy, null>);
    try {
      await api(`/api/handovers/${handover.handover_id}/${path}`, { method: "POST", body });
      toast.push("success", successMessage);
      setRejectOpen(false);
      setClarifyOpen(false);
      setRespondOpen(false);
      setCancelOpen(false);
      void reload();
    } catch (err) {
      toast.push("error", err instanceof Error ? err.message : "Action failed");
    } finally {
      setBusy(null);
    }
  };

  const nextStep = (() => {
    if (handover.status === "draft") {
      return {
        title: "Draft — not sent yet",
        description: isDraftAuthor
          ? "Nobody has been notified and the proposed owner cannot see this. Review the context below, edit anything that needs fixing, then submit the handover when it is ready."
          : "This handover is still a private draft. Its author has not sent it yet, so there is nothing to respond to.",
      };
    }
    if (handover.status === "pending") {
      if (canApprove) {
        return {
          title: "What to do next",
          description: isProposedOwner
            ? "Review the context below. Accept if you can take the work on, ask a question if something is unclear, or decline with a short reason if it does not fit."
            : "Review the context, then accept on the proposed owner's behalf, ask a question, or decline. Accepting moves the task to the new owner.",
        };
      }
      if (isPreviousOwner) {
        return {
          title: "What to do next",
          description: `Waiting for ${names[handover.proposed_owner_id] ?? "the proposed owner"} to respond. You can cancel the handover from the controls on the right if plans change.`,
        };
      }
      return {
        title: "What to do next",
        description:
          "Waiting for the proposed owner to accept, ask a question, or decline. The discussion below updates as they respond.",
      };
    }
    if (handover.status === "clarification_requested") {
      return isPreviousOwner || isAdmin
        ? {
            title: "What to do next",
            description: `${names[handover.proposed_owner_id] ?? "The proposed owner"} asked a question. Answer it with “Respond” — the handover then returns to pending for their decision.`,
          }
        : {
            title: "What to do next",
            description:
              "Your question is with the previous owner. Their answer appears in the discussion, and the handover returns to pending once they respond.",
          };
    }
    if (handover.status === "accepted") {
      return {
        title: "Handover complete",
        description: `The task now belongs to ${names[handover.proposed_owner_id] ?? "the new owner"}. Open the task to continue the work.`,
      };
    }
    return {
      title: handover.status === "rejected" ? "Handover declined" : "Handover cancelled",
      description: "Nothing changed — the task stays with the previous owner.",
    };
  })();

  return (
    <div>
      <button onClick={() => navigate("/handovers")} className="mb-3 text-sm text-stone-500 hover:text-stone-900 dark:hover:text-stone-100">
        ← Back to handovers
      </button>

      <PageHeader
        title={task?.title ?? "Task handover"}
        subtitle={`Handover from ${names[handover.previous_owner_id] ?? "Unknown"} to ${names[handover.proposed_owner_id] ?? "Unknown"}`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {handover.department_name && <Badge value={handover.department_name} />}
            {isDraft ? (
              <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-dashed border-stone-300 px-2.5 py-1 text-[11px] font-semibold text-stone-600 dark:border-stone-600 dark:text-stone-300">
                <span className="h-1.5 w-1.5 rounded-full bg-current opacity-60" aria-hidden />
                Draft · not sent
              </span>
            ) : (
              <Badge value={handover.status} />
            )}
          </div>
        }
      />

      <div className="mb-6 flex items-start gap-3 rounded-xl border border-brand-200/80 bg-brand-50/50 px-4 py-3 dark:border-brand-800/60 dark:bg-brand-500/10">
        <Compass className="mt-0.5 h-4 w-4 shrink-0 text-brand-600 dark:text-brand-400" aria-hidden />
        <div className="min-w-0">
          <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-brand-700 dark:text-brand-300">
            {nextStep.title}
          </p>
          <p className="mt-1 text-sm leading-relaxed text-stone-700 dark:text-stone-300">{nextStep.description}</p>
        </div>
      </div>

      {isDraft && (
        <div
          aria-live="polite"
          className="mb-6 flex flex-wrap items-center gap-3 rounded-xl border border-dashed border-stone-300 bg-stone-50/80 px-5 py-4 dark:border-stone-700 dark:bg-stone-900/60"
        >
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-stone-900 dark:text-stone-100">Nobody has seen this yet</p>
            <p className="mt-1 text-sm leading-relaxed text-stone-600 dark:text-stone-300">
              {isDraftAuthor
                ? `This handover is a draft — only you can see it. Submit it when the details are ready and ${
                    names[handover.proposed_owner_id] ?? "the proposed owner"
                  } will be notified.`
                : "This handover is still a draft. Its author has not sent it yet."}
            </p>
          </div>
          {isDraftAuthor && (
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" className="min-h-11" onClick={startEditing} disabled={isBusy}>
                <PenLine className="h-4 w-4" aria-hidden /> Edit draft
              </Button>
              <Button className="min-h-11" loading={busy === "submit"} disabled={isBusy} onClick={() => void submitDraft()}>
                <Send className="h-4 w-4" aria-hidden /> Submit handover
              </Button>
            </div>
          )}
        </div>
      )}

      {handover.status === "pending" && canApprove && (
        <div className="mb-6 flex flex-wrap items-center gap-3 rounded-xl border border-amber-200 bg-amber-50 px-5 py-4 dark:border-amber-800 dark:bg-amber-950/50">
          <p className="flex-1 text-sm text-amber-900 dark:text-amber-200">
            {isProposedOwner
              ? "You have been asked to take over this task. Review the context below before accepting."
              : `You can review this handover${handover.department_name ? ` for ${handover.department_name}` : ""}. Check the context below before deciding.`}
          </p>
          <Button
            onClick={() => void act("accept", undefined, "Handover accepted — the previous owner and coordinators can see it.")}
            loading={busy === "accept"}
            disabled={isBusy}
          >
            <Check className="h-4 w-4" aria-hidden /> Accept
          </Button>
          <Button
            variant="secondary"
            disabled={isBusy}
            onClick={() => { setRejectReason(""); setRejectOpen(true); }}
          >
            <X className="h-4 w-4" aria-hidden /> Reject
          </Button>
          <Button
            variant="ghost"
            disabled={isBusy}
            onClick={() => { setClarifyQuestion(""); setClarifyOpen(true); }}
          >
            <MessageCircleQuestion className="h-4 w-4" aria-hidden /> Ask for clarification
          </Button>
        </div>
      )}

      {handover.status === "clarification_requested" && (isPreviousOwner || isAdmin) && (
        <div className="mb-6 flex flex-wrap items-center gap-3 rounded-xl border border-blue-200 bg-blue-50 px-5 py-4 dark:border-blue-800 dark:bg-blue-950/50">
          <p className="flex-1 text-sm text-blue-900 dark:text-blue-200">
            {names[handover.proposed_owner_id] ?? "The proposed owner"} asked a question below. Respond to return the
            handover to pending.
          </p>
          <Button onClick={() => { setRespondMessage(""); setRespondOpen(true); }} disabled={isBusy}>
            <Reply className="h-4 w-4" aria-hidden /> Respond
          </Button>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          {editorOpen && editor && (
            <Card>
              <CardHeader title="Edit draft" />
              <form onSubmit={(event) => void saveDraftEdits(event)} className="space-y-4 p-5">
                {editorError && (
                  <p role="alert" className="text-sm text-red-600 dark:text-red-400">
                    {editorError}
                  </p>
                )}
                <Field label="Proposed new owner">
                  <Select
                    required
                    value={editor.proposed_owner_id}
                    onChange={(e) => setEditor({ ...editor, proposed_owner_id: e.target.value })}
                  >
                    <option value="">Select a team member…</option>
                    {editor.proposed_owner_id &&
                      !members.some((member) => member.user_id === editor.proposed_owner_id) && (
                        <option value={editor.proposed_owner_id}>
                          {names[editor.proposed_owner_id] ?? "Current proposed owner"}
                        </option>
                      )}
                    {members
                      .filter((member) => member.user_id !== task?.assigned_to)
                      .map((member) => (
                        <option key={member.user_id} value={member.user_id}>
                          {member.name}
                        </option>
                      ))}
                  </Select>
                </Field>
                <Field label="Work already completed *">
                  <Textarea
                    required
                    value={editor.completed_work}
                    onChange={(e) => setEditor({ ...editor, completed_work: e.target.value })}
                  />
                </Field>
                <Field label="Work remaining">
                  <Textarea
                    value={editor.remaining_work}
                    onChange={(e) => setEditor({ ...editor, remaining_work: e.target.value })}
                  />
                </Field>
                <Field label="Current state of the work">
                  <Textarea
                    value={editor.current_state}
                    onChange={(e) => setEditor({ ...editor, current_state: e.target.value })}
                  />
                </Field>
                <Field label="Existing blockers">
                  <Textarea
                    value={editor.blockers}
                    onChange={(e) => setEditor({ ...editor, blockers: e.target.value })}
                  />
                </Field>
                <Field label="Next recommended actions">
                  <Textarea
                    value={editor.next_actions}
                    onChange={(e) => setEditor({ ...editor, next_actions: e.target.value })}
                  />
                </Field>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <Field label="Relevant files" hint="File names or links, comma separated.">
                    <Input
                      value={editor.relevant_files}
                      onChange={(e) => setEditor({ ...editor, relevant_files: e.target.value })}
                    />
                  </Field>
                  <Field label="Deadline">
                    <Input
                      type="date"
                      value={editor.deadline}
                      onChange={(e) => setEditor({ ...editor, deadline: e.target.value })}
                    />
                  </Field>
                </div>
                <div className="flex flex-wrap justify-end gap-2">
                  <Button type="button" variant="secondary" onClick={() => setEditorOpen(false)} disabled={isBusy}>
                    Cancel
                  </Button>
                  <Button type="submit" loading={busy === "draft"} disabled={isBusy}>
                    Save draft
                  </Button>
                </div>
              </form>
            </Card>
          )}

          <Card>
            <CardHeader title="Handover context" />
            <div className="divide-y divide-stone-100 dark:divide-stone-800">
              <Section label="Work already completed" value={handover.completed_work} />
              <Section label="Work remaining" value={handover.remaining_work} />
              <Section label="Current state" value={handover.current_state} />
              <Section label="Blockers" value={handover.blockers} />
              <Section label="Next recommended actions" value={handover.next_actions} />
              <Section label="Relevant files" value={handover.relevant_files} />
              <Section label="Target deadline" value={handover.deadline ? formatDate(handover.deadline) : ""} />
              <div className="px-5 py-3.5">
                <p className="text-xs font-medium uppercase tracking-wide text-stone-400">Timeline</p>
                <p className="mt-1 text-sm text-stone-700 dark:text-stone-300">
                  {isDraft ? "Saved" : "Sent"} {formatDate(handover.created_at)}
                  {handover.accepted_at && ` · resolved ${formatDate(handover.accepted_at)}`}
                </p>
              </div>
            </div>
          </Card>

          {task && (
            <Card>
              <CardHeader title="Linked task" />
              <div className="flex items-center justify-between px-5 py-4">
                <div>
                  <p className="text-sm font-medium text-stone-900 dark:text-stone-100">{task.title}</p>
                  <p className="text-xs text-stone-500">
                    Currently assigned to {names[task.assigned_to] ?? "Unknown"} · {task.status}
                  </p>
                </div>
                <Link to={`/tasks/${task.task_id}`}>
                  <Button variant="secondary">Open task</Button>
                </Link>
              </div>
            </Card>
          )}

          <Card>
            <CardHeader title="Discussion" />
            <div className="divide-y divide-stone-100 dark:divide-stone-800">
              {comments.length === 0 && (
                <EmptyState
                  icon={<ArrowLeftRight className="h-6 w-6" aria-hidden />}
                  title="No discussion yet"
                  description="Questions, clarifications and decisions about this handover appear here."
                />
              )}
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
          </Card>
        </div>

        <div className="space-y-6">
          <Card>
            <CardHeader title="Participants" />
            <div className="space-y-3 p-5">
              <div className="flex items-center gap-3">
                <Avatar name={names[handover.previous_owner_id] ?? "Unknown"} />
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{names[handover.previous_owner_id] ?? "Unknown"}</p>
                  <p className="text-xs text-stone-500">Previous owner</p>
                </div>
              </div>
              <div className="flex items-center gap-3">
                <Avatar name={names[handover.proposed_owner_id] ?? "Unknown"} />
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{names[handover.proposed_owner_id] ?? "Unknown"}</p>
                  <p className="text-xs text-stone-500">Proposed new owner</p>
                </div>
              </div>
            </div>
          </Card>

          {(isPreviousOwner || isAdmin) && (handover.status === "pending" || handover.status === "clarification_requested") && (
            <Card className="p-5">
              <p className="mb-3 text-sm font-medium text-stone-900 dark:text-stone-100">Handover controls</p>
              {handover.status === "clarification_requested" ? (
                <p className="mb-3 text-sm text-stone-500">Awaiting your clarification response.</p>
              ) : null}
              <div className="space-y-2">
                {handover.status === "pending" && (
                  <Button
                    variant="secondary"
                    className="w-full"
                    disabled={isBusy}
                    onClick={() => setCancelOpen(true)}
                  >
                    Cancel this handover
                  </Button>
                )}
                {handover.status === "clarification_requested" && (
                  <Button
                    className="w-full"
                    disabled={isBusy}
                    onClick={() => { setRespondMessage(""); setRespondOpen(true); }}
                  >
                    Respond to question
                  </Button>
                )}
              </div>
            </Card>
          )}
        </div>
      </div>

      <PromptModal
        open={rejectOpen}
        onClose={() => { if (!isBusy) setRejectOpen(false); }}
        title="Reject handover"
        description="The current owner keeps the task. Your reason is posted to the task discussion."
        label="Reason *"
        placeholder="I don't have capacity this month…"
        hint="Need a starting point? Try “I don't have capacity this month”, “This needs a skill I don't have”, or “I'm stepping away from the team” — then edit it to fit."
        submitLabel="Reject handover"
        value={rejectReason}
        onChange={setRejectReason}
        onSubmit={() =>
          void act(
            "reject",
            { reason: rejectReason.trim() },
            "Handover declined — your reason is posted to the task for the previous owner.",
          )
        }
        busy={busy === "reject"}
        disabled={isBusy}
        destructive
      />

      <PromptModal
        open={clarifyOpen}
        onClose={() => { if (!isBusy) setClarifyOpen(false); }}
        title="Ask for clarification"
        label="Your question *"
        placeholder="Which motor controller is being replaced?"
        hint="Specific questions get faster answers, for example: “Which file is the latest?”, “Who do I ask for access?”, or “Is the deadline flexible?”"
        submitLabel="Send question"
        value={clarifyQuestion}
        onChange={setClarifyQuestion}
        onSubmit={() =>
          void act("clarify", { question: clarifyQuestion.trim() }, "Your message was sent to the other member and coordinators.")
        }
        busy={busy === "clarify"}
        disabled={isBusy}
      />

      <PromptModal
        open={respondOpen}
        onClose={() => { if (!isBusy) setRespondOpen(false); }}
        title="Respond to clarification"
        label="Your answer *"
        placeholder="The spark MAX, not the talon…"
        submitLabel="Send response"
        value={respondMessage}
        onChange={setRespondMessage}
        onSubmit={() =>
          void act(
            "respond",
            { message: respondMessage.trim() },
            "Your message was sent to the other member and coordinators.",
          )
        }
        busy={busy === "respond"}
        disabled={isBusy}
      />

      <ConfirmDialog
        open={cancelOpen}
        onClose={() => { if (!isBusy) setCancelOpen(false); }}
        onConfirm={() => void act("cancel", undefined, "Handover cancelled")}
        title="Cancel handover"
        message="Cancel this pending handover? The task stays with you."
        confirmLabel="Cancel handover"
        loading={busy === "cancel"}
      />
    </div>
  );
}
