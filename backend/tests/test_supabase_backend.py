from __future__ import annotations

"""Supabase (PostgREST) backend tests.

Every HTTP call is served by ``httpx.MockTransport`` — no network is used and
no Supabase project is required. The fake implements just enough PostgREST
semantics for the backend's GET / POST (on_conflict) / PATCH (revision filter)
requests.
"""

import asyncio
import json
import sys
from pathlib import Path

import httpx
import pytest

# Make `app.*` importable regardless of the pytest invocation directory.
BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.config import Settings
from app.services.drive.base import (
    DriveBackend,
    NotFoundError,
    StaleRevision,
)
from app.services.drive.supabase import SupabaseBackend


class FakePostgrest:
    """In-memory PostgREST table keyed by the ``path`` primary key."""

    def __init__(self) -> None:
        self.rows: dict[str, dict] = {}
        self.requests: list[httpx.Request] = []

    def seed(self, path: str, content: str, revision: int = 1) -> None:
        self.rows[path] = {"content": content, "revision": revision}

    @staticmethod
    def _path(request: httpx.Request) -> str:
        raw = request.url.params.get("path", "")
        assert raw.startswith("eq."), f"unexpected path filter: {raw!r}"
        return raw[len("eq.") :]

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)

        if request.method == "POST":
            # Inserts carry the path in the JSON body, not a query filter.
            body = json.loads(request.content)
            path = body["path"]
            if path in self.rows:
                # Prefer: resolution=ignore-duplicates -> no representation.
                return httpx.Response(200, json=[])
            self.rows[path] = {"content": body["content"], "revision": body["revision"]}
            return httpx.Response(201, json=[{"path": path, **self.rows[path]}])

        path = self._path(request)

        if request.method == "GET":
            row = self.rows.get(path)
            if row is None:
                return httpx.Response(200, json=[])
            if request.url.params.get("select") == "path":
                return httpx.Response(200, json=[{"path": path}])
            return httpx.Response(
                200, json=[{"content": row["content"], "revision": row["revision"]}]
            )

        if request.method == "PATCH":
            raw_revision = request.url.params.get("revision", "")
            expected = raw_revision[len("eq.") :]
            row = self.rows.get(path)
            if row is None or str(row["revision"]) != expected:
                return httpx.Response(200, json=[])
            body = json.loads(request.content)
            row["content"] = body["content"]
            row["revision"] = body["revision"]
            return httpx.Response(200, json=[{"path": path, **row}])

        return httpx.Response(405)


class FakeFilesBackend(DriveBackend):
    """Stand-in for the Drive/local backend that stores binary files."""

    mode = "fake-files"

    def __init__(self) -> None:
        self.calls: list[tuple] = []

    async def ensure_root(self) -> None:
        self.calls.append(("ensure_root",))

    async def ensure_folder(self, path: str) -> str:
        self.calls.append(("ensure_folder", path))
        return path

    async def file_exists(self, path: str) -> bool:
        self.calls.append(("file_exists", path))
        return False

    async def read_file(self, path: str) -> tuple[str, str]:
        self.calls.append(("read_file", path))
        raise NotFoundError(path)

    async def write_file(
        self, path: str, content: str, expected_revision: str | None = None
    ) -> str:
        self.calls.append(("write_file", path, content, expected_revision))
        return "1"

    async def upload_file(
        self,
        folder_path: str,
        filename: str,
        data: bytes,
        mimetype: str = "application/octet-stream",
    ) -> str:
        self.calls.append(("upload_file", folder_path, filename, data, mimetype))
        return "file-1"

    async def download_file(self, file_id: str, team_id: str = "") -> bytes:
        self.calls.append(("download_file", file_id, team_id))
        return b"binary-payload"

    async def delete_file(self, file_id: str, team_id: str = "") -> None:
        self.calls.append(("delete_file", file_id, team_id))

    async def list_folder(self, path: str) -> list[dict]:
        self.calls.append(("list_folder", path))
        return [{"id": "file-1", "name": "users.csv"}]

    async def status(self) -> dict:
        self.calls.append(("status",))
        return {"mode": "fake-files"}


def make_settings(**overrides) -> Settings:
    values = dict(
        storage_mode="supabase",
        supabase_url="https://test-project.supabase.co",
        supabase_service_key="test-service-key",
        supabase_files_table="ph_files",
        google_client_id="",
        google_client_secret="",
        allow_local_storage=False,
    )
    values.update(overrides)
    return Settings(**values)


def run_with(handler, scenario, *, files: DriveBackend | None = None):
    """Run ``scenario(backend)`` against a MockTransport-backed client."""

    async def runner():
        transport = httpx.MockTransport(handler)
        async with httpx.AsyncClient(transport=transport) as client:
            backend = SupabaseBackend(
                make_settings(), files_backend=files, client=client
            )
            return await scenario(backend)

    return asyncio.run(runner())


# ---------------------------------------------------------------------------
# Structured-table operations
# ---------------------------------------------------------------------------


def test_read_file_returns_content_and_revision():
    fake = FakePostgrest()
    fake.seed("TeamData/users.csv", "user_id\n1\n", revision=7)

    content, revision = run_with(
        fake, lambda backend: backend.read_file("TeamData/users.csv")
    )

    assert content == "user_id\n1\n"
    assert revision == "7"


def test_read_file_missing_raises_not_found():
    fake = FakePostgrest()

    with pytest.raises(NotFoundError):
        run_with(fake, lambda backend: backend.read_file("TeamData/missing.csv"))


def test_write_file_first_insert():
    fake = FakePostgrest()

    revision = run_with(
        fake,
        lambda backend: backend.write_file("TeamData/users.csv", "header\nrow\n"),
    )

    assert revision == "1"
    assert fake.rows["TeamData/users.csv"]["content"] == "header\nrow\n"
    assert fake.rows["TeamData/users.csv"]["revision"] == 1
    post = next(r for r in fake.requests if r.method == "POST")
    assert post.url.params["on_conflict"] == "path"
    assert json.loads(post.content)["revision"] == 1


def test_write_file_with_expected_revision_is_atomic_cas():
    fake = FakePostgrest()
    fake.seed("TeamData/tasks.csv", "old\n", revision=1)

    revision = run_with(
        fake,
        lambda backend: backend.write_file(
            "TeamData/tasks.csv", "new\n", expected_revision="1"
        ),
    )

    assert revision == "2"
    assert fake.rows["TeamData/tasks.csv"] == {"content": "new\n", "revision": 2}
    patch = next(r for r in fake.requests if r.method == "PATCH")
    assert patch.url.params["path"] == "eq.TeamData/tasks.csv"
    assert patch.url.params["revision"] == "eq.1"


def test_write_file_wrong_revision_raises_stale():
    fake = FakePostgrest()
    fake.seed("TeamData/tasks.csv", "current\n", revision=3)

    with pytest.raises(StaleRevision):
        run_with(
            fake,
            lambda backend: backend.write_file(
                "TeamData/tasks.csv", "clobber\n", expected_revision="2"
            ),
        )

    # The losing write must not have changed the stored row.
    assert fake.rows["TeamData/tasks.csv"] == {"content": "current\n", "revision": 3}


def test_file_exists_true_and_false():
    fake = FakePostgrest()
    fake.seed("TeamData/users.csv", "header\n")

    exists = run_with(
        fake, lambda backend: backend.file_exists("TeamData/users.csv")
    )
    missing = run_with(
        fake, lambda backend: backend.file_exists("TeamData/nope.csv")
    )

    assert exists is True
    assert missing is False


# ---------------------------------------------------------------------------
# Binary files delegate to the files backend
# ---------------------------------------------------------------------------


def test_upload_download_delete_list_delegate_to_files_backend():
    fake = FakePostgrest()
    files = FakeFilesBackend()

    async def scenario(backend):
        uploaded = await backend.upload_file(
            "Backups/global/users", "snapshot.csv", b"csv-bytes", "text/csv"
        )
        downloaded = await backend.download_file("file-1", "team-1")
        await backend.delete_file("file-1", "team-1")
        listed = await backend.list_folder("Backups/global/users")
        return uploaded, downloaded, listed

    uploaded, downloaded, listed = run_with(fake, scenario, files=files)

    assert uploaded == "file-1"
    assert downloaded == b"binary-payload"
    assert listed == [{"id": "file-1", "name": "users.csv"}]
    assert files.calls == [
        ("upload_file", "Backups/global/users", "snapshot.csv", b"csv-bytes", "text/csv"),
        ("download_file", "file-1", "team-1"),
        ("delete_file", "file-1", "team-1"),
        ("list_folder", "Backups/global/users"),
    ]


def test_status_reports_supabase_mode():
    fake = FakePostgrest()
    files = FakeFilesBackend()

    status = run_with(fake, lambda backend: backend.status(), files=files)

    assert status["mode"] == "supabase"
    assert status["authorized"] is True
    assert status["files"] == {"mode": "fake-files"}
