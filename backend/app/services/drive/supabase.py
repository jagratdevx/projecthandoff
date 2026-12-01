from __future__ import annotations

"""Supabase (Postgres) storage for the app's structured data.

The CsvStore engine speaks a tiny virtual-filesystem protocol: read a whole
table, write it back with an optimistic-concurrency revision. This backend
keeps that contract but stores each table as a row in Supabase instead of a
CSV file in Drive, so the data is fast, backed up by Postgres, and no longer
depends on a Google OAuth grant. Uploaded files and CSV snapshots still go to
the configured files backend (Google Drive in production, local disk in dev).

Every call is plain PostgREST over httpx — no extra SDK dependency — and the
revision check is an atomic ``PATCH ... WHERE path = ? AND revision = ?``, which
is stronger than Drive's software-level check.
"""

import asyncio
from datetime import datetime, timezone
from typing import Any

import httpx

from app.config import Settings

from .base import (
    DriveAuthError,
    DriveBackend,
    DriveError,
    DriveTransientError,
    NotFoundError,
    StaleRevision,
)


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


class SupabaseBackend(DriveBackend):
    """Structured tables in Supabase Postgres; binary files in ``files_backend``."""

    mode = "supabase"

    def __init__(
        self,
        settings: Settings,
        files_backend: DriveBackend | None = None,
        client: httpx.AsyncClient | None = None,
        *,
        table: str | None = None,
    ) -> None:
        url = str(settings.supabase_url or "").strip().rstrip("/")
        key = str(settings.supabase_service_key or "").strip()
        if not url or not key:
            raise RuntimeError(
                "Supabase storage requires PH_SUPABASE_URL and PH_SUPABASE_SERVICE_KEY"
            )
        self._url = url
        self._key = key
        self._table = table or settings.supabase_files_table
        self.files = files_backend
        self._client = client
        self._owns_client = client is None
        self._client_lock = asyncio.Lock()

    # -- plumbing -----------------------------------------------------------
    async def _http(self) -> httpx.AsyncClient:
        if self._client is None:
            async with self._client_lock:
                if self._client is None:
                    self._client = httpx.AsyncClient(
                        timeout=float(self._timeout_seconds()),
                        headers={
                            "apikey": self._key,
                            "Authorization": f"Bearer {self._key}",
                            "Content-Type": "application/json",
                        },
                    )
        return self._client

    def _timeout_seconds(self) -> int:
        # Settings does not expose a Supabase timeout; reuse the Drive budget.
        return 15

    def _endpoint(self, table: str | None = None) -> str:
        return f"{self._url}/rest/v1/{table or self._table}"

    async def _request(self, method: str, url: str, **kwargs: Any) -> httpx.Response:
        client = await self._http()
        try:
            response = await client.request(method, url, **kwargs)
        except httpx.TimeoutException as exc:
            raise DriveTransientError(f"Supabase timed out: {exc}") from exc
        except httpx.HTTPError as exc:
            raise DriveTransientError(f"Supabase request failed: {exc}") from exc
        if response.status_code in (401, 403):
            raise DriveAuthError("Supabase rejected the service key")
        if response.status_code >= 500:
            raise DriveTransientError(f"Supabase returned {response.status_code}")
        if response.status_code >= 400:
            raise DriveError(f"Supabase error {response.status_code}: {response.text[:200]}")
        return response

    @staticmethod
    def _row(response: httpx.Response) -> dict | None:
        try:
            data = response.json()
        except ValueError:
            return None
        if isinstance(data, list):
            return data[0] if data else None
        return data if isinstance(data, dict) else None

    async def close(self) -> None:
        if self._client is not None and self._owns_client:
            await self._client.aclose()
            self._client = None

    # -- virtual filesystem (structured data) --------------------------------
    async def ensure_root(self) -> None:
        # The table is provisioned by the SQL migration; nothing to create.
        return None

    async def ensure_folder(self, path: str) -> str:
        # Folders are implicit in a key/value table.
        return path

    async def file_exists(self, path: str) -> bool:
        response = await self._request(
            "GET",
            self._endpoint(),
            params={"path": f"eq.{path}", "select": "path", "limit": "1"},
        )
        return bool(response.json())

    async def read_file(self, path: str) -> tuple[str, str]:
        response = await self._request(
            "GET",
            self._endpoint(),
            params={"path": f"eq.{path}", "select": "content,revision"},
        )
        row = self._row(response)
        if row is None:
            raise NotFoundError(f"File not found: {path}")
        return str(row.get("content") or ""), str(row.get("revision") or "0")

    async def write_file(
        self, path: str, content: str, expected_revision: str | None = None
    ) -> str:
        if expected_revision not in (None, ""):
            return await self._compare_and_swap(path, content, str(expected_revision))

        # First write for this path (or a self-heal with no revision). Insert;
        # if the row already exists, keep it and report the current revision.
        response = await self._request(
            "POST",
            self._endpoint(),
            params={"on_conflict": "path"},
            headers={"Prefer": "resolution=ignore-duplicates,return=representation"},
            json={"path": path, "content": content, "revision": 1, "updated_at": _now()},
        )
        row = self._row(response)
        if row is not None:
            return str(row.get("revision") or "1")
        _content, revision = await self.read_file(path)
        return revision

    async def _compare_and_swap(self, path: str, content: str, revision: str) -> str:
        try:
            next_revision = int(revision) + 1
        except ValueError as exc:
            raise StaleRevision(f"{path} has a non-numeric revision {revision!r}") from exc
        response = await self._request(
            "PATCH",
            self._endpoint(),
            params={"path": f"eq.{path}", "revision": f"eq.{revision}"},
            headers={"Prefer": "return=representation"},
            json={"content": content, "revision": next_revision, "updated_at": _now()},
        )
        row = self._row(response)
        if row is None:
            # Either the row vanished or another writer won the race.
            if not await self.file_exists(path):
                raise NotFoundError(f"File not found: {path}")
            raise StaleRevision(f"{path} changed externally (expected revision {revision})")
        return str(row.get("revision") or next_revision)

    async def list_folder(self, path: str) -> list[dict]:
        """List snapshot rows stored alongside the tables.

        Backups are files (not structured tables), so they live in the files
        backend. When no files backend is configured the folder is empty.
        """
        if self.files is not None:
            return await self.files.list_folder(path)
        return []

    # -- project data (files) -------------------------------------------------
    async def upload_file(
        self,
        folder_path: str,
        filename: str,
        data: bytes,
        mimetype: str = "application/octet-stream",
    ) -> str:
        return await self._require_files().upload_file(folder_path, filename, data, mimetype)

    async def download_file(self, file_id: str, team_id: str = "") -> bytes:
        return await self._require_files().download_file(file_id, team_id)

    async def delete_file(self, file_id: str, team_id: str = "") -> None:
        await self._require_files().delete_file(file_id, team_id)

    async def status(self) -> dict:
        files_mode = await self.files.status() if self.files is not None else {"mode": "none"}
        return {
            "mode": "supabase",
            "authorized": True,
            "account": None,
            "files": files_mode,
        }

    def _require_files(self) -> DriveBackend:
        if self.files is None:
            raise DriveError(
                "File uploads need Google Drive (connect a team account) or local storage"
            )
        return self.files

    # -- per-team Drive delegation -------------------------------------------
    async def set_team_root(self, team_id: str, folder_id: str) -> None:
        if self.files is not None:
            await self.files.set_team_root(team_id, folder_id)

    async def team_folder_info(self, team_id: str, folder_id: str) -> dict:
        return await self._require_files().team_folder_info(team_id, folder_id)

    async def team_share_folder(
        self, team_id: str, folder_id: str, email: str, role: str = "writer"
    ) -> None:
        if self.files is not None:
            await self.files.team_share_folder(team_id, folder_id, email, role)

    async def team_unshare_folder(self, team_id: str, folder_id: str, email: str) -> None:
        if self.files is not None:
            await self.files.team_unshare_folder(team_id, folder_id, email)

    async def team_status(self, team_id: str) -> dict:
        if self.files is not None:
            return await self.files.team_status(team_id)
        return {"connected": False, "account": None}

    async def set_team_client(
        self, team_id: str, client_id: str, client_secret: str, redirect_uri: str
    ) -> None:
        await self._require_files().set_team_client(team_id, client_id, client_secret, redirect_uri)

    def team_client(self, team_id: str) -> dict | None:
        return self.files.team_client(team_id) if self.files is not None else None

    def team_token_exists(self, team_id: str) -> bool:
        return self.files.team_token_exists(team_id) if self.files is not None else False

    async def save_team_token(self, team_id: str, payload: dict) -> None:
        await self._require_files().save_team_token(team_id, payload)

    async def delete_team_token(self, team_id: str) -> bool:
        return await self._require_files().delete_team_token(team_id)

    async def team_authorize_url(self, team_id: str, state: str) -> str:
        return await self._require_files().team_authorize_url(team_id, state)

    async def exchange_team_code(self, team_id: str, code: str, redirect_uri: str) -> dict:
        return await self._require_files().exchange_team_code(team_id, code, redirect_uri)

    async def share_folder(self, folder_id: str, email: str, role: str = "writer") -> None:
        if self.files is not None:
            await self.files.share_folder(folder_id, email, role)

    async def unshare_folder(self, folder_id: str, email: str) -> None:
        if self.files is not None:
            await self.files.unshare_folder(folder_id, email)


__all__ = ["SupabaseBackend"]
