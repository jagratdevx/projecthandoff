# ProjectHandoff

A production-quality team coordination web app for student clubs — with a **structured task handover** workflow as its headline feature. Built with a React + TypeScript frontend and a FastAPI backend that stores **structured data in Supabase Postgres** and **uploaded files in each team's own Google Drive folder**.

> **Why this split?** Tasks, members, handovers and every other table live in Supabase, so the app is fast and needs no Drive round-trip for a page load. Uploaded files and CSV snapshots live in the team's own Drive, so the club's artifacts stay browsable in Drive and survive any database reset. Google Drive mode (all data as CSV files in Drive) and an explicit local mode still work.

## Table of contents

- [Purpose — why this app exists](#purpose--why-this-app-exists)
  - [The storage philosophy, in one paragraph](#the-storage-philosophy-in-one-paragraph)
- [Features](#features)
- [Stack](#stack)
- [Quickstart (local development)](#quickstart-local-development)
  - [0. Configure everything with one command (macOS, Linux, Windows)](#0-configure-everything-with-one-command-macos-linux-windows)
  - [1. Backend](#1-backend)
  - [2. Frontend](#2-frontend)
  - [Live backend logs in the browser](#live-backend-logs-in-the-browser)
- [Google Drive setup — step by step](#google-drive-setup--step-by-step)
  - [Step 1 — Create a Google Cloud project](#step-1--create-a-google-cloud-project)
  - [Step 2 — Enable the Google Drive API](#step-2--enable-the-google-drive-api)
  - [Step 3 — Configure the OAuth consent screen](#step-3--configure-the-oauth-consent-screen)
  - [Step 4 — Create the OAuth client](#step-4--create-the-oauth-client)
  - [Step 5 — Create the team in the app](#step-5--create-the-team-in-the-app)
  - [Legacy single-organizer mode (optional)](#legacy-single-organizer-mode-optional)
  - [Troubleshooting Google setup](#troubleshooting-google-setup)
- [Using the app — the guided tour](#using-the-app--the-guided-tour)
  - [Accounts: register, log in, join a team](#accounts-register-log-in-join-a-team)
    - [Join with a team code](#join-with-a-team-code)
  - [Roles — who can do what](#roles--who-can-do-what)
  - [Projects](#projects)
  - [Tasks](#tasks)
  - [Gigs — pick up work without waiting for an assignment](#gigs--pick-up-work-without-waiting-for-an-assignment)
  - [Exceptional-work awards](#exceptional-work-awards)
  - [Handovers — the whole point](#handovers--the-whole-point)
  - [Events & departments](#events--departments)
  - [Attachments](#attachments)
  - [Dashboard & activity](#dashboard--activity)
  - [Settings](#settings)
  - [How syncing works (and why it feels fast)](#how-syncing-works-and-why-it-feels-fast)
- [Configuration (`PH_`-prefixed, see `.env.example`)](#configuration-ph_-prefixed-see-envexample)
  - [Storage modes](#storage-modes)
  - [Security defaults](#security-defaults)
  - [Deploying for real](#deploying-for-real)
- [Tests](#tests)
- [Project layout](#project-layout)
- [Data storage layout](#data-storage-layout)
- [Security notes](#security-notes)

---

## Purpose — why this app exists

Every student club knows this cycle: a coordinator graduates, an event lead goes on exam leave, a project owner simply disappears — and with them goes **everything they knew**. Which sponsors were contacted? Where are the design files? What was left unfinished on the venue plan? The knowledge walks out the door because it was never *handed over*, it was just… somewhere: a WhatsApp message, a personal Drive folder, a notebook.

ProjectHandoff turns "handing over" into a **first-class, structured workflow** instead of a hallway conversation:

- Work is tracked as **tasks** with owners, deadlines and states — so "what's left?" always has an answer.
- When someone can't continue, they fill a **structured handover record** (completed work, remaining work, blockers, next actions, files…) and the receiver must explicitly **accept** it. Nothing silently changes hands.
- Every action lands in a **team activity feed** — an audit trail of who did what, when.
- And the club **owns its own data**: structured rows live in the team's Supabase project, and files live in a Drive folder the club controls. Reset the database and the files are still there; lose the Drive connection and the tasks still work. No vendor lock-in, and every table exports to CSV.

It is deliberately built to be run by *one person with a Google account and one small server* (a laptop, a Raspberry Pi, a free-tier VM) — not by a DevOps team.

### The storage philosophy, in one paragraph

Most apps put your data in someone else's database and give you an export button as an afterthought. ProjectHandoff splits the two concerns deliberately: **Supabase stores the structured tables** (one row per table in `ph_files`, written on every action with an atomic revision check), while **Google Drive stores the files** in the team's own folder. CSV exports remain available for every table, and members get real Drive access to the team's `Resources/` folder. The old all-CSV-in-Drive mode is still supported with `PH_STORAGE_MODE=drive`.

---

## Features

- **Accounts & teams** — register with email **verified by a one-time code** (SMTP optional; the code is shown in development), sign in with **Google** or email/password, create a team, invite members via single-use 7-day invite links, or share a reusable team code; role management (owner / admin / coordinator / member). Google and Drive can share one OAuth client or use separate ones (`PH_GOOGLE_SIGNIN_CLIENT_ID`).
- **Join with a team code** — owners/admins generate a reusable 8-character uppercase code. Volunteers register or accept it from an existing account with no email match; the code stays valid until revoked and is stored as a keyed hash, never plain text.
- **Gig board** — a volunteer-first list of one-off work with points, deadline and estimated effort, filterable by department and sortable by points/newest. Claiming a gig **creates a linked task** in Tasks; submitting moves it to *Under Review*, approval to *Completed*. A claimed gig with no progress for **48 hours** reopens to the community while the claimant keeps their task, and the claimant is notified.
- **In-app notifications** — status-request decisions, handovers, gig submissions and expiring claims land in a per-member inbox with unread badges; a bell on the dashboard shows recent items.
- **Credits & exceptional awards** — a team ledger records every point source: finishing a task (10), accepting a handover (5), an approved gig (its configured points), and a manual **exceptional-work award**. Deterministic IDs prevent double awards, `/api/dashboard/credits` ranks the team, and `my_points` appears on the dashboard.
- **All-resources admin view** — owners, admins and teachers get `/admin`: one searchable, sortable table view of gigs, tasks, handovers, departments, members and credits, with links to each item. Volunteers never see the page or its nav entry.
- **Departments** — admins create uniquely named groups inside an event from the **Events → Departments** tab. Each one gets a human-readable folder inside the team's Drive folder, so a teacher browsing Drive sees names instead of IDs. Removing a department keeps its folder and files.
- **Department roles** — invite links carry a coordinator or volunteer role for a specific department, and admins/coordinators can change roles after someone joins. Existing signed-in accounts can accept the same invite directly from the join link.
- **Event-scoped work** — tasks and handovers belong to events and their departments. Coordinators see and manage their own department; volunteers see only their department's work.
- **Council & teachers** — `council` and `teacher` roles have full read/write access alongside owners and admins; teachers can promote others. Department coordinators can approve scoped handovers.
- **Event completion & memories** — an owner or teacher can mark a main team complete. Its logs and Drive files stay readable as memories, but the whole team becomes read-only. Members can then create a new main team.
- **Account reset** — Settings has a guarded reset that detaches an account from teams if it gets into a bad state, without deleting its history or files.
- **Optional Drive, per team** — teams work fully without Drive (data in Supabase); connecting Drive is only needed for uploads. At creation or later from the Team page, the owner pastes their *own* Google OAuth client and authorizes their account once, then links the team's folder. A **Move files into folder** action repairs uploads that landed before the folder was known. Members get writer access only to `Resources/`, never `AppData/`, `Backups/` or the CSV backups.
- **Tasks** — full lifecycle (Not Started → In Progress → Blocked → Under Review → Completed), assignees, deadlines, priorities, version-stamped updates, comments, attachments. One-tap status-change requests, a coordinator approval queue, saved filters, bulk assign/reassign, overdue/due-soon badges, and a “From gig” badge on claimed gigs.
- **Structured handovers** — the core feature. A task owner fills a structured record: *completed work, remaining work, current state, blockers, next actions, files, notes*. **Save as draft**, use starter templates, then send. The proposed owner can **accept**, **reject**, or **request clarification**; the previous owner can **respond** or **cancel**. Acceptance reassigns the task and bumps its version.
- **Events & departments** — events (fairs, competitions) split into departments (logistics, sponsors, tech…) with coordinators, members and per-department progress.
- **Attachments** — upload files to tasks, projects or events (type/size validated, stored in the team's Drive folder).
- **Activity feed** — audit-style, reverse-chronological log of everything happening in the team.
- **Dashboard** — personal-first: my open tasks, status changes awaiting approval, handovers needing a response, open gigs and my credits, with team-wide statistics moved below.
- **CSV export & live logs** — download any team table as a CSV snapshot from Settings; `PH_LOG_VIEWER=true` serves a live, secret-masked backend log at `/logs`.
- **Live-sync UX** — data refreshes right after your actions and polls the server every 10–15 s; a sync indicator shows transport health and the last successful sync. Failed syncs retry with backoff.
- **Light/dark theme**, responsive layout, accessible controls.

## Stack

| Layer | Technology |
| --- | --- |
| Frontend | React 18, TypeScript, Vite, Tailwind CSS, React Router, lucide-react |
| Backend | Python 3.14, FastAPI, Pydantic / pydantic-settings, google-api-python-client |
| Storage | **Supabase Postgres** for structured tables (`ph_files`), **each team's Google Drive** for uploads and CSV snapshots. Optional all-in-Drive mode and an explicit local-mode fallback. |
| Tests | pytest (backend), `tsc --noEmit` + production Vite build (frontend) |

---

## Quickstart (local development)

### 0. Configure everything with one command (macOS, Linux, Windows)

After installing the backend dependencies, run this from the project root (the directory containing this README) with any Python 3:

```bash
python scripts/setup_env.py
```

It creates `.env` from `.env.example`, asks only for the values that matter (Supabase URL + secret key, the Google OAuth client used for **both** sign-in and Drive, and optional SMTP), generates a strong `PH_SECRET_KEY`, and never prints secrets back. It is plain standard-library Python, so the same command works on every platform.

```bash
# Non-interactive / CI-friendly:
python scripts/setup_env.py --supabase-url https://xxxx.supabase.co \
  --supabase-service-key sb_secret_... \
  --google-client-id ....apps.googleusercontent.com \
  --google-client-secret GOCSPX-...

python scripts/setup_env.py --yes      # keep the current/default values
python scripts/setup_env.py --check    # verify the Supabase table is reachable
```

On macOS, the system Python sometimes lacks a CA bundle; if `--check` reports a TLS error, use the backend venv (`backend/.venv/bin/python scripts/setup_env.py --check`; Windows: `backend\.venv\Scripts\python.exe scripts\setup_env.py --check`).

**Google sign-in and Google Drive use the same OAuth client** — there is no second API key. Only `PH_GOOGLE_CLIENT_ID` (public, sent to the browser) and `PH_GOOGLE_CLIENT_SECRET` (server-only) are needed. Register these redirect URIs on the client:

- `http://localhost:5173/auth/google` (sign-in)
- `http://localhost:8000/api/drive/oauth/callback`
- `http://localhost:8000/api/teams/drive/oauth/callback`

Without them the Google button stays hidden and Drive is unavailable; email/password and Supabase data still work.

### 1. Backend

```bash
cd backend
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
cp ../.env.example ../.env   # or, preferred cross-platform: python ../scripts/setup_env.py
```

For **development without Google credentials** (explicit, opt-in local mode):

```bash
# in .env at the repository root
PH_STORAGE_MODE=local
PH_ALLOW_LOCAL_STORAGE=true
PH_SECRET_KEY=any-dev-secret
PH_LOCAL_DATA_DIR=            # optional; defaults to data/ at the repository root (gitignored)
```

Run it (from `backend/`):

```bash
.venv/bin/python -m uvicorn app.main:create_app --factory --port 8000
```

The backend never silently falls back between storage modes: `auto` requires Drive OAuth tokens to exist or startup fails with precise instructions; `drive` requires them outright; `local` requires the explicit `PH_ALLOW_LOCAL_STORAGE=true` opt-in and prints a prominent warning.

### 2. Frontend

```bash
cd frontend
npm install
npm run dev       # http://localhost:5173, /api proxied to http://localhost:8000
```

Other scripts: `npm run check` (typecheck), `npm run build` (typecheck + production bundle in `dist/`).

### Live backend logs in the browser

Set `PH_LOG_VIEWER=true` (on by default for local development in the generated `.env`) and open **http://localhost:8000/logs**. It shows the last 1,000 backend/uvicorn lines with filtering and pause, auto-refreshing every 1.5 s. The viewer is loopback-only and masks Supabase keys, Google secrets, and JWTs before display; disable it with `PH_LOG_VIEWER=false` on shared or public hosts.

---

## Google Drive setup — step by step

Each team connects **its own** Google account at team creation — the creator does this once; members never touch Google anything. Ten minutes, no credit card, no paid tier needed — the free Google account quotas are far beyond what a club team needs.

### Step 1 — Create a Google Cloud project

1. Go to [console.cloud.google.com](https://console.cloud.google.com) and sign in with the **team creator's Google account** (the account whose Drive will store the data).
2. In the top bar, open the project picker → **New project** → name it (e.g. `ProjectHandoff`) → **Create**.
3. Make sure that project is selected in the top bar for everything below.

### Step 2 — Enable the Google Drive API

1. Menu → **APIs & Services → Library**.
2. Search for **"Google Drive API"** → open it → **Enable**.

### Step 3 — Configure the OAuth consent screen

1. **APIs & Services → OAuth consent screen** → User type: **External** → **Create**.
2. Fill in the required fields: app name (e.g. `ProjectHandoff`), a user support email (yours), and developer contact email (yours). Branding domains are optional.
3. On the **Scopes** step: **Add or remove scopes** → search for and add `https://www.googleapis.com/auth/drive` (the full Drive scope — the backend needs it to verify the team's folder and to grant/revoke member access to it on your behalf).
4. On the **Test users** step: **+ Add users** → add the creator's Google account. While the app is in *Testing*, only these accounts can authorize it — which is exactly what you want.
5. Save.

> **Testing vs Production:** while the consent screen is in *Testing*, Google expires the connection every **7 days** — the creator just clicks **Reconnect Google** on the team page (10 seconds). If you flip the app to *In production*, the connection stops expiring, but Google shows an **"unverified app" warning** before consent (click *Advanced → Go to ProjectHandoff*). Google's verification process is only required once you have 100+ users — a club can happily ignore it and click through the warning, or stay in Testing and re-authorize weekly.

### Step 4 — Create the OAuth client

1. **APIs & Services → Credentials → Create credentials → OAuth client ID**.
2. Application type: **Web application**.
3. **Authorized redirect URIs** — add *exactly* the team OAuth callback (the create-team form shows this URI; it must match character-for-character):
   - local development: `http://localhost:8000/api/teams/drive/oauth/callback`
   - production: `https://<your-backend-host>/api/teams/drive/oauth/callback`
4. **Create**, then copy the **Client ID** and **Client secret**.

### Step 5 — Create the team in the app

1. Register in the app and open the **Team** page.
2. Fill the team name/description and paste the **client ID + secret** from Step 4. The form shows you the exact redirect URI to register in Google's console (Step 4.3).
3. **Create team & connect Drive** → you're redirected to Google → sign in with the creator's account and approve (click through the *unverified app* warning if shown).
4. Back on the team page, **Link folder**: paste the link of a Drive folder in the creator's Drive (in Drive: select the folder → *Share → Copy link*, or copy from the browser address bar). The app verifies access through the team's own connection, migrates any staged data into it, and grants every member **writer access** — removing a member revokes it automatically.

That's it. The connection is remembered server-side (gitignored `.tokens/teams/{team_id}/`) — the creator is never asked to authorize again (unless they disconnect or Google expires a Testing-mode token). Everything the team does — tasks, uploads, handovers — flows into that folder, and members just log in and work.

### Legacy single-organizer mode (optional)

One club self-hosting its own copy can skip per-team setup entirely: fill `PH_GOOGLE_CLIENT_ID`/`PH_GOOGLE_CLIENT_SECRET` (or use the `/setup` wizard once), authorize the **organizer's** account on **Settings → Storage & synchronization**, and create the team without Google fields — data then flows through that single organizer account at `http://localhost:8000/api/drive/oauth/callback`. This "host" layout is preserved byte-for-byte for existing deployments.

### Troubleshooting Google setup

| Symptom | Cause & fix |
| --- | --- |
| `redirect_uri_mismatch` at Google login | The redirect URI in Step 4 doesn't exactly match the one shown in the create-team form (scheme, host, port, path). Copy-paste it. |
| **"Google hasn't verified this app"** screen | Normal for an unverified app. Click **Advanced → Go to ProjectHandoff (unsafe)** — it's the team's own app. To avoid the screen, keep the app in Testing and be listed as a test user. |
| **"Access blocked: app tried to access sensitive info"** | Your account isn't a **test user** (Step 3.4), or the app was published without you having authorized it before. Add yourself as a test user. |
| Connection stops working after ~a week | The consent screen is in **Testing** — Google expires refresh tokens after 7 days. Click **Reconnect Google** on the team page, or publish the app (see the note in Step 3). |
| "That Drive folder was not found" when linking | The link is wrong, or the team's connected account can't see the folder. Make sure the folder lives in (or is shared with) the connected account, and paste the full `https://drive.google.com/drive/folders/…` link. |
| Team page says "not connected" suddenly | Google revoked/expired the token (Testing-mode expiry, password change, or manual revoke at myaccount.google.com/permissions). Click **Reconnect Google**. |

---

## Using the app — the guided tour

### Accounts: register, log in, join a team

- **Register** with your name, email and a password (hashed with PBKDF2, 200k iterations — never stored in plain text).
- The **first user** on a fresh deployment creates the team. Everyone else gets in via an **invite link**.
- Invites are generated on the **Team page** by an owner/admin: pick a role and an email, and you get a link valid for **7 days, single-use**. The invitee must register with *that same email address* — this stops link forwarding from sneaking strangers in.
- Have a link? Open it, and the **Join** page walks you through registering (or logging in if the email already has an account).

#### Join with a team code

For clubs bringing in lots of volunteers, an owner/admin can generate an **8-character uppercase team code** on the Team page instead of issuing one email-bound link per person. Enter the code on the Join page while registering, or use **Accept invite** if you already have an account. Codes are case/separator insensitive, have **no email match requirement**, and can be used by many people: they stay valid until the owner/admin revokes them. The raw code is never written to CSV — only a keyed hash with `code_kind=team_code` — so a leaked CSV cannot be replayed as a join link. Legacy invite links keep their original one-use, email-bound behaviour.

### Roles — who can do what

| Role | Can do |
| --- | --- |
| **Owner** | Everything admins can, and is the team's anchor account. One per team (the creator). |
| **Admin** | Team settings (name, description, **Drive folder link**), invite/revoke invites, change member roles, remove members, (re)share the Drive folder, connect/disconnect Drive. |
| **Coordinator** | Everything members can, plus **archive projects** and **delete tasks**. |
| **Member** | Create and edit projects, create/claim tasks, work the handover flow, comment, upload attachments, create events — the daily-work roles. |

Admins can adjust any member's role (except nobody can create a second owner), and removed members lose Drive folder access automatically. A team code always joins someone as a **member** — it cannot grant owner or admin.

**Volunteer-friendly UI.** The interface is gated by role: members and volunteers see only the work they can do (their tasks, handovers, comments and uploads), while admin-only actions such as inviting people, changing roles and managing the Drive folder are hidden from them. The server remains authoritative — calling those endpoints directly still returns `403`, so hiding a button is never the only permission check.

### Projects

- **Projects page → New project**: name, description, owner, priority, dates.
- Each project shows **progress** (derived from its tasks), its owner and status.
- Archiving (coordinators and up) tucks a finished project away without deleting its history.

### Tasks

- Open a project → **New task**: title, description, **assignee**, deadline, priority.
- Tasks move through **Not Started → In Progress → Blocked → Under Review → Completed**; the status pill is one click away on the task page.
- Task updates are **version-stamped**: if someone edited the task while you were editing it, you get a clear conflict message instead of silently overwriting their change.
- **Comments** give the task a discussion thread; **attachments** let you pin files (PDFs, images, docs, zips…) straight onto the task.

### Gigs — pick up work without waiting for an assignment

The **Gig board** is for one-off jobs that do not belong to a project task — staffing a signup desk, painting a banner, chasing a supplier.

- **Post a gig** — full-access roles (owner/admin/council/teacher) or a department coordinator can create one with a title, description, optional department, **points**, an optional **deadline** and **estimated effort**.
- **Claim** — any active team member can claim an **open** gig. The claim creates a linked task assigned to the claimant (`gig_id` on the task), so it shows up in Tasks as real work. A second claim is rejected.
- **Submit** — only the claimant can mark claimed work as submitted; the linked task moves to **Under Review** and reviewers are notified.
- **Approve** — a reviewer checks the work. Approval pays the gig's configured points to the claimant exactly once and completes the linked task.
- **Reopen** — clears the claim, returns the gig to **open**, and never creates a credit entry by itself. Approved work keeps the award it already earned.
- **48-hour inactivity** — a claimed gig with no task progress for 48 hours returns to **reopened** (open to everyone) while the claimant keeps their task; the claimant gets an in-app notification. The sweep runs lazily on gig and dashboard reads, so no background worker is required.

Lifecycle: `open → claimed → submitted → approved`; reopening returns to `open`.

### Exceptional-work awards

Not every contribution fits a task or gig. Full-access roles can award points to any active member through `POST /api/credits/exceptional`, with a short reason. Department coordinators can use the same endpoint only for members of a department they coordinate; a coordinator cannot award across departments, and regular members receive `403`. The award lands in the same `credits.csv` ledger and immediately updates `my_points` and the team leaderboard.

### Handovers — the whole point

When you can't carry a task anymore (graduating, exams, switching teams):

1. Open the task → **Create handover**.
2. Fill the structured record — this is the knowledge that usually gets lost:
   - **Completed work** — what's done, with context.
   - **Remaining work** — exactly what's left.
   - **Current state** — where things stand right now.
   - **Blockers** — what's stuck and why.
   - **Next actions** — the first moves for the new owner.
   - **Relevant files** — links/pointers to the material that matters.
   - **Notes** — anything else worth knowing.
3. Choose the **proposed owner** — they see it instantly in their **Handovers inbox** (and the dashboard).
4. They decide:
   - **Accept** → the task is reassigned to them (version bumped, so everyone's view stays consistent), and the transfer is auto-commented on the task and logged in the activity feed.
   - **Reject** with a reason → you know it bounced and why.
   - **Request clarification** → you **respond** (updating the record), and they decide again. You can also **cancel** the handover entirely before it's accepted.
5. The **Handovers page** is your inbox/outbox for all of this — nothing gets lost in a DM.

### Events & departments

- Create an **event** (a fair, a competition, an outing) with dates and description.
- Split it into **departments** (logistics, sponsors, tech, publicity…) — each with its own **coordinator**, its own member list, and its own progress.
- The event page rolls up department progress so the lead sees the whole picture at a glance.

### Attachments

- Upload from any task, project or event page. Default limits: **10 MB** per file, extension allow-list (`pdf,doc,docx,xls,xlsx,ppt,pptx,csv,txt,md,png,jpg,jpeg,gif,webp,zip` — configurable).
- Files are stored in the **team's own Drive folder** (under `Files/`, `Projects/{id}/files/`, `Events/{id}/files/`) — so they're right there in Drive, organized, even if you never open this app again.

### Dashboard & activity

- **Dashboard**: personal-first — your open tasks, status changes waiting for approval, handovers needing your response, open gigs, your credits and a notification inbox. Team-wide stats sit below.
- **Credits**: `my_points` shows your total on the dashboard, and `GET /api/dashboard/credits` returns the ranked team leaderboard. Points come from four sources: completing a task (**10**), accepting a handover (**5**), an approved gig (**the gig's configured points**), and an **exceptional-work award** (manual points chosen by a reviewer). Re-approving, re-patching or reopening work never adds a duplicate entry.
- **Activity**: a complete, reverse-chronological audit trail of the team — every task change, handover step, member join/leave, Drive folder share. Who did what, when. No "wait, who changed this?".

### Settings

- **Profile** — update your display name.
- **Password** — change it (old password required).
- **Appearance** — light/dark theme.
- **Storage & synchronization** — shows the real mode (`Supabase + Drive files`, `Google Drive`, or local), Drive connection state, and the last sync time. Owners/admins can authorize or disconnect Drive, link the team folder, and move existing files into it. CSV export for every team table is here too.
- **Session** — log out.

### How syncing works (and why it feels fast)

- Your own actions (create, upload, hand over…) **refresh the screen immediately** from the server response.
- A quiet **background poll every 10–15 s** keeps lists fresh while the tab is open (and pauses when the tab is hidden).
- Requests for the screen you're currently on **take priority** over background syncing — page loads and your actions never wait behind a poll.
- Failed syncs **retry themselves** with growing pauses (up to 30 s), so a Wi-Fi blip self-heals without you doing anything.
- The sync indicator (bottom corner) is deliberately quiet: quick traffic shows nothing, a lingering sync shows *Syncing…*, a dragging one warns *Slow connection*, and real failures show the error. Backend reads are cached (per table, short TTL, refreshed instantly by writes), and after a restart the server warms the whole cache in the background — including refreshing its Google credentials — so the first person to open the app never waits for a cold Drive round-trip.

---

## Configuration (`PH_`-prefixed, see `.env.example`)

| Variable | Purpose |
| --- | --- |
| `PH_SECRET_KEY` | HMAC key for auth tokens, invite tokens, OAuth state (required in production) |
| `PH_STORAGE_MODE` | `auto` / `supabase` / `drive` / `local` |
| `PH_SUPABASE_URL`, `PH_SUPABASE_SERVICE_KEY` | Supabase project URL and service-role key (structured tables) |
| `PH_SUPABASE_FILES_TABLE` | Postgres table holding the CSV tables (default `ph_files`) |
| `PH_ALLOW_LOCAL_STORAGE` | explicit opt-in for local mode |
| `PH_LOCAL_DATA_DIR` | local-mode data directory (default `<repository root>/data`) |
| `PH_GOOGLE_CLIENT_ID/SECRET` | Google OAuth client credentials (or enter once in the `/setup` wizard) |
| `PH_GOOGLE_OAUTH_REDIRECT_URI` | must match the Google Cloud console exactly |
| `PH_GOOGLE_TOKEN_FILE` | where the optional host OAuth token is stored (gitignored); team tokens live next to it under `teams/{team_id}/` |
| `PH_DRIVE_ROOT_FOLDER_ID/NAME` | pin an existing Drive folder or auto-create one |
| `PH_MAX_UPLOAD_MB`, `PH_ALLOWED_EXTENSIONS` | upload validation |
| `PH_CORS_ORIGINS`, `PH_FRONTEND_URL` | CORS + OAuth post-callback redirect |
| `PH_BACKUP_RETENTION` | CSV backup files kept per table |
| `PH_TOKEN_TTL_HOURS` | auth token lifetime |

### Storage modes

`PH_STORAGE_MODE` picks where the structured CSV tables live:

- **`supabase`** (recommended for production) — each table is one row in the `ph_files` table of a Supabase Postgres project; uploads and CSV snapshots still live in the team's Google Drive (or local disk in development). Data is fast, backed up by Postgres, and independent of the Google OAuth grant. Run `backend/supabase/migrations/0001_ph_files.sql` once in the Supabase SQL editor, then set `PH_SUPABASE_URL` and `PH_SUPABASE_SERVICE_KEY`.
- **`drive`** — tables are CSV files in the team's Google Drive folder; the original Drive-owned layout.
- **`local`** — CSV files on this machine, requiring the explicit `PH_ALLOW_LOCAL_STORAGE=true` opt-in; development only.
- **`auto`** — prefer Supabase when configured, then a host Drive token, then local when explicitly allowed.

In `supabase` mode, Google Drive is **optional**: teams and their data work without it, and each team can connect a Drive folder at creation or later from its Team page for uploaded files.

### Security defaults

- **Email verification is required** before a session can call the API. Registration never issues a token; `/api/auth/verify-email` does.
- **Rate limits**: login 5 failed attempts / 60 s per email+IP, verification codes 5 attempts / 10 min, resend 3 / 10 min — all return `429` with `Retry-After`.
- **No account enumeration**: duplicate registration and unknown resend addresses return the same response as the normal path.
- **API docs are off** unless `PH_EXPOSE_API_DOCS=true` (`/docs`, `/redoc`, `/openapi.json`).
- **Security headers** are set by the backend (CSP, nosniff, frame-deny, referrer policy, Permissions-Policy); enable HSTS at your TLS proxy for the frontend host too.
- `/api/health` is a minimal liveness probe; storage/Drive state endpoints require a signed-in user.

Moving an existing dataset to Supabase is a one-time copy:

```bash
backend/.venv/bin/python scripts/migrate_to_supabase.py --from drive
# preview first with --dry-run; use --from local for a local-mode dataset
```

### Deploying for real

Any small server works (the app is one process + Drive doing the heavy lifting): run the backend with uvicorn behind a reverse proxy (nginx/Caddy) on HTTPS, serve the frontend either from `npm run build` output with any static file server, or keep `npm run dev`/`preview` on a private host. Set `PH_FRONTEND_URL` and `PH_CORS_ORIGINS` to the frontend's real URL, and register the backend's `/api/drive/oauth/callback` as the OAuth redirect URI (Step 4 above).

## Tests

```bash
backend/.venv/bin/python -m pytest tests -q     # full backend suite
cd frontend && npm run check && npm run build   # typecheck + build
```

The suite covers CSV serialization round-trips (including legacy invitation headers and `code_kind`), the storage engine (concurrency, backups, corruption recovery, read cache), the Supabase backend (mocked PostgREST reads, atomic revision writes, stale detection, file delegation), storage-mode selection, Google sign-in token verification, email verification codes, auth, team codes, credits/handover awards, the gig lifecycle (claim→task, 48-hour expiry, notifications), teams/invitations, projects, tasks/comments, the status-approval queue, handover drafts, the full handover state machine, events/departments, attachments, dashboard/activity, the live log viewer, Google Drive client behaviour (via a fake Drive service), team-owned Drive folders, the setup wizard and the OAuth endpoints.

## Project layout

```
projecthandoff/                    # repository root
├── backend/
│   ├── app/
│   │   ├── main.py            # create_app factory, lifespan, exception mapping
│   │   ├── config.py          # PH_-prefixed settings
│   │   ├── security.py        # PBKDF2 hashing, HMAC tokens, invite hashing
│   │   ├── deps.py            # auth dependencies, user cache, role guards
│   │   ├── schemas/           # Pydantic API models
│   │   ├── services/
│   │   │   ├── csvstore.py    # the CSV storage engine (the heart of the app)
│   │   │   ├── activity.py, uploads.py, drive_link.py
│   │   │   ├── invite_codes.py  # reusable team codes (hashed at rest)
│   │   │   └── credits.py       # deterministic points ledger + leaderboard
│   │   │   └── drive/         # base/local/google_drive backends + factory
│   │   └── routers/           # auth, setup, teams, projects, tasks, handovers,
│   │                          # events, gigs, credits, attachments, activity,
│   │                          # dashboard, sync
│   ├── tests/                 # pytest tests (fake Drive, no network)
│   └── requirements.txt
├── frontend/
│   └── src/
│       ├── api/               # typed client, sync bus, request priority, TS models
│       ├── components/        # UI kit, layout shell, sync indicator
│       ├── hooks/, lib/, state/
│       └── pages/             # screens incl. setup wizard and handover inbox/outbox
├── docs/architecture.md       # how the system fits together
└── scripts/push.sh            # stage/commit/push only the app paths
```

## Data storage layout

All persistent data is CSV text (RFC-4180, UTF-8, header row, ISO-8601 timestamps).

**Global tables** live in the backend root folder (organizer's Drive, or the local data dir in development):

```
<root>/TeamData/
│   users.csv  teams.csv  credentials.csv  invitations.csv  activity.csv
│   team_memberships.csv                      # per-team roles/state, one account can have many
<root>/Backups/global/{table}/…          # rotating backups after every write
```

**Each team that linked a Drive folder at setup owns everything else inside that folder**. Only the `Resources/` folder is shared with members:

```
<team folder>/AppData/                   # private app CSV tables (the app's data)
│   projects.csv  events.csv  departments.csv  department_members.csv
│   department_activity.csv  activity_log.csv  tasks.csv  handovers.csv
│   comments.csv  attachments.csv  task_status_requests.csv  credits.csv
│   gigs.csv
<team folder>/Resources/…                # the only folder members can open in Drive
<team folder>/Files/…                    # team-level uploads (backend-managed)
<team folder>/Projects/{project_id}/files/…
<team folder>/Events/{event_id}/files/…
<team folder>/Departments/{name}/…        # human-readable department folders
<team folder>/Backups/{table}/…          # rotating per-table backups
<team folder>/Index/                     # friendly shortcuts to project folders
```

Teams without a linked folder keep their data under `<root>/TeamData/{team_id}/…` (legacy layout). Writes are serialized per (team, table) with per-scope asyncio locks plus optimistic concurrency (read-revise-write with revision checks, bounded retry) — safe under FastAPI's concurrent request handling. Successful reads are cached briefly; the team's CSVs are backed up (rotating, capped by `PH_BACKUP_RETENTION`) on every write, and a corrupted table is auto-recovered from its newest backup.

`activity_log.csv` is a durable mirror of both the main and department activity feeds; it is never trimmed by the global 5,000-row cap. Tasks carry `department_id`; volunteers may only see and be assigned work in their own departments. When a main team is marked complete, `teams.status` becomes `archived`: all writes are rejected at the storage layer, Drive folder grants become reader-only, and the activity mirror keeps the logs readable as memories. `team_memberships.csv` records each person's per-team role and `active`/`observer`/`removed` state, so one account can create a new main team while still viewing old ones as memories.

## Security notes

- Passwords: PBKDF2-HMAC-SHA256, 200 000 iterations, per-password salt, constant-time comparison.
- Tokens: stateless HMAC-signed claims (user, team, role, exp); 401 responses clear the client token and redirect to login.
- Invitations: stored as SHA-256 hashes; single-use; expire after 7 days; the invitee's email must match the invited address.
- Team codes: 8-character codes are normalized (uppercase, spaces/hyphens ignored) and stored as HMAC-SHA256 keyed hashes with `code_kind=team_code` and a wildcard email. They are reusable until revoked, grant only the member role, and are accepted through the same validate/register/accept endpoints as invite links.
- Credits: a team-scoped `credits.csv` ledger uses deterministic per-action IDs, so replayed task/handover approvals, repeated gig approvals and manual award retries cannot duplicate awards. Gig creation is limited to full access or the department's coordinator; exceptional awards are limited to full access or a coordinator's own department members.
- Drive scope: each team authorizes with full `https://www.googleapis.com/auth/drive` scope from its own Google account — required so the backend can read/verify the team's folder (which the creator made manually) and manage sharing permissions on the team's behalf. Only each team's `Resources/` folder is shared per-member (writer) when they join and unshared when they're removed. The team root, `AppData/`, `Backups/`, and all CSV tables remain accessible only to the backend/team owner. Team tokens and OAuth clients are stored server-side under `.tokens/teams/{team_id}/` (gitignored) and never logged or exported.
- OAuth state: signed and verified on the callback; the post-login redirect path is validated to be a local path only.
- Uploads: extension allow-list, size cap, filename sanitization, non-guessable storage keys.
- Secrets (`.env`, OAuth tokens, client secrets) are gitignored and never logged.

License

ProjectHandoff is open-source software licensed under the MIT License. Student clubs, event organizers, and developers are free to use, modify, self-host, and distribute this project—just keep the original copyright and license notice intact.
