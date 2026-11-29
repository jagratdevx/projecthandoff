import { useState } from "react";
import {
  CheckCircle2,
  Clock,
  ExternalLink,
  GitCommit,
  RefreshCcw,
  Rocket,
  XCircle,
} from "lucide-react";
import { api } from "../api/client";
import type { Deployment, DeploymentsResponse } from "../api/types";
import { useResource } from "../hooks/useResource";
import { Button, EmptyState, PageHeader, SkeletonList } from "../components/ui";
import { timeAgo } from "../lib/format";

const STATUS_STYLES: Record<string, string> = {
  success:
    "bg-emerald-50 text-emerald-700 ring-emerald-600/20 dark:bg-emerald-500/10 dark:text-emerald-300 dark:ring-emerald-400/20",
  failed:
    "bg-red-50 text-red-700 ring-red-600/20 dark:bg-red-500/10 dark:text-red-300 dark:ring-red-400/20",
  rollback:
    "bg-amber-50 text-amber-700 ring-amber-600/20 dark:bg-amber-500/10 dark:text-amber-300 dark:ring-amber-400/20",
};

function StatusBadge({ status }: { status: string }) {
  const style =
    STATUS_STYLES[status] ??
    "bg-stone-100 text-stone-600 ring-stone-500/15 dark:bg-stone-800 dark:text-stone-300 dark:ring-stone-400/20";
  return (
    <span
      className={`inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] font-medium capitalize ring-1 ring-inset ${style}`}
    >
      {status}
    </span>
  );
}

function StatusIcon({ status }: { status: string }) {
  if (status === "success") {
    return (
      <span className="flex h-7 w-7 items-center justify-center rounded-full bg-emerald-50 text-emerald-600 ring-1 ring-emerald-600/15 dark:bg-emerald-500/10 dark:text-emerald-300 dark:ring-emerald-400/20">
        <CheckCircle2 className="h-4 w-4" aria-hidden />
      </span>
    );
  }
  return (
    <span className="flex h-7 w-7 items-center justify-center rounded-full bg-red-50 text-red-600 ring-1 ring-red-600/15 dark:bg-red-500/10 dark:text-red-300 dark:ring-red-400/20">
      <XCircle className="h-4 w-4" aria-hidden />
    </span>
  );
}

function DeploymentRow({ entry, repoUrl }: { entry: Deployment; repoUrl: string }) {
  const commitUrl = entry.url || (repoUrl ? `${repoUrl.replace(/\/$/, "")}/commit/${entry.sha}` : "");
  return (
    <div className="flex gap-3.5 px-5 py-4">
      <div className="flex flex-col items-center">
        <StatusIcon status={entry.status} />
        <span className="mt-2 w-px flex-1 bg-stone-200 dark:bg-stone-800" aria-hidden />
      </div>
      <div className="min-w-0 flex-1 pb-1">
        <div className="flex flex-wrap items-center gap-2">
          <p className="min-w-0 break-words text-sm font-medium text-stone-800 [overflow-wrap:anywhere] dark:text-stone-100">
            {entry.message || "Deployment"}
          </p>
          <StatusBadge status={entry.status} />
        </div>
        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-stone-500 dark:text-stone-400">
          {commitUrl ? (
            <a
              href={commitUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 font-mono text-[11px] text-stone-600 hover:text-brand-600 hover:underline dark:text-stone-300"
              title={entry.sha}
            >
              <GitCommit className="h-3.5 w-3.5" aria-hidden />
              {entry.short_sha || entry.sha.slice(0, 7)}
              <ExternalLink className="h-3 w-3 opacity-60" aria-hidden />
            </a>
          ) : (
            <code className="rounded bg-stone-100 px-1.5 py-0.5 font-mono text-[10px] dark:bg-stone-800">
              {entry.short_sha || entry.sha.slice(0, 7)}
            </code>
          )}
          {entry.author && <span>by {entry.author}</span>}
          <span>{timeAgo(entry.timestamp)}</span>
          {typeof entry.duration_seconds === "number" && (
            <span className="inline-flex items-center gap-1">
              <Clock className="h-3 w-3" aria-hidden />
              {entry.duration_seconds}s
            </span>
          )}
          {entry.trigger === "manual" && <span className="italic">manual run</span>}
          {entry.detail && (
            <span className="text-amber-600 dark:text-amber-400">{entry.detail}</span>
          )}
        </div>
      </div>
    </div>
  );
}

export function Deployments() {
  const [refreshing, setRefreshing] = useState(false);
  const { data, loading, error, reload } = useResource<DeploymentsResponse>(
    () => api("/api/deployments"),
    [],
    15000,
  );

  const items = data?.items ?? [];
  const lastSuccess = data?.current_sha ?? null;
  const successCount = items.filter((entry) => entry.status === "success").length;

  const refresh = async () => {
    setRefreshing(true);
    try {
      await reload();
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <div>
      <PageHeader
        title="Deployments"
        subtitle="Every release pushed to this site, recorded by the updater on the host"
        actions={
          <Button variant="secondary" onClick={() => void refresh()} disabled={refreshing}>
            <RefreshCcw className={`h-4 w-4 ${refreshing ? "animate-spin" : ""}`} aria-hidden />
            {refreshing ? "Refreshing" : "Refresh"}
          </Button>
        }
      />

      {data && (
        <div className="mb-5 grid gap-3 sm:grid-cols-3">
          <div className="card-base p-4">
            <p className="eyebrow">Live commit</p>
            <p className="mt-1.5 font-mono text-sm text-stone-800 dark:text-stone-100">
              {lastSuccess ? lastSuccess.slice(0, 7) : "—"}
            </p>
          </div>
          <div className="card-base p-4">
            <p className="eyebrow">Successful releases</p>
            <p className="mt-1.5 text-sm text-stone-800 dark:text-stone-100">
              {successCount} <span className="text-stone-400">of {data.total} recorded</span>
            </p>
          </div>
          <div className="card-base p-4">
            <p className="eyebrow">Auto-update</p>
            <p className="mt-1.5 text-sm text-stone-800 dark:text-stone-100">
              {data.configured ? "Checking every minute" : "Not configured on this host"}
            </p>
          </div>
        </div>
      )}

      {loading && !data ? (
        <SkeletonList rows={5} />
      ) : error ? (
        <p className="text-sm text-red-600 dark:text-red-400">{error}</p>
      ) : items.length === 0 ? (
        <EmptyState
          icon={<Rocket className="h-10 w-10" aria-hidden />}
          title="No deployments recorded yet"
          description="Push a commit to the project and the updater will log it here after it finishes."
        />
      ) : (
        <div className="card-base divide-y divide-stone-100 overflow-hidden dark:divide-stone-800">
          {items.map((entry) => (
            <DeploymentRow key={`${entry.timestamp}-${entry.sha}-${entry.status}`} entry={entry} repoUrl={data?.repo_url ?? ""} />
          ))}
        </div>
      )}
    </div>
  );
}
