from __future__ import annotations

from collections.abc import Iterable

from app.services.csvstore import CsvStore, new_id, now_iso
from app.services.departments import FULL_ACCESS_ROLES


async def notify(
    db: CsvStore,
    team_id: str,
    user_id: str,
    kind: str,
    title: str,
    body: str = "",
    link: str = "",
) -> dict | None:
    """Insert one in-app notification for a member (no-op for blank targets)."""
    if not user_id or not team_id:
        return None
    # Completed teams are read-only; never write a notification into them.
    if await db.is_archived(team_id):
        return None
    return await db.insert(
        "notifications",
        {
            "notification_id": new_id(),
            "team_id": team_id,
            "user_id": user_id,
            "kind": kind,
            "title": title,
            "body": body,
            "link": link,
            "read": "0",
            "created_at": now_iso(),
        },
        team_id,
    )


async def _active_member_ids(db: CsvStore, team_id: str) -> set[str]:
    return {
        row.get("user_id", "")
        for row in await db.query("users")
        if row.get("team_id") == team_id and row.get("status") == "active" and row.get("user_id")
    }


async def full_access_ids(db: CsvStore, team_id: str) -> set[str]:
    """Active owners, admins, council and teachers on the team."""
    return {
        row.get("user_id", "")
        for row in await db.query("users")
        if row.get("team_id") == team_id
        and row.get("status") == "active"
        and row.get("role") in FULL_ACCESS_ROLES
        and row.get("user_id")
    }


async def department_coordinator_ids(db: CsvStore, team_id: str, department_id: str) -> set[str]:
    """Coordinators of one department (role membership plus the legacy column)."""
    if not department_id:
        return set()
    active = await _active_member_ids(db, team_id)
    ids = {
        row.get("user_id", "")
        for row in await db.query("department_members", team_id)
        if row.get("department_id") == department_id and row.get("role") == "coordinator"
    }
    ids |= {
        row.get("coordinator_id", "")
        for row in await db.query("departments", team_id)
        if row.get("department_id") == department_id
    }
    return {user_id for user_id in ids if user_id in active}


async def reviewer_ids(db: CsvStore, team_id: str, department_id: str = "") -> set[str]:
    """The audience that reviews work posted to a department (or team-wide)."""
    if department_id:
        return await department_coordinator_ids(db, team_id, department_id)
    return await full_access_ids(db, team_id)


async def coordinator_audience(db: CsvStore, team_id: str, department_id: str = "") -> set[str]:
    """Overseers plus the department's coordinators (when a department applies)."""
    audience = await full_access_ids(db, team_id)
    audience |= await department_coordinator_ids(db, team_id, department_id)
    return audience


async def notify_many(
    db: CsvStore,
    team_id: str,
    user_ids: Iterable[str],
    kind: str,
    title: str,
    body: str = "",
    link: str = "",
    *,
    exclude_user_id: str = "",
) -> None:
    """Notify a set of members once each, skipping the actor and blank IDs."""
    for user_id in sorted({uid for uid in user_ids if uid}):
        if user_id == exclude_user_id:
            continue
        await notify(db, team_id, user_id, kind, title, body, link)
