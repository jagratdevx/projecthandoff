from __future__ import annotations

import logging
from datetime import datetime, timedelta, timezone

from app.services.activity import log_activity
from app.services.csvstore import CsvStore, new_id, now_iso
from app.services.notifications import notify

logger = logging.getLogger("projecthandoff")

CLAIM_WINDOW = timedelta(hours=48)


# ---------------------------------------------------------------------------
# Datetime helpers
# ---------------------------------------------------------------------------

def _parse_dt(value: str | None) -> datetime | None:
    if not value:
        return None
    try:
        parsed = datetime.fromisoformat(value)
    except (TypeError, ValueError):
        return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed


def _linked_task(gig: dict, tasks: list[dict]) -> dict | None:
    task_id = gig.get("task_id", "")
    if task_id:
        for task in tasks:
            if task.get("task_id") == task_id:
                return task
    gig_id = gig.get("gig_id", "")
    if gig_id:
        for task in tasks:
            if task.get("gig_id") == gig_id:
                return task
    return None


def _has_progress(gig: dict, task: dict | None) -> bool:
    """Progress means the linked task was touched after the claim was made."""
    claimed = _parse_dt(gig.get("claimed_at"))
    if claimed is None:
        return True  # cannot judge the age; treat the claim as still alive
    updated = _parse_dt(task.get("updated_at")) if task else None
    return updated is not None and updated > claimed


def stale_claim(gig: dict, task: dict | None) -> bool:
    """A claim is stale after 48 hours with no progress on the linked task."""
    if gig.get("status") != "claimed":
        return False
    claimed = _parse_dt(gig.get("claimed_at"))
    if claimed is None:
        return False
    if datetime.now(timezone.utc) - claimed < CLAIM_WINDOW:
        return False
    return not _has_progress(gig, task)


# ---------------------------------------------------------------------------
# Gig <-> task linking
# ---------------------------------------------------------------------------

async def assign_task(db: CsvStore, team_id: str, gig: dict, user_id: str) -> str:
    """Create (or reuse) the claimant's task for a gig and link it back."""
    tasks = await db.query("tasks", team_id)
    task = _linked_task(gig, tasks)
    stamp = gig.get("claimed_at") or now_iso()
    if task is None:
        task_id = new_id()
        await db.insert(
            "tasks",
            {
                "task_id": task_id,
                "project_id": "",
                "event_id": "",
                "department_id": gig.get("department_id", ""),
                "title": gig.get("title", ""),
                "description": gig.get("description", ""),
                "assigned_to": user_id,
                "created_by": gig.get("created_by", ""),
                "priority": "Medium",
                "status": "In Progress",
                "deadline": "",
                "version": "0",
                "created_at": now_iso(),
                # The claim itself is not progress; this lets the sweep tell
                # an untouched task apart from one the claimant has worked on.
                "updated_at": stamp,
                "gig_id": gig.get("gig_id", ""),
            },
            team_id,
        )
    else:
        task_id = task["task_id"]

        def update(rows: list[dict]) -> list[dict]:
            for row in rows:
                if row.get("task_id") == task_id:
                    row["assigned_to"] = user_id
                    row["status"] = "In Progress"
                    row["title"] = gig.get("title", "") or row.get("title", "")
                    row["description"] = gig.get("description", "") or row.get("description", "")
                    row["department_id"] = gig.get("department_id", "") or row.get("department_id", "")
                    row["gig_id"] = gig.get("gig_id", "") or row.get("gig_id", "")
                    row["version"] = str(int(row.get("version", "0") or "0") + 1)
                    row["updated_at"] = now_iso()
            return rows

        await db.mutate("tasks", update, team_id)

    def link(rows: list[dict]) -> list[dict]:
        for row in rows:
            if row.get("gig_id") == gig.get("gig_id"):
                row["task_id"] = task_id
        return rows

    await db.mutate("gigs", link, team_id)
    return task_id


async def set_linked_task_status(db: CsvStore, team_id: str, gig: dict, status: str) -> None:
    """Move the task created for a gig to a new status (keeps its assignee)."""
    task_id = gig.get("task_id", "")
    gig_id = gig.get("gig_id", "")
    if not task_id and not gig_id:
        return

    def update(rows: list[dict]) -> list[dict]:
        for row in rows:
            matches = (
                (task_id and row.get("task_id") == task_id)
                or (gig_id and row.get("gig_id") == gig_id)
            )
            if matches:
                row["status"] = status
                row["version"] = str(int(row.get("version", "0") or "0") + 1)
                row["updated_at"] = now_iso()
        return rows

    await db.mutate("tasks", update, team_id)


# ---------------------------------------------------------------------------
# 48-hour stale claim sweep
# ---------------------------------------------------------------------------

async def expire_stale_claims(db: CsvStore, team_id: str) -> None:
    """Reopen gigs whose claim has gone untouched for 48 hours.

    Runs lazily on gig listing and dashboard reads, so no background worker is
    needed. The claimant keeps the linked task (it stays assigned to them) and
    is told the gig is back on the board.
    """
    if not team_id or await db.is_archived(team_id):
        return
    gigs = await db.query("gigs", team_id)
    claimed = [gig for gig in gigs if gig.get("status") == "claimed"]
    if not claimed:
        return
    tasks = await db.query("tasks", team_id)
    expiring = {
        gig.get("gig_id", ""): gig
        for gig in claimed
        if stale_claim(gig, _linked_task(gig, tasks))
    }
    if not expiring:
        return

    reopened: list[dict] = []

    def reopen(rows: list[dict]) -> list[dict]:
        for row in rows:
            gig_id = row.get("gig_id", "")
            if gig_id in expiring and row.get("status") == "claimed":
                row["status"] = "reopened"
                row["submitted_at"] = ""
                # Keep claimed_by/claimed_at so the UI can show who had it.
                reopened.append(dict(row))
        return rows

    await db.mutate("gigs", reopen, team_id)

    for gig in reopened:
        gig_id = gig.get("gig_id", "")
        title = gig.get("title", "")
        claimant = gig.get("claimed_by", "")
        task_id = gig.get("task_id", "")
        if claimant:
            await notify(
                db,
                team_id,
                claimant,
                "gig_expired",
                f"Your claim on “{title}” expired",
                "The gig is back on the board. The task is still yours to finish.",
                f"/tasks/{task_id}" if task_id else "/gigs",
            )
        await log_activity(
            db, team_id=team_id, action="gig.expired",
            description=f"The claim on the gig “{title}” expired after 48 hours",
            user_id=claimant,
        )


# Backwards-compatible aliases for the helper names from the router.
_assign_task = assign_task
_set_linked_task_status = set_linked_task_status
