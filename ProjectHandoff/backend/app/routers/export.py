from __future__ import annotations

from fastapi import APIRouter, HTTPException
from fastapi.responses import Response

from app.deps import CurrentUser, DbDep, require_team
from app.services.csvstore import TEAM_TABLES, serialize_rows

router = APIRouter(prefix="/api/export", tags=["export"])


@router.get("/{table}")
async def export_table(table: str, user: CurrentUser, db: DbDep) -> Response:
    """Download one team-scoped table as a CSV snapshot.

    Read-only by design: rows come straight from ``db.query`` (never
    ``mutate``), so exports stay available for archived teams whose data
    is frozen.
    """
    team_id = require_team(user)
    if table not in TEAM_TABLES:
        raise HTTPException(status_code=404, detail="That table cannot be exported")
    rows = await db.query(table, team_id)
    return Response(
        content=serialize_rows(table, rows),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{table}.csv"'},
    )
