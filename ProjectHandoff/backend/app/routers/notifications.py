from __future__ import annotations

from fastapi import APIRouter, HTTPException

from app.deps import CurrentUser, DbDep, require_team

router = APIRouter(prefix="/api/notifications", tags=["notifications"])

NOTIFICATION_LIMIT = 50


def _mine(row: dict, user_id: str) -> bool:
    return row.get("user_id") == user_id


@router.get("")
async def list_notifications(user: CurrentUser, db: DbDep) -> list[dict]:
    """The signed-in member's notifications, newest first (capped)."""
    team_id = require_team(user)
    rows = [row for row in await db.query("notifications", team_id) if _mine(row, user["user_id"])]
    rows.sort(key=lambda row: row.get("created_at", ""), reverse=True)
    return rows[:NOTIFICATION_LIMIT]


@router.post("/read-all")
async def read_all_notifications(user: CurrentUser, db: DbDep) -> dict:
    """Mark every notification for the signed-in member as read."""
    team_id = require_team(user)

    def mark(rows: list[dict]) -> list[dict]:
        for row in rows:
            if _mine(row, user["user_id"]) and row.get("read") != "1":
                row["read"] = "1"
        return rows

    await db.mutate("notifications", mark, team_id)
    return {"ok": True}


@router.post("/{notification_id}/read")
async def read_notification(notification_id: str, user: CurrentUser, db: DbDep) -> dict:
    """Mark one of the signed-in member's notifications as read."""
    team_id = require_team(user)
    existing = next(
        (
            row for row in await db.query("notifications", team_id)
            if row.get("notification_id") == notification_id and _mine(row, user["user_id"])
        ),
        None,
    )
    if existing is None:
        raise HTTPException(status_code=404, detail="Notification not found")
    if existing.get("read") != "1":
        await db.update("notifications", notification_id, {"read": "1"}, team_id)
    return {"ok": True}
