export type Role = "owner" | "admin" | "council" | "teacher" | "coordinator" | "member";
export type DepartmentRole = "coordinator" | "volunteer";
export type TaskStatus = "Not Started" | "In Progress" | "Blocked" | "Under Review" | "Completed";
export type Priority = "Low" | "Medium" | "High" | "Critical";
export type ProjectStatus = "Planning" | "Active" | "On Hold" | "Completed" | "Archived";
export type EventStatus = "Planning" | "Active" | "Completed" | "Cancelled";
export type HandoverStatus = "pending" | "clarification_requested" | "accepted" | "rejected" | "cancelled" | "draft";
export type GigStatus = "open" | "claimed" | "submitted" | "approved" | "reopened";

export interface User {
  user_id: string;
  name: string;
  email: string;
  role: Role;
  team_id: string;
  joined_at: string;
  status: "active" | "inactive";
  departments?: Array<{ department_id: string; name: string; role: DepartmentRole }>;
}

export interface Team {
  team_id: string;
  name: string;
  description: string;
  owner_id: string;
  created_at: string;
  status: string;
  drive_folder_id?: string;
  drive_folder_url?: string;
}

/** A user's membership in a team, including completed (archived) events. */
export interface TeamMembership {
  team_id: string;
  name: string;
  description: string;
  status: string;
  role: Role;
  state: "active" | "observer" | "removed";
  is_current: boolean;
  joined_at: string;
}

/** Standings row returned by GET /api/dashboard/credits. */
export interface CreditEntry {
  user_id: string;
  name: string;
  points: number;
  rank: number;
  tasks_completed?: number;
  handovers_accepted?: number;
}

/** Team-level standings, including the signed-in member's leadership position. */
export type TeamMembershipLeadership = CreditEntry;

/** State of the reusable team invite code for the current event. */
export interface TeamCodeStatus {
  active: boolean;
  status: "none" | "pending" | "revoked" | "expired" | string;
  invitation_id?: string;
}

export interface CreditsDashboard {
  me: CreditEntry;
  team: TeamMembershipLeadership[];
  departments: Array<{
    department_id: string;
    name: string;
    points: number;
    rank: number;
    member_count: number;
    tasks_completed: number;
    handovers_accepted: number;
    members: CreditEntry[];
  }>;
}

/** Shared zero state used when no team is selected. Import as a value, not a type. */
export const EMPTY_CREDITS: CreditsDashboard = {
  me: { user_id: "", name: "", points: 0, rank: 0 },
  team: [],
  departments: [],
};

/** Archived-team overview returned by GET /api/archive/{team_id}/summary. */
export interface ArchiveSummary {
  team: Pick<Team, "team_id" | "name" | "description" | "status">;
  counts: Record<string, number>;
}

export interface DepartmentMember {
  department_id: string;
  user_id: string;
  role: DepartmentRole;
  added_by: string;
  added_at: string;
  name?: string;
  email?: string;
}

/** GET /api/teams/{id}/drive/status */
export interface TeamDriveStatus {
  storage_mode: string;
  client_configured: boolean;
  connected: boolean;
  /** True when the team runs on the organizer's (host) Drive account rather than its own OAuth connection. */
  via_host?: boolean;
  account: string | null;
  folder: { id: string; url: string } | null;
}

/** A small, self-contained piece of volunteer work that anyone can claim. */
export interface Gig {
  gig_id: string;
  title: string;
  description: string;
  requirements: string;
  points: number;
  /** Optional target date (ISO date string); empty when the gig has no deadline. */
  deadline?: string;
  /** Optional rough effort label for volunteers, e.g. "2–3 hours". */
  effort?: string;
  status: GigStatus;
  created_by: string;
  claimed_by: string | null;
  claimed_at: string | null;
  submitted_at: string | null;
  approved_by: string | null;
  approved_at: string | null;
  department_id: string | null;
  created_at: string;
  /** Linked task created when the gig is claimed. */
  task_id?: string;
  /** Optional enriched display names, when the backend provides them. */
  created_by_name?: string;
  claimed_by_name?: string;
  approved_by_name?: string;
  department_name?: string;
}

export interface GigCreateRequest {
  title: string;
  description: string;
  requirements: string;
  points: number;
  department_id?: string;
  deadline?: string;
  effort?: string;
}

export interface AwardCreditsRequest {
  user_id: string;
  points: number;
  reason: string;
}

export interface Project {
  project_id: string;
  name: string;
  description: string;
  owner_id: string;
  start_date: string;
  deadline: string;
  status: ProjectStatus;
  priority: Priority;
  created_at: string;
  updated_at: string;
  department_id: string;
  requirements: string;
  owner_name?: string;
  department_name?: string;
  /** Present on project detail; members assignable to this project's department. */
  assignable_members?: DepartmentMember[];
  progress?: { total: number; completed: number };
}

/** A team user or a department membership enlisted as an assignable project member. */
export type ProjectMember = Pick<User, "user_id"> & { name?: string; email?: string };

export interface Task {
  task_id: string;
  project_id: string;
  event_id: string;
  department_id: string;
  title: string;
  description: string;
  assigned_to: string;
  created_by: string;
  priority: Priority;
  status: TaskStatus;
  deadline: string;
  version: string;
  created_at: string;
  updated_at: string;
  /** Set when this task was created by claiming a gig. */
  gig_id?: string;
  assignee_name?: string;
  task_title?: string;
}

export interface TaskStatusRequest {
  request_id: string;
  task_id: string;
  requested_by: string;
  requested_status: TaskStatus;
  note: string;
  status: "pending" | "approved" | "rejected";
  reviewed_by?: string;
  created_at: string;
  reviewed_at?: string;
  requested_by_name?: string;
  reviewed_by_name?: string;
  /** Enriched for the team-wide approval queue. */
  task_title?: string;
}

/** An in-app message for one member (status decisions, handovers, gigs, expiry). */
export interface Notification {
  notification_id: string;
  team_id: string;
  user_id: string;
  kind: string;
  title: string;
  body: string;
  link: string;
  read: "0" | "1" | boolean;
  created_at: string;
}

export interface Comment {
  comment_id: string;
  task_id: string;
  user_id: string;
  comment: string;
  created_at: string;
}

export interface Handover {
  handover_id: string;
  task_id: string;
  previous_owner_id: string;
  proposed_owner_id: string;
  completed_work: string;
  remaining_work: string;
  current_state: string;
  blockers: string;
  next_actions: string;
  relevant_files: string;
  deadline: string;
  status: HandoverStatus;
  created_at: string;
  accepted_at: string;
  task_title?: string;
  previous_owner_name?: string;
  proposed_owner_name?: string;
  department_id?: string;
  department_name?: string;
  can_approve?: boolean;
}

export interface Event {
  event_id: string;
  name: string;
  description: string;
  start_date: string;
  end_date: string;
  owner_id: string;
  status: EventStatus;
  created_at: string;
  progress?: { total: number; completed: number };
}

export interface Department {
  department_id: string;
  event_id: string;
  name: string;
  coordinator_id: string;
  description: string;
  status: "Active" | "Archived";
  coordinator_name?: string;
  member_ids?: string[];
  member_count?: number;
  progress?: { total: number; completed: number };
  event_name?: string;
  folder_id?: string;
  folder_url?: string | null;
  created_at?: string;
  team_id?: string;
  my_role?: DepartmentRole | "";
  can_manage?: boolean;
}

export interface Activity {
  activity_id: string;
  team_id: string;
  project_id: string;
  task_id: string;
  user_id: string;
  action: string;
  description: string;
  timestamp: string;
  user_name?: string;
  department_id?: string;
  /** "main" or "department" — archived feeds separate the two sources. */
  source?: string;
}

/** One auto-update run recorded by the host's deployment ledger. */
export interface Deployment {
  id?: string;
  timestamp: string;
  sha: string;
  short_sha?: string;
  message?: string;
  author?: string;
  status: "success" | "failed" | "rollback";
  duration_seconds?: number;
  trigger?: "auto" | "manual";
  detail?: string;
  url?: string;
}

export interface DeploymentsResponse {
  items: Deployment[];
  total: number;
  current_sha: string | null;
  repo_url: string;
  configured: boolean;
}

export interface Attachment {
  attachment_id: string;
  task_id: string;
  project_id: string;
  drive_file_id: string;
  file_name: string;
  uploaded_by: string;
  uploaded_at: string;
}

export interface Invitation {
  invitation_id: string;
  team_id: string;
  email: string;
  role: Role;
  expires_at: string;
  status: "pending" | "accepted" | "revoked" | "expired";
  token?: string;
  invite_url?: string;
  department_id?: string;
  department_role?: DepartmentRole;
  /** "team_code" for a reusable code, "invite" for a single-use invitation. */
  kind?: "team_code" | "invite";
  reusable?: boolean;
}

/** Payload returned by GET /api/invitations/validate. */
export interface InvitationValidation {
  team_name: string;
  team_id: string;
  role: Role | string;
  email: string;
  kind?: "team_code" | "invite";
  reusable?: boolean;
  department_id?: string;
  department_name?: string;
  department_role?: DepartmentRole;
}

export interface DashboardData {
  stats: {
    active_projects: number;
    my_open_tasks: number;
    pending_handovers: number;
    upcoming_deadlines: number;
    overdue_tasks: number;
    team_size: number;
    my_points: number;
  };
  projects: Project[];
  my_tasks: Task[];
  upcoming_deadlines: Task[];
  incoming_handovers: Handover[];
  outgoing_handovers: Handover[];
  events: Event[];
  departments: Department[];
  activity: Activity[];
}
