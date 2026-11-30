import { useMemo, useState, type FormEvent, type ReactNode } from "react";
import { Briefcase, Check, Plus, RotateCcw, Send, Sparkles } from "lucide-react";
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
  Textarea,
} from "../components/ui";
import { formatDate } from "../lib/format";

interface GigForm {
  title: string;
  description: string;
  requirements: string;
  points: string;
  department_id: string;
}

const EMPTY_GIG: GigForm = {
  title: "",
  description: "",
  requirements: "",
  points: "10",
  department_id: "",
};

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

function PointsPill({ points }: { points: number }) {
  return (
    <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-brand-700 px-2.5 py-1 text-[11px] font-semibold tabular-nums text-white shadow-sm ring-1 ring-inset ring-white/15">
      <Sparkles className="h-3 w-3" aria-hidden />
      {points} pts
    </span>
  );
}

function GigRow({ gig, meta, actions }: { gig: Gig; meta?: string; actions?: ReactNode }) {
  const details = [meta, gig.claimed_by_name ? `claimed by ${gig.claimed_by_name}` : "", `posted ${formatDate(gig.created_at)}`]
    .filter(Boolean)
    .join(" · ");
  return (
    <div className="flex flex-wrap items-start justify-between gap-3 px-5 py-4">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-sm font-semibold text-stone-900 dark:text-stone-100">{gig.title}</p>
          <GigStatusPill status={gig.status} />
        </div>
        {gig.description && (
          <p className="mt-1 text-sm leading-relaxed text-stone-600 dark:text-stone-300">{gig.description}</p>
        )}
        {gig.requirements && (
          <p className="mt-1.5 text-xs leading-relaxed text-stone-500 dark:text-stone-400">
            <span className="font-medium text-stone-600 dark:text-stone-300">Needs:</span> {gig.requirements}
          </p>
        )}
        {details && <p className="mt-1.5 text-xs text-stone-500 dark:text-stone-400">{details}</p>}
      </div>
      <div className="flex shrink-0 flex-col items-end gap-2">
        <PointsPill points={gig.points} />
        {actions}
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

  const departmentName = (gig: Gig) =>
    gig.department_name ?? departments?.find((department) => department.department_id === gig.department_id)?.name;

  const { board, myGigs, review, history } = useMemo(() => {
    const all = gigs ?? [];
    const isMine = (gig: Gig) => !!user && gig.claimed_by === user.user_id;
    const newestFirst = (a: Gig, b: Gig) => (b.created_at ?? "").localeCompare(a.created_at ?? "");
    return {
      myGigs: all
        .filter((gig) => isMine(gig) && gig.status !== "open" && gig.status !== "reopened")
        .sort(newestFirst),
      board: all
        .filter((gig) => gig.status === "open" || gig.status === "reopened")
        .sort((a, b) => (a.status === b.status ? newestFirst(a, b) : a.status === "open" ? -1 : 1)),
      review: all.filter((gig) => gig.status === "submitted" && !isMine(gig)).sort(newestFirst),
      history: all.filter((gig) => gig.status === "approved" && !isMine(gig)).sort(newestFirst),
    };
  }, [gigs, user]);

  const act = async (gig: Gig, action: "claim" | "submit" | "approve" | "reopen", success: string) => {
    if (readOnly) return;
    setBusy(`${gig.gig_id}:${action}`);
    try {
      await api(`/api/gigs/${gig.gig_id}/${action}`, { method: "POST" });
      toast.push("success", success);
      await reload();
    } catch (err) {
      toast.push("error", err instanceof Error ? err.message : "That action did not go through");
    } finally {
      setBusy(null);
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
          loading={isBusy(gig, "claim")}
          onClick={() => void act(gig, "claim", "Gig claimed — it is yours to finish")}
        >
          Claim gig
        </Button>
      );
    }
    if (scope === "mine") {
      if (gig.status === "claimed") {
        return (
          <Button
            className="px-3 py-1.5 text-xs"
            loading={isBusy(gig, "submit")}
            onClick={() => void act(gig, "submit", "Submitted — leadership will review it")}
          >
            <Send className="h-3.5 w-3.5" aria-hidden /> Submit for review
          </Button>
        );
      }
      if (gig.status === "submitted") {
        return <span className="text-xs font-medium text-stone-500 dark:text-stone-400">Awaiting approval</span>;
      }
      return <span className="text-xs font-medium text-emerald-600 dark:text-emerald-400">Approved</span>;
    }
    if (scope === "review") {
      return (
        <div className="flex flex-wrap justify-end gap-2">
          <Button
            className="px-3 py-1.5 text-xs"
            loading={isBusy(gig, "approve")}
            onClick={() => void act(gig, "approve", "Gig approved — points awarded")}
          >
            <Check className="h-3.5 w-3.5" aria-hidden /> Approve
          </Button>
          <Button
            variant="secondary"
            className="px-3 py-1.5 text-xs"
            loading={isBusy(gig, "reopen")}
            onClick={() => void act(gig, "reopen", "Gig reopened for more work")}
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
        onClick={() => void act(gig, "reopen", "Gig reopened — it is back on the board")}
      >
        <RotateCcw className="h-3.5 w-3.5" aria-hidden /> Reopen
      </Button>
    );
  };

  const hasAnyGigs = (gigs ?? []).length > 0;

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
          {myGigs.length > 0 && (
            <Card className="editorial-accent overflow-hidden">
              <CardHeader title={`My gigs (${myGigs.length})`} />
              <div className="divide-y divide-stone-100 dark:divide-stone-800">
                {myGigs.map((gig) => (
                  <GigRow
                    key={gig.gig_id}
                    gig={gig}
                    meta={departmentName(gig)}
                    actions={actionsFor(gig, "mine")}
                  />
                ))}
              </div>
            </Card>
          )}

          <Card className="overflow-hidden">
            <CardHeader title={`Open gigs (${board.length})`} />
            {board.length === 0 ? (
              <p className="px-5 py-6 text-sm text-stone-500">
                Nothing open right now. Claimed gigs are being worked on — check back soon.
              </p>
            ) : (
              <div className="divide-y divide-stone-100 dark:divide-stone-800">
                {board.map((gig) => (
                  <GigRow
                    key={gig.gig_id}
                    gig={gig}
                    meta={departmentName(gig)}
                    actions={actionsFor(gig, "board")}
                  />
                ))}
              </div>
            )}
          </Card>

          {canLead && review.length > 0 && (
            <Card className="overflow-hidden">
              <CardHeader title={`Waiting for review (${review.length})`} />
              <div className="divide-y divide-stone-100 dark:divide-stone-800">
                {review.map((gig) => (
                  <GigRow
                    key={gig.gig_id}
                    gig={gig}
                    meta={departmentName(gig)}
                    actions={actionsFor(gig, "review")}
                  />
                ))}
              </div>
            </Card>
          )}

          {canLead && history.length > 0 && (
            <Card className="overflow-hidden">
              <CardHeader title={`Approved by the team (${history.length})`} />
              <div className="divide-y divide-stone-100 dark:divide-stone-800">
                {history.map((gig) => (
                  <GigRow
                    key={gig.gig_id}
                    gig={gig}
                    meta={departmentName(gig)}
                    actions={actionsFor(gig, "history")}
                  />
                ))}
              </div>
            </Card>
          )}
        </div>
      )}

      <AdminOnly>
        <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="Post a gig" wide>
          <form onSubmit={(event) => void create(event)} className="space-y-4">
            {formError && <p className="text-sm text-red-600 dark:text-red-400">{formError}</p>}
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
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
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
