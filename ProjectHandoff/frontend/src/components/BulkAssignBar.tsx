import { Button, Select } from "./ui";

export interface BulkMemberOption {
  user_id: string;
  name: string;
}

export interface BulkProgress {
  done: number;
  total: number;
}

interface BulkAssignBarProps {
  /** How many visible, editable tasks are selected. */
  count: number;
  /** Context-dependent primary action: "Assign" or "Reassign". */
  actionLabel: string;
  members: BulkMemberOption[];
  memberId: string;
  onMemberChange: (memberId: string) => void;
  onApply: () => void;
  onClear: () => void;
  running: boolean;
  progress: BulkProgress | null;
}

/**
 * Inline action bar for assigning several tasks at once. Only rendered for
 * coordinators and full-access members, and only while something is selected.
 */
export function BulkAssignBar({
  count,
  actionLabel,
  members,
  memberId,
  onMemberChange,
  onApply,
  onClear,
  running,
  progress,
}: BulkAssignBarProps) {
  const busyLabel = progress ? `Assigning ${progress.done}/${progress.total}…` : "Assigning…";
  return (
    <div
      role="region"
      aria-label="Bulk assign selected tasks"
      className="mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-brand-200 bg-brand-50/70 px-3 py-2.5 dark:border-brand-800 dark:bg-brand-500/10"
    >
      <p className="text-sm font-semibold text-brand-900 dark:text-brand-100">
        {count} selected
      </p>
      <Select
        value={memberId}
        onChange={(event) => onMemberChange(event.target.value)}
        disabled={running}
        aria-label="Member to assign the selected tasks to"
        className="w-full sm:w-auto sm:max-w-[220px]"
      >
        <option value="">Choose a member…</option>
        {members.map((member) => (
          <option key={member.user_id} value={member.user_id}>
            {member.name}
          </option>
        ))}
      </Select>
      <Button onClick={onApply} loading={running} disabled={running || !memberId || count === 0}>
        {running ? busyLabel : actionLabel}
      </Button>
      <Button variant="secondary" onClick={onClear} disabled={running}>
        Clear
      </Button>
      {running && progress && (
        <span role="status" aria-live="polite" className="sr-only">
          Assigned {progress.done} of {progress.total} tasks
        </span>
      )}
    </div>
  );
}
