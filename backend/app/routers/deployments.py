from __future__ import annotations

import asyncio
import json
from pathlib import Path

from fastapi import APIRouter

from app.deps import CurrentUser, SettingsDep

router = APIRouter(prefix="/api", tags=["deployments"])

MAX_ITEMS = 100


def _read_entries(path: Path) -> list[dict]:
    """Read the updater's JSONL ledger; tolerate gaps and partial lines."""
    if not path.is_file():
        return []
    entries: list[dict] = []
    with path.open("r", encoding="utf-8", errors="replace") as handle:
        for line in handle:
            line = line.strip()
            if not line:
                continue
            try:
                item = json.loads(line)
            except (ValueError, TypeError):
                continue
            if isinstance(item, dict) and item.get("sha"):
                entries.append(item)
    entries.sort(key=lambda entry: str(entry.get("timestamp", "")), reverse=True)
    return entries


@router.get("/deployments")
async def deployments(
    _user: CurrentUser,
    settings: SettingsDep,
    limit: int = 30,
) -> dict:
    """Recent deployments recorded by the host's auto-update script.

    The ledger lives outside the repo so a `git reset --hard` on every
    update cannot erase it. Authentication is required: release history is
    internal team information, not a public status page.
    """
    if limit < 1:
        limit = 30
    limit = min(limit, MAX_ITEMS)

    path = Path(settings.deployments_file) if settings.deployments_file else None
    entries = await asyncio.to_thread(_read_entries, path) if path else []
    current = next((entry for entry in entries if entry.get("status") == "success"), None)

    return {
        "items": entries[:limit],
        "total": len(entries),
        "current_sha": current.get("sha") if current else None,
        "repo_url": settings.deployments_repo_url,
        "configured": path is not None,
    }
