from __future__ import annotations

from fastapi import APIRouter, HTTPException, Query

from app.deps import CurrentUser, DbDep, require_team
from app.services.csvstore import now_iso
from app.services.departments import get_department

router = APIRouter(prefix="/api", tags=["activity"])


@router.get("/activity")
async def list_activity(
    user: CurrentUser,
    db: DbDep,
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    department_id: str = Query(default=""),
) -> dict:
    team_id = require_team(user)
    if department_id:
        if await get_department(db, team_id, department_id) is None:
            raise HTTPException(status_code=404, detail="Department not found")
        rows = [
            a for a in await db.query("department_activity", team_id)
            if a.get("department_id") == department_id
        ]
    else:
        rows = [a for a in await db.query("activity") if a.get("team_id") == team_id]
    rows.sort(key=lambda a: a.get("timestamp", ""), reverse=True)
    users = {u["user_id"]: u for u in await db.query("users") if u.get("team_id") == team_id}
    items = []
    for entry in rows[offset : offset + limit]:
        item = dict(entry)
        item["user_name"] = users.get(entry.get("user_id", ""), {}).get("name", "")
        items.append(item)
    return {"items": items, "total": len(rows)}
