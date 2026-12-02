from __future__ import annotations

from fastapi import APIRouter, HTTPException

from app.deps import CurrentUser, DbDep, require_team
from app.schemas.api import GigCreateIn
from app.services.activity import log_activity
from app.services.credits import award_once
from app.services.csvstore import now_iso
from app.services.departments import coordinator_of, get_department, has_full_access
from app.services.gigs import assign_task, expire_stale_claims, set_linked_task_status
from app.services.notifications import notify_many, reviewer_ids

router = APIRouter(prefix="/api/gigs", tags=["gigs"])

GIG_STATUSES = frozenset({"open", "claimed", "submitted", "approved", "reopened"})
CLAIMABLE_STATUSES = frozenset({"open", "reopened"})
REOPENABLE_STATUSES = frozenset({"claimed", "submitted", "approved"})


async def _coordinated_department_ids(db: DbDep, team_id: str, user_id: str) -> set[str]:
    """Departments the user coordinates (either role or legacy coordinator_id)."""
    ids = set(await coordinator_of(db, team_id, user_id))
    ids |= {
        row.get("department_id", "")
        for row in await db.query("departments", team_id)
        if row.get("coordinator_id") == user_id and row.get("department_id")
    }
    return ids


async def _get_gig(db: DbDep, team_id: str, gig_id: str) -> dict:
    for row in await db.query("gigs", team_id):
        if row.get("gig_id") == gig_id:
            return row
    raise HTTPException(status_code=404, detail="Gig not found")


async def _require_manage_gig(db: DbDep, user: dict, team_id: str, gig: dict) -> None:
    if has_full_access(user):
        return
    department_id = gig.get("department_id", "")
    if department_id and department_id in await _coordinated_department_ids(db, team_id, user["user_id"]):
        return
    raise HTTPException(
        status_code=403,
        detail="Only a full-access member or this gig's department coordinator can review it",
    )


@router.get("")
async def list_gigs(user: CurrentUser, db: DbDep, status: str = "", department_id: str = "") -> list[dict]:
    team_id = require_team(user)
    await expire_stale_claims(db, team_id)
    wanted = status.strip().lower()
    if wanted and wanted not in GIG_STATUSES:
        raise HTTPException(status_code=400, detail=f"Unknown gig status: {status}")
    rows = await db.query("gigs", team_id)
    result = [
        row for row in rows
        if (not wanted or row.get("status") == wanted)
        and (not department_id or row.get("department_id") == department_id)
    ]
    result.sort(key=lambda row: row.get("created_at", ""), reverse=True)
    return result


@router.post("", status_code=201)
async def create_gig(payload: GigCreateIn, user: CurrentUser, db: DbDep) -> dict:
    team_id = require_team(user)
    department_id = payload.department_id
    if department_id:
        if await get_department(db, team_id, department_id) is None:
            raise HTTPException(status_code=400, detail="That department does not belong to your team")
        if not has_full_access(user) and department_id not in await _coordinated_department_ids(
            db, team_id, user["user_id"]
        ):
            raise HTTPException(
                status_code=403,
                detail="Only a full-access member or that department's coordinator can post gigs",
            )
    elif not has_full_access(user):
        raise HTTPException(
            status_code=403,
            detail="Choose a department you coordinate, or ask an organizer to post a team-wide gig",
        )

    gig = await db.insert(
        "gigs",
        {
            "team_id": team_id,
            "department_id": department_id,
            "title": payload.title,
            "description": payload.description,
            "requirements": payload.requirements,
            "points": str(payload.points),
            "deadline": payload.deadline,
            "effort": payload.effort,
            "status": "open",
            "created_by": user["user_id"],
            "claimed_by": "",
            "claimed_at": "",
            "submitted_at": "",
            "approved_by": "",
            "approved_at": "",
            "created_at": now_iso(),
            "task_id": "",
        },
        team_id,
    )
    await log_activity(
        db, team_id=team_id, action="gig.created",
        description=f"{user['name']} posted the gig “{gig['title']}” ({gig['points']} pts)",
        user_id=user["user_id"],
    )
    return gig


@router.post("/{gig_id}/claim")
async def claim_gig(gig_id: str, user: CurrentUser, db: DbDep) -> dict:
    team_id = require_team(user)
    await _get_gig(db, team_id, gig_id)  # 404 before any write
    stamp = now_iso()

    def claim(rows: list[dict]) -> list[dict]:
        for row in rows:
            if row.get("gig_id") == gig_id:
                if row.get("status") not in CLAIMABLE_STATUSES:
                    raise HTTPException(status_code=409, detail="This gig is not open for claiming")
                row["status"] = "claimed"
                row["claimed_by"] = user["user_id"]
                row["claimed_at"] = stamp
                row["submitted_at"] = ""
                return rows
        raise HTTPException(status_code=404, detail="Gig not found")

    await db.mutate("gigs", claim, team_id)
    gig = await _get_gig(db, team_id, gig_id)
    await assign_task(db, team_id, gig, user["user_id"])
    gig = await _get_gig(db, team_id, gig_id)
    await log_activity(
        db, team_id=team_id, action="gig.claimed",
        description=f"{user['name']} claimed the gig “{gig.get('title', '')}”",
        user_id=user["user_id"],
    )
    return gig


@router.post("/{gig_id}/submit")
async def submit_gig(gig_id: str, user: CurrentUser, db: DbDep) -> dict:
    team_id = require_team(user)
    await _get_gig(db, team_id, gig_id)
    stamp = now_iso()

    def submit(rows: list[dict]) -> list[dict]:
        for row in rows:
            if row.get("gig_id") == gig_id:
                if row.get("status") != "claimed":
                    raise HTTPException(status_code=409, detail="Only a claimed gig can be submitted")
                if row.get("claimed_by") != user["user_id"]:
                    raise HTTPException(status_code=403, detail="Only the member who claimed this gig can submit it")
                row["status"] = "submitted"
                row["submitted_at"] = stamp
                return rows
        raise HTTPException(status_code=404, detail="Gig not found")

    await db.mutate("gigs", submit, team_id)
    gig = await _get_gig(db, team_id, gig_id)
    await set_linked_task_status(db, team_id, gig, "Under Review")
    audience = await reviewer_ids(db, team_id, gig.get("department_id", ""))
    await notify_many(
        db,
        team_id,
        audience,
        "gig_submitted",
        f"Gig ready for review: “{gig.get('title', '')}”",
        f"{user['name']} submitted this gig for approval.",
        "/gigs",
        exclude_user_id=user["user_id"],
    )
    await log_activity(
        db, team_id=team_id, action="gig.submitted",
        description=f"{user['name']} submitted the gig “{gig.get('title', '')}” for review",
        user_id=user["user_id"],
    )
    return gig


@router.post("/{gig_id}/approve")
async def approve_gig(gig_id: str, user: CurrentUser, db: DbDep) -> dict:
    team_id = require_team(user)
    gig = await _get_gig(db, team_id, gig_id)
    await _require_manage_gig(db, user, team_id, gig)
    if gig.get("claimed_by") and gig.get("claimed_by") == user["user_id"]:
        raise HTTPException(
            status_code=403,
            detail="You cannot approve your own work — another reviewer must approve it",
        )
    try:
        points = int(str(gig.get("points", "")).strip())
    except ValueError:
        raise HTTPException(status_code=400, detail="This gig's points value is invalid") from None
    stamp = now_iso()

    def approve(rows: list[dict]) -> list[dict]:
        for row in rows:
            if row.get("gig_id") == gig_id:
                if row.get("status") != "submitted":
                    raise HTTPException(status_code=409, detail="Only a submitted gig can be approved")
                if not row.get("claimed_by"):
                    raise HTTPException(status_code=409, detail="This gig has no claimant to credit")
                row["status"] = "approved"
                row["approved_by"] = user["user_id"]
                row["approved_at"] = stamp
                return rows
        raise HTTPException(status_code=404, detail="Gig not found")

    await db.mutate("gigs", approve, team_id)
    updated = await _get_gig(db, team_id, gig_id)
    await set_linked_task_status(db, team_id, updated, "Completed")
    await award_once(
        db,
        team_id=team_id,
        credit_id=f"gig-complete:{gig_id}",
        user_id=updated.get("claimed_by", ""),
        action="gig_approved",
        points=points,
        department_id=updated.get("department_id", ""),
    )
    await log_activity(
        db, team_id=team_id, action="gig.approved",
        description=f"{user['name']} approved the gig “{updated.get('title', '')}” ({points} pts)",
        user_id=user["user_id"],
    )
    return updated


@router.post("/{gig_id}/reopen")
async def reopen_gig(gig_id: str, user: CurrentUser, db: DbDep) -> dict:
    team_id = require_team(user)
    gig = await _get_gig(db, team_id, gig_id)
    await _require_manage_gig(db, user, team_id, gig)

    def reopen(rows: list[dict]) -> list[dict]:
        for row in rows:
            if row.get("gig_id") == gig_id:
                if row.get("status") not in REOPENABLE_STATUSES:
                    raise HTTPException(
                        status_code=409,
                        detail="Only a claimed, submitted or approved gig can be reopened",
                    )
                row["status"] = "open"
                row["claimed_by"] = ""
                row["claimed_at"] = ""
                row["submitted_at"] = ""
                row["approved_by"] = ""
                row["approved_at"] = ""
                return rows
        raise HTTPException(status_code=404, detail="Gig not found")

    await db.mutate("gigs", reopen, team_id)
    updated = await _get_gig(db, team_id, gig_id)
    # The task stays with the original claimant; reopening only resets its status.
    await set_linked_task_status(db, team_id, updated, "In Progress")
    await log_activity(
        db, team_id=team_id, action="gig.reopened",
        description=f"{user['name']} reopened the gig “{updated.get('title', '')}”",
        user_id=user["user_id"],
    )
    return updated
