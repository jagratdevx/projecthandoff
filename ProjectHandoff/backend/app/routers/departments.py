from __future__ import annotations

import secrets
from collections import Counter
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, HTTPException

from app.deps import CurrentUser, DbDep, ensure_team_access, require_full_access
from app.schemas.api import (
    DepartmentCreateIn,
    DepartmentInviteIn,
    DepartmentMemberIn,
    DepartmentMemberRoleIn,
    DepartmentUpdateIn,
)
from app.security import hash_token
from app.services.activity import (
    ACTION_INVITE_CREATED,
    ACTION_DEPARTMENT_CREATED,
    ACTION_DEPARTMENT_DELETED,
    ACTION_DEPARTMENT_INVITE_CREATED,
    ACTION_DEPARTMENT_MEMBER_ADDED,
    ACTION_DEPARTMENT_MEMBER_REMOVED,
    ACTION_DEPARTMENT_ROLE_CHANGED,
    log_activity,
    log_department_activity,
)
from app.services.csvstore import new_id, now_iso
from app.services.drive.base import DriveError
from app.services.drive_link import drive_folder_url
from app.services.departments import (
    add_membership,
    can_manage_department,
    get_department,
    is_last_coordinator,
    members_for,
    remove_membership,
    set_membership_role,
)

router = APIRouter(prefix="/api/teams", tags=["departments"])

INVITE_TTL_DAYS = 7

# Names the app uses inside every team folder. A department folder must not shadow one.
RESERVED_FOLDER_NAMES = frozenset(
    {"AppData", "Backups", "Projects", "Events", "Files", "Index", "TeamData", "Departments"}
)


def _clean_name(value: str) -> str:
    name = value.strip()
    if not name:
        raise HTTPException(status_code=422, detail="Department name cannot be empty")
    if len(name) > 80:
        raise HTTPException(status_code=422, detail="Department name must be 80 characters or fewer")
    if "/" in name or "\\" in name or name in {".", ".."}:
        raise HTTPException(status_code=422, detail="Department name cannot contain path separators")
    return name


async def _managed_department(db: DbDep, team_id: str, department_id: str, user: dict) -> dict:
    department = await get_department(db, team_id, department_id)
    if department is None:
        raise HTTPException(status_code=404, detail="Department not found")
    if not await can_manage_department(db, user, team_id, department_id):
        raise HTTPException(status_code=403, detail="Only a full-access member or this department's coordinator can manage it")
    return department


def _summary(department: dict, description: str) -> str:
    return f"“{department.get('name', 'Department')}”: {description}"


@router.get("/{team_id}/departments")
async def list_departments(team_id: str, user: CurrentUser, db: DbDep) -> list[dict]:
    ensure_team_access(team_id, user)
    rows = await db.query("departments", team_id)
    memberships = await members_for(db, team_id, "")
    counts = Counter(row.get("department_id", "") for row in memberships)
    result = []
    for row in rows:
        sid = row.get("department_id", "")
        my_role = next(
            (m.get("role", "") for m in memberships if m.get("department_id") == sid and m.get("user_id") == user["user_id"]),
            "",
        )
        result.append({
            **row,
            "my_role": my_role,
            "member_count": counts.get(sid, 0),
            "can_manage": await can_manage_department(db, user, team_id, sid),
        })
    return sorted(result, key=lambda row: (row.get("name", "").casefold(), row.get("created_at", "")))


@router.post("/{team_id}/departments", status_code=201)
async def create_department(team_id: str, payload: DepartmentCreateIn, user: CurrentUser, db: DbDep) -> dict:
    ensure_team_access(team_id, user)
    require_full_access(user)
    name = _clean_name(payload.name)

    teams = await db.query("teams")
    team = next((row for row in teams if row.get("team_id") == team_id), None)
    if team is None:
        raise HTTPException(status_code=404, detail="Team not found")
    if name.casefold() == team.get("name", "").strip().casefold():
        raise HTTPException(status_code=409, detail="A department cannot have the same name as the team")
    if name.casefold() in {value.casefold() for value in RESERVED_FOLDER_NAMES}:
        raise HTTPException(status_code=409, detail="That name is reserved for an app folder")

    existing = await db.query("departments", team_id)
    if any(row.get("name", "").strip().casefold() == name.casefold() for row in existing):
        raise HTTPException(status_code=409, detail="A department with that name already exists")
    if payload.event_id and not any(
        event.get("event_id") == payload.event_id for event in await db.query("events", team_id)
    ):
        raise HTTPException(status_code=400, detail="Select an event that belongs to your team")

    await db.assert_writable(team_id)
    try:
        folder_id = await db.backend.ensure_folder(f"Departments/{team_id}/{name}")
    except DriveError as exc:
        raise HTTPException(status_code=502, detail=f"Could not create the department's Drive folder: {exc}") from exc

    row = {
        "department_id": new_id(),
        "team_id": team_id,
        "event_id": payload.event_id,
        "name": name,
        "description": payload.description.strip(),
        "coordinator_id": payload.coordinator_id,
        "status": "Active",
        "folder_id": folder_id,
        "folder_url": drive_folder_url(folder_id) if db.backend.mode == "drive" and folder_id and "/" not in folder_id else "",
        "created_at": now_iso(),
    }
    await db.insert("departments", row, team_id)
    await log_activity(
        db,
        team_id=team_id,
        action=ACTION_DEPARTMENT_CREATED,
        description=f"{user['name']} created department “{name}”",
        user_id=user["user_id"],
    )
    return row


@router.patch("/{team_id}/departments/{department_id}")
async def update_department(team_id: str, department_id: str, payload: DepartmentUpdateIn, user: CurrentUser, db: DbDep) -> dict:
    ensure_team_access(team_id, user)
    department = await _managed_department(db, team_id, department_id, user)
    if payload.description is not None:
        def update(rows: list[dict]) -> list[dict]:
            for row in rows:
                if row.get("department_id") == department_id:
                    row["description"] = payload.description.strip()
            return rows

        await db.mutate("departments", update, team_id)
    return await get_department(db, team_id, department_id) or department


@router.delete("/{team_id}/departments/{department_id}")
async def delete_department(team_id: str, department_id: str, user: CurrentUser, db: DbDep) -> dict:
    ensure_team_access(team_id, user)
    department = await get_department(db, team_id, department_id)
    if department is None:
        raise HTTPException(status_code=404, detail="Department not found")
    require_full_access(user)

    referenced = (
        any(row.get("department_id") == department_id for row in await db.query("projects", team_id))
        or any(row.get("department_id") == department_id for row in await db.query("tasks", team_id))
    )
    if referenced:
        raise HTTPException(status_code=409, detail="Move or archive this department's projects and tasks before deleting it")

    def remove(rows: list[dict]) -> list[dict]:
        return [row for row in rows if row.get("department_id") != department_id]

    await db.mutate("departments", remove, team_id)
    await db.mutate("department_members", remove, team_id)
    await log_activity(
        db,
        team_id=team_id,
        action=ACTION_DEPARTMENT_DELETED,
        description=f"{user['name']} removed department “{department.get('name', '')}”",
        user_id=user["user_id"],
    )
    return {"ok": True, "folder_kept": True}


@router.get("/{team_id}/departments/{department_id}/members")
async def list_department_members(team_id: str, department_id: str, user: CurrentUser, db: DbDep) -> list[dict]:
    ensure_team_access(team_id, user)
    department = await get_department(db, team_id, department_id)
    if department is None:
        raise HTTPException(status_code=404, detail="Department not found")
    names = {u["user_id"]: u for u in await db.query("users") if u.get("team_id") == team_id}
    result = []
    for member in await members_for(db, team_id, department_id):
        person = names.get(member.get("user_id", ""), {})
        result.append({
            **member,
            "name": person.get("name", ""),
            "email": person.get("email", ""),
        })
    return sorted(result, key=lambda row: (row.get("name", "").casefold(), row.get("user_id", "")))


@router.post("/{team_id}/departments/{department_id}/members", status_code=201)
async def add_department_member(
    team_id: str, department_id: str, payload: DepartmentMemberIn, user: CurrentUser, db: DbDep
) -> dict:
    ensure_team_access(team_id, user)
    department = await _managed_department(db, team_id, department_id, user)
    people = await db.query("users")
    person = next(
        (u for u in people if u.get("user_id") == payload.user_id and u.get("team_id") == team_id and u.get("status") == "active"),
        None,
    )
    if person is None:
        raise HTTPException(status_code=400, detail="That person is not an active member of your main team")
    if not await add_membership(db, team_id, department_id, payload.user_id, payload.role, user["user_id"]):
        raise HTTPException(status_code=409, detail="This person is already in that department")
    await log_department_activity(
        db,
        team_id=team_id,
        department_id=department_id,
        action=ACTION_DEPARTMENT_MEMBER_ADDED,
        description=f"{user['name']} added {person.get('name', payload.user_id)} as {payload.role}",
        summary=_summary(department, f"{person.get('name', 'a member')} added as {payload.role}"),
        user_id=user["user_id"],
    )
    return {"department_id": department_id, "user_id": payload.user_id, "role": payload.role, "name": person.get("name", "")}


@router.patch("/{team_id}/departments/{department_id}/members/{member_id}")
async def change_department_member_role(
    team_id: str, department_id: str, member_id: str, payload: DepartmentMemberRoleIn, user: CurrentUser, db: DbDep
) -> dict:
    ensure_team_access(team_id, user)
    department = await _managed_department(db, team_id, department_id, user)
    if await is_last_coordinator(db, team_id, department_id, member_id) and payload.role != "coordinator":
        raise HTTPException(status_code=409, detail="A department must keep at least one coordinator")
    if not await set_membership_role(db, team_id, department_id, member_id, payload.role):
        raise HTTPException(status_code=404, detail="That person is not in this department")
    await log_department_activity(
        db,
        team_id=team_id,
        department_id=department_id,
        action=ACTION_DEPARTMENT_ROLE_CHANGED,
        description=f"{user['name']} changed a department role to {payload.role}",
        summary=_summary(department, f"a role changed to {payload.role}"),
        user_id=user["user_id"],
    )
    return {"department_id": department_id, "user_id": member_id, "role": payload.role}


@router.delete("/{team_id}/departments/{department_id}/members/{member_id}")
async def remove_department_member(
    team_id: str, department_id: str, member_id: str, user: CurrentUser, db: DbDep
) -> dict:
    ensure_team_access(team_id, user)
    department = await _managed_department(db, team_id, department_id, user)
    if await is_last_coordinator(db, team_id, department_id, member_id):
        raise HTTPException(status_code=409, detail="A department must keep at least one coordinator")
    if not await remove_membership(db, team_id, department_id, member_id):
        raise HTTPException(status_code=404, detail="That person is not in this department")
    await log_department_activity(
        db,
        team_id=team_id,
        department_id=department_id,
        action=ACTION_DEPARTMENT_MEMBER_REMOVED,
        description=f"{user['name']} removed a member from the department",
        summary=_summary(department, "a member was removed"),
        user_id=user["user_id"],
    )
    return {"ok": True}


@router.post("/{team_id}/departments/{department_id}/invitations", status_code=201)
async def create_department_invitation(
    team_id: str, department_id: str, payload: DepartmentInviteIn, user: CurrentUser, db: DbDep
) -> dict:
    ensure_team_access(team_id, user)
    department = await _managed_department(db, team_id, department_id, user)
    email = payload.email.lower().strip()
    people = await db.query("users")
    if any(u.get("email", "").lower() == email and u.get("team_id") == team_id for u in people):
        raise HTTPException(status_code=409, detail="This person is already a member of the main team")

    raw_token = secrets.token_urlsafe(24)
    invitation = {
        "invitation_id": new_id(),
        "team_id": team_id,
        "email": email,
        "role": "member",
        "department_id": department_id,
        "department_role": payload.role,
        "token_hash": hash_token(raw_token),
        "expires_at": (datetime.now(timezone.utc) + timedelta(days=INVITE_TTL_DAYS)).isoformat(),
        "status": "pending",
    }
    await db.insert("invitations", invitation)
    await log_department_activity(
        db,
        team_id=team_id,
        department_id=department_id,
        action=ACTION_DEPARTMENT_INVITE_CREATED,
        description=f"{user['name']} invited {email} as {payload.role}",
        summary=_summary(department, f"{email} invited as {payload.role}"),
        user_id=user["user_id"],
    )
    return {
        **invitation,
        "token": raw_token,
        "invite_url": f"/join?token={raw_token}",
        "department_name": department.get("name", ""),
    }
