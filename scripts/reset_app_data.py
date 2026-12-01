"""Destructively reset all ProjectHandoff app data.

Run this ON THE HOST that holds the Google OAuth tokens:

    python scripts/reset_app_data.py --confirm DELETE_ALL

It trashes the app root folder and every team Drive folder, then removes stored
OAuth tokens and local developer data. There is no undo inside the app; Drive
items remain recoverable from the Google Drive trash for a limited time.
"""

from __future__ import annotations

import argparse
import asyncio
import csv
import io
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))

from app.config import PROJECT_ROOT, Settings
from app.services.drive.google_drive import FOLDER_MIME, _GoogleSession


def _find_folder(svc, name: str, parent: str = "root") -> dict | None:
    response = svc.files().list(
        q=f"'{parent}' in parents and name='{name}' and mimeType='{FOLDER_MIME}' and trashed=false",
        fields="files(id,name)",
        pageSize=10,
    ).execute()
    files = response.get("files", [])
    return files[0] if files else None


def _trash(svc, file_id: str) -> None:
    svc.files().update(fileId=file_id, body={"trashed": True}, fields="id").execute()


def _team_folder_ids(svc, root_id: str) -> list[str]:
    team_data = _find_folder(svc, "TeamData", root_id)
    if team_data is None:
        return []
    response = svc.files().list(
        q=f"'{team_data['id']}' in parents and name='teams.csv' and trashed=false",
        fields="files(id)",
        pageSize=5,
    ).execute()
    files = response.get("files", [])
    if not files:
        return []
    raw = svc.files().get_media(fileId=files[0]["id"]).execute().decode("utf-8")
    return [
        row.get("drive_folder_id", "")
        for row in csv.DictReader(io.StringIO(raw))
        if row.get("drive_folder_id", "")
    ]


async def _reset_drive(settings: Settings) -> None:
    session = _GoogleSession(
        Path(settings.google_token_file),
        settings.drive_timeout_seconds,
        settings.google_client_id,
        settings.google_client_secret,
        settings.drive_root_folder_id,
        settings.drive_root_folder_name,
    )

    def run(svc) -> None:
        root = _find_folder(svc, settings.drive_root_folder_name)
        team_folders = _team_folder_ids(svc, root["id"]) if root else []
        for folder_id in dict.fromkeys(team_folders):
            _trash(svc, folder_id)
            print(f"trashed team folder {folder_id}")
        if root:
            _trash(svc, root["id"])
            print(f"trashed app root {root['id']}")
        if not root and not team_folders:
            print("No Drive app folders found to trash")

    await session.call(run)


def _remove_local_data() -> None:
    targets = [
        PROJECT_ROOT / ".tokens",
        PROJECT_ROOT / "data",
        PROJECT_ROOT / "TeamData",
        PROJECT_ROOT / "Backups",
        PROJECT_ROOT / "backend" / "TeamData",
        PROJECT_ROOT / "backend" / "Backups",
    ]
    for path in targets:
        if path.exists():
            shutil.rmtree(path)
            print(f"removed {path}")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--confirm",
        required=True,
        help="Must be exactly DELETE_ALL to run this destructive reset.",
    )
    args = parser.parse_args()
    if args.confirm != "DELETE_ALL":
        raise SystemExit("Refusing to reset without --confirm DELETE_ALL")

    settings = Settings()
    if Path(settings.google_token_file).is_file():
        try:
            asyncio.run(_reset_drive(settings))
        except Exception as exc:  # noqa: BLE001 — a bad token must not block local cleanup
            print(f"Drive reset skipped: {type(exc).__name__}: {exc}")
            print("Delete the ProjectHandoff and team folders manually in Drive, or re-authorize and rerun.")
    else:
        print("No host OAuth token found; skipping Drive reset")
    _remove_local_data()
    print("ProjectHandoff reset complete. Reconnect Google Drive and create a fresh team.")


if __name__ == "__main__":
    main()
