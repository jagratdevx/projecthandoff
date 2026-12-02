"""One-shot copy of ProjectHandoff structured tables into Supabase.

Usage (run from the project root — the directory containing this script's parent):

    backend/.venv/bin/python scripts/migrate_to_supabase.py --from local
    backend/.venv/bin/python scripts/migrate_to_supabase.py --from drive --dry-run

Before running, execute ``backend/supabase/migrations/0001_ph_files.sql`` in the
Supabase SQL editor and set ``PH_SUPABASE_URL`` / ``PH_SUPABASE_SERVICE_KEY``.

The script talks to the storage backends directly (no CsvStore read/write), so
it copies each table's CSV content verbatim. Tables already present in Supabase
are left untouched: ``write_file(expected_revision=None)`` inserts only, and
the backend keeps the existing row on conflict. Run it against an empty
``ph_files`` table for a clean migration.
"""

from __future__ import annotations

import argparse
import asyncio
import sys
from pathlib import Path

# Anchor imports to backend/ so `app.*` resolves when this file is executed
# directly as `backend/.venv/bin/python scripts/migrate_to_supabase.py`.
BACKEND_DIR = Path(__file__).resolve().parents[1] / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.config import Settings  # noqa: E402
from app.services.csvstore import (  # noqa: E402
    GLOBAL_TABLES,
    SCHEMAS,
    TEAM_TABLES,
    CsvStore,
    parse_csv,
)
from app.services.drive.base import DriveBackend, NotFoundError  # noqa: E402
from app.services.drive.google_drive import GoogleDriveBackend  # noqa: E402
from app.services.drive.local import LocalDriveBackend  # noqa: E402
from app.services.drive.supabase import SupabaseBackend  # noqa: E402


def build_source(kind: str, settings: Settings) -> DriveBackend:
    if kind == "drive":
        return GoogleDriveBackend(settings)
    return LocalDriveBackend(settings.local_data_dir)


async def read_team_ids(source: DriveBackend, store: CsvStore) -> list[str]:
    """Every team_id in the source teams table (empty when it does not exist)."""
    path = store.table_path("teams")
    try:
        content, _revision = await source.read_file(path)
    except NotFoundError:
        print(f"! {path} is missing — no team-scoped tables will be migrated")
        return []
    rows = parse_csv("teams", content)
    return [row.get("team_id", "") for row in rows if row.get("team_id", "")]


def build_plan(store: CsvStore, team_ids: list[str]) -> list[tuple[str, str]]:
    """(table, virtual path) for every global table and every team's tables."""
    plan: list[tuple[str, str]] = [
        (table, store.table_path(table)) for table in SCHEMAS if table in GLOBAL_TABLES
    ]
    for team_id in team_ids:
        plan.extend(
            (table, store.table_path(table, team_id))
            for table in SCHEMAS
            if table in TEAM_TABLES
        )
    return plan


async def migrate(source_kind: str, dry_run: bool) -> int:
    settings = Settings()
    source = build_source(source_kind, settings)
    # table_path is pure logic; no CsvStore reads/writes are performed.
    store = CsvStore(source)

    team_ids = await read_team_ids(source, store)
    plan = build_plan(store, team_ids)
    target = None if dry_run else SupabaseBackend(settings)

    print(
        f"Migrating {len(plan)} table(s) from {source_kind} to Supabase"
        + (" (dry run — nothing will be written)" if dry_run else "")
    )

    copied = skipped = 0
    try:
        for index, (_table, path) in enumerate(plan, start=1):
            prefix = f"[{index}/{len(plan)}] {path}"
            try:
                content, revision = await source.read_file(path)
            except NotFoundError:
                skipped += 1
                print(f"{prefix}: skipped (not present in source)")
                continue

            size = len(content.encode("utf-8"))
            if dry_run:
                copied += 1
                print(
                    f"{prefix}: would copy {size} bytes "
                    f"(source revision {revision or 'empty'})"
                )
                continue

            new_revision = await target.write_file(
                path, content, expected_revision=None
            )
            copied += 1
            print(f"{prefix}: copied {size} bytes (revision {new_revision})")
    finally:
        if target is not None:
            await target.close()

    print(
        f"Done: {copied} table(s) copied, {skipped} missing. "
        f"Source: {source_kind}. Target: Supabase."
    )
    return 0


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Copy ProjectHandoff structured tables into Supabase.",
    )
    parser.add_argument(
        "--from",
        dest="source",
        choices=("local", "drive"),
        default="local",
        help="Source backend: local CSV files or Google Drive (default: local).",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Read the source and report what would be copied; write nothing.",
    )
    args = parser.parse_args()
    raise SystemExit(asyncio.run(migrate(args.source, args.dry_run)))


if __name__ == "__main__":
    main()
