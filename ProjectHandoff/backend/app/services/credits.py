from __future__ import annotations

from collections import defaultdict

from app.services.csvstore import CsvStore, now_iso
from app.services.departments import visible_department_ids

TASK_COMPLETED_POINTS = 10
HANDOVER_ACCEPTED_POINTS = 5


async def award_once(
    db: CsvStore,
    *,
    team_id: str,
    credit_id: str,
    user_id: str,
    action: str,
    points: int,
    task_id: str = "",
    handover_id: str = "",
    department_id: str = "",
) -> bool:
    """Append a credit entry once. Deterministic IDs make replays harmless."""
    if not user_id or not credit_id:
        return False

    def add(rows: list[dict]) -> list[dict]:
        if any(row.get("credit_id") == credit_id for row in rows):
            return rows
        rows.append({
            "credit_id": credit_id,
            "user_id": user_id,
            "team_id": team_id,
            "department_id": department_id,
            "task_id": task_id,
            "handover_id": handover_id,
            "action": action,
            "points": str(points),
            "created_at": now_iso(),
        })
        return rows

    await db.mutate("credits", add, team_id)
    return True


async def credits_for_user(db: CsvStore, team_id: str, user_id: str) -> int:
    rows = await db.query("credits", team_id)
    return sum(int(row.get("points", "0") or "0") for row in rows if row.get("user_id") == user_id)


async def credits_leaderboard(
    db: CsvStore, user: dict, team_id: str, department_id_filter: str = ""
) -> list[dict]:
    allowed = await visible_department_ids(db, user, team_id)
    rows = await db.query("credits", team_id)
    users = {row.get("user_id", ""): row for row in await db.query("users") if row.get("team_id") == team_id}

    totals: dict[str, dict] = defaultdict(lambda: {"points": 0, "tasks_completed": 0, "handovers_accepted": 0})
    for row in rows:
        user_id = row.get("user_id", "")
        department_id = row.get("department_id", "")
        if department_id and allowed is not None and department_id not in allowed:
            continue
        if department_id_filter and department_id != department_id_filter:
            continue
        entry = totals[user_id]
        entry["points"] += int(row.get("points", "0") or "0")
        if row.get("action") == "task_completed":
            entry["tasks_completed"] += 1
        elif row.get("action") == "handover_accepted":
            entry["handovers_accepted"] += 1

    result = []
    for user_id, entry in totals.items():
        person = users.get(user_id, {})
        result.append({
            "user_id": user_id,
            "name": person.get("name", "Unknown"),
            **entry,
        })
    result.sort(key=lambda row: (-row["points"], row["name"].casefold()))
    for rank, row in enumerate(result, start=1):
        row["rank"] = rank
    return result
