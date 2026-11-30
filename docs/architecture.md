# ProjectHandoff — Architecture

## 1. High-level picture

```
┌────────────────────────────────────────────────────────────────────────────┐
│  Browser (React 18 + TypeScript, Vite build)                               │
│    pages/ 13 screens · api/client.ts (fetch + token + sync bus)            │
│    state/AuthContext · state/ToastContext · hooks/useResource (polling)    │
└──────────────────────────────┬─────────────────────────────────────────────┘
                               │ HTTPS, JSON, bearer token
                               │ (vite dev proxy → :8000 in development)
┌──────────────────────────────▼─────────────────────────────────────────────┐
│  FastAPI backend (Python 3.14)                                             │
│    routers/ (auth, teams, projects, tasks, handovers, events, gigs,           │
│              credits, departments, attachments, activity, dashboard, sync)   │
│    deps.py  — auth (HMAC token → user), require_team, require_roles         │
│    schemas/ — Pydantic request/response models                              │
├────────────────────────────────────────────────────────────────────────────┤
│  services/csvstore.py  — THE storage engine (only state boundary)           │
│    per-scope asyncio locks · optimistic concurrency · rotating backups      │
├────────────────────────────────────────────────────────────────────────────┤
│  services/drive/       — one of two backends, chosen at startup             │
│    GoogleDriveBackend  (googleapiclient, organizer OAuth token)             │
│    LocalDriveBackend   (filesystem mirror, dev-only, explicit opt-in)       │
└──────────────────────────────┬─────────────────────────────────────────────┘
                               ▼
                    Google Drive folder (organizer account)
                    CSV tables (source of truth) + upload files + backups
```

Single FastAPI process, no database server. **Every persistent byte lives in the
Drive backend** — CSV tables for structured data, regular files for uploads.

## 2. The CSV storage engine (`services/csvstore.py`)

### Tables & scopes

Two scopes:

- **Global** — `users.csv`, `teams.csv`, `credentials.csv` (password hashes),
  `invitations.csv`, `activity.csv`, `team_memberships.csv` → `TeamData/`
- **Team** — `projects`, `events`, `departments`, `department_members`,
  `department_activity`, `activity_log`, `tasks`, `handovers`, `comments`,
  `gigs`, `credits`, `attachments` → `TeamData/{team_id}/`

Beyond the product spec, two pragmatic additions: `credentials.csv`
(auth decoupled from the public `users` table) and `department_members.csv`
(many-to-many between departments and users; composite key, no id column —
explicitly excluded from id validation). Departments are event-scoped CSV rows
with a human-readable Drive folder at `Departments/{name}/` inside the team folder.
Tasks carry `department_id` directly and restrict assignees to active
`department_members`. Uploads keep the existing `Projects/{project_id}/files`
Drive path so no folders are orphaned. `gigs.csv` holds the volunteer work
board, and `credits.csv` stores one row per award with a deterministic
`credit_id` derived from its source (task, handover, gig or manual award), so
replayed approvals or patches are harmless.

`team_memberships.csv` is authoritative for per-team role and state
(`active`/`observer`/`removed`); `users.team_id/role` are mirrors of the current
context so existing single-team endpoints keep working. `activity_log.csv` mirrors
main and department activity entries with a `source` column and is never trimmed by
the global activity cap. Completing a team flips `teams.status` to `archived`;
`CsvStore.mutate` then rejects team-scoped writes, Drive grants become reader-only,
and the archive APIs read `activity_log.csv` for durable memories.

### Serialization & correctness

FastAPI handles requests concurrently, so the engine enforces correctness with:

1. **Per-(team, table) asyncio locks** — inserts/mutations never interleave for
   the same table.
2. **Optimistic concurrency** — every write is read-modify-write under the
   lock: re-read the file, verify it still matches the revision seen when the
   caller loaded rows, write atomically (tmp file + replace semantics through
   the backend), keeping a version counter. Conflicts (a write between our read
   and write) raise `StaleRevision`.
3. **Bounded retry** — `StaleRevision` and transient Drive errors are retried
   up to 4 times; auth failures propagate immediately (retrying cannot help).
4. **Backups** — after *every* successful write, the previous revision is
   copied to `Backups/{scope}/{table}/{timestamp}-{table}.csv`, retention
   capped (`PH_BACKUP_RETENTION`, default 20, newest kept).
5. **Corruption recovery** — on parse failure the engine transparently tries
   backups newest-first and restores the newest parseable one, then logs
   loudly. A corrupt empty file (truncated upload, interrupted transfer) is a
   *recoverable* state, not data loss.
6. **Typed rows** — values cross the boundary as strict strings; CSV round-trip
   is exercised by dedicated serialization tests (newlines, quotes, unicode).

### Credits ledger & gig board

Awards are rows in the team-scoped `credits.csv` table, not mutable counters on
users. Every point comes from one of four sources:

| Source | Action row | Points |
| --- | --- | --- |
| First task completion | `task_completed` | 10, to `assigned_to` |
| Handover acceptance | `handover_accepted` | 5, to the proposed owner |
| Gig approval | `gig_approved` | the gig's configured value, to `claimed_by` |
| Exceptional-work award | `exceptional_award` | the reviewer's chosen value |

All four use a deterministic `credit_id` derived from the source entity, and
`award_once` skips an insert when that ID already exists — re-approving a status
request, re-patching a task, repeating a gig approval or retrying a manual award
cannot inflate totals. `GET /api/dashboard/credits` aggregates the ledger into a
ranked team leaderboard (points, completed tasks, accepted handovers), and
`GET /api/dashboard` exposes the caller's `my_points`.

The **Gig board** (`gigs.csv`) is the volunteer-first path for one-off work that
is not a project task. A gig stores a title, description, optional
`department_id`/`event_id`, a positive `points` value, `created_by`, lifecycle
`status`, and the claim/submission/approval stamps. The lifecycle is
`open → claimed → submitted → approved`; `reopen` returns the row to `open` and
clears `claimed_by` without creating a credit.

- **Create** requires full access (owner/admin/council/teacher) or the
  coordinator of the gig's department; an unknown department or non-positive
  points is rejected.
- **Claim** is open to any active team member, but only while the gig is `open`
  and only once — the claim is exclusive.
- **Submit** is claimant-only. **Approve** is a reviewer action (full access or
  the department's coordinator) and pays the configured points exactly once.
- **Unclaimed work reopened** can be claimed by someone else; an approved gig
  reopened later keeps the credit it already earned and still does not award
  again.
- Team-scoped writes are rejected with `409` after the team is archived, exactly
  like tasks and handovers.

**Exceptional-work awards** use `POST /api/credits/exceptional` with
`{user_id, points, reason, department_id}`. Full access may award any active
team member. A department coordinator may award only a member of a department
they coordinate, and the recipient must actually belong to that department;
regular members receive `403`. The award lands in the same ledger and therefore
appears in `my_points` and the leaderboard immediately.

### Atomicity boundaries

A logical operation (e.g. "accept handover") spans multiple tables
(handovers + tasks + comments + activity). Each table write is individually
atomic and backed up; the sequencing (handover → task → comment → activity)
is ordered so a crash between steps leaves a consistent, discoverable state
(the handover row is the entry point for any reconciliation).

## 3. Drive backends (`services/drive/`)

`DriveBackend` is the abstract interface: `read_file`, `write_file`,
`append_row`-friendly reads, `upload_file`, `download_file`, `delete_file`,
`list_folder`, `ensure_folder`, `file_exists` — plus typed exceptions
(`DriveAuthError`, `DriveTransientError`, `StaleRevision`, `NotFoundError`).

- **GoogleDriveBackend** — talks to Drive v3 via the organizer's OAuth token.
  Folder hierarchy mirrors the data layout (below). Uploads are resumable
  media uploads; content revisions are guarded by optimistic checks on file
  content revisions.
- **LocalDriveBackend** — filesystem mirror with the identical API used for
  development and for the test-suite's `FakeDriveService`. It exists so the
  whole engine is exercisable without network/credentials.

### Mode selection (`drive/factory.py`) — no silent fallback

| `PH_STORAGE_MODE` | Behaviour |
| --- | --- |
| `auto` | Use Drive if a valid OAuth token exists; otherwise **fail startup** with precise setup instructions. |
| `drive` | Require Drive outright. |
| `local` | Local filesystem **only** with explicit `PH_ALLOW_LOCAL_STORAGE=true`; startup logs a prominent warning that data is not on Drive. |

Silent degradation is treated as a bug: a misconfiguration must stop the
startup, never quietly pick a different storage root.

### Drive layout

```
ProjectHandoff/                     (root folder id or auto-created name)
├── TeamData/
│   ├── users.csv … activity.csv    (global tables)
│   └── {team_id}/
│       ├── projects.csv … attachments.csv
│       └── files/{attachment_id}/{file_name}
├── Projects/{team_id}/{project_id}/files/{attachment_id}/{file_name}
├── Events/{team_id}/{event_id}/files/{attachment_id}/{file_name}
└── Backups/{scope}/{table}/{ts}-{table}.csv
```

Uploads live in per-attachment folders keyed by a UUID, so file names can be
human-friendly without collisions.

## 4. Authentication & authorization

- **Registration/login**: email + password. PBKDF2-HMAC-SHA256 (200 000
  iterations, per-salt) hashes stored in `credentials.csv`, keyed by `user_id`
  (email changes don't orphan hashes; duplicate emails rejected).
- **Tokens**: stateless, HMAC-signed claim set `{sub, team, role, iat, exp}`
  (`PH_SECRET_KEY`, default TTL 168 h). No session table: every request
  re-derives identity from the signed token plus a 5-second in-memory user
  cache (invalidated by any users-table write via `invalidate_user_cache`).
- **Team roles**: `owner` (creator) > `admin` > `coordinator` > `member`.
  Route guards `require_team` (must belong to a team) and `require_roles`.
- **Gig permissions**: creating a gig requires full access or the coordinator
  of that department; any active team member may claim an open gig; only the
  claimant may submit; approval requires full access or the department's
  coordinator. **Exceptional awards** are full-access-only for the whole team,
  or department-scoped for a coordinator (recipient must be a member of a
  department they coordinate).
- **Invitations**: legacy invite links are single-use, 7-day expiry, email-bound
  (invitee must register with exactly the invited address), stored as SHA-256
  hash with a shareable URL `…/join?token=…`.
- **Team codes**: `POST /api/teams/{id}/team-code` creates a reusable 8-character
  uppercase code. The code is normalized (trimmed, uppercased, `-`/spaces
  removed), hashed with HMAC-SHA256 keyed by `PH_SECRET_KEY` (`hash_invite_code`),
  and stored in `invitations.csv` with `code_kind=team_code`, `email="*"` and no
  expiry. It is valid until `…/team-code/revoke` marks it revoked; joining as a
  new user (`register`) or an existing user (`invitations/accept`) uses the same
  `invite_token` field as legacy links but skips the email match and never
  consumes the row. `GET /api/invitations/validate` reports `kind=team_code`,
  `reusable=true`, `email="*"` and the member role — codes cannot grant
  owner/admin.

## 5. The handover state machine (headline feature)

```
                     propose (assignee or admin)
  ┌──────────────────────────────────────────────────────────┐
  │                                                          ▼
  │                                                     ┌────────┐
  │            previous owner cancels                   │pending │
  │        ┌────────────────────────────────────────────┴───┬────┘
  │        │                                                │
  ▼        │ proposed owner accepts           proposed owner│   proposed owner
┌────────┐ │                                  requests info│   rejects (reason)
│cancelled│ │                                               ▼      ▼
└────────┘ │                                        ┌──────────────────┐
           │                                        │clarification_req.│──┐
           │                                        └────────┬─────────┘  │
           │                previous owner responds (→ pending)│            │
           │                       previous owner responds     │            │
           │                              (from cancelled/     │            │
           │                               rejected → pending) │            │
           └───────────────────────────────────────────────────┴────────────┘
```

Rules enforced server-side:

- Only the **current assignee** (or an admin) may propose; only the
  **proposed owner** may accept / reject / request clarification.
- `accept` valid only from `pending`; `respond` valid from
  `clarification_requested`, `cancelled` or `rejected` (back to `pending`).
- One open handover per task (`pending`/`clarification_requested`).
- Every action posts a human-readable comment on the task and an activity log
  entry — the structured record is never hidden in an admin screen.
- `accept` reassigns the task, bumps `version`, stamps `accepted_at`, and awards
  the proposed owner 5 credits with a deterministic handover-scoped ID.
- Handover history and the structured record stay queryable from the task
  detail page.

## 6. Frontend architecture

- **API layer** (`api/client.ts`): thin `fetch` wrapper with token injection,
  typed `ApiError`, 401 → token clear + redirect, and a **sync bus** — a tiny
  event emitter tracking inflight count, transport errors and
  `lastSyncedAt`.
- **Sync indicator** (top bar) subscribes to the sync bus: green (last sync
  time), amber pulse (requests inflight), red (transport error). Data refresh
  happens after every mutating action (explicit `reload()`) plus 10–15 s
  background polling (`useResource`), paused while the tab is hidden.
- **State**: no global data store; `AuthContext` holds the session, pages own
  their data via `useResource`. Toasts via `ToastContext`.
- **Volunteer-friendly role gating**: the UI hides owner/admin-only controls
  (invites, team codes, role changes, Drive settings) for members and department
  volunteers, showing only their tasks, handovers and uploads. This is a UX
  simplification, not a security boundary: the same FastAPI guards return `403`
  for direct member mutations.
- **Design system**: Tailwind with a small component kit (`components/ui.tsx`)
  — buttons, fields, modals, badges, progress bars, skeletons — plus a class
  strategy dark mode (`ph_theme` in localStorage, OS default first).
- **Routing**: React Router; `AuthGate` for `/login /register /join`
  (redirect signed-in users), `ProtectedLayout` guards the app shell
  (`Layout` renders `<Outlet/>`) around 10 authenticated routes.

## 7. Testing strategy

- **Backend pytest suite**: CSV serialization round-trips (including legacy
  invitation headers and `code_kind`), storage engine behaviour (locks,
  revision conflicts, retries, backups, corruption recovery); the full API
  surface through FastAPI's TestClient; team-code hashing/reuse/revocation;
  credits awards, gig lifecycle and exceptional-award permissions plus
  leaderboard scoping; Drive client behaviour against a fake
  Drive service (real `HttpError` semantics, arming flaky/auth-failure faults);
  OAuth flow logic. No network, no credentials.
- **Frontend**: `tsc --noEmit` under strict flags + production Vite build as
  the CI-style gate.
- **E2E smoke**: a local-mode backend exercised with real curl flows
  (register → team → project → task → handover → accept → comments →
  attachments → events → departments), verified against the resulting CSVs.

## 8. Failure & recovery posture

| Failure | Outcome |
| --- | --- |
| Drive 5xx / transient network | bounded retry in the engine; sync indicator flags transport errors in the UI |
| OAuth token revoked | `DriveAuthError` → surfaced; organizer re-authorizes from Settings; no silent fallback |
| CSV corrupted (bad write/transfer) | automatic restore from newest parseable backup |
| Two writers race | optimistic revision check + bounded retry; never lost-update-by-default |
| Accidental deletion | rotating backups retain the last 20 revisions per table |
