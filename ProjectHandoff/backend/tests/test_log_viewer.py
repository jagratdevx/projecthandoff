from __future__ import annotations

import logging

from fastapi.testclient import TestClient

from app import logbuffer
from app.config import Settings
from app.main import create_app
from app.services.drive.local import LocalDriveBackend


def make_app(tmp_path, enabled: bool):
    settings = Settings(
        storage_mode="local",
        allow_local_storage=True,
        local_data_dir=str(tmp_path),
        log_viewer=enabled,
    )
    return create_app(settings=settings, backend=LocalDriveBackend(tmp_path))


def test_viewer_disabled_returns_404(tmp_path):
    app = make_app(tmp_path, enabled=False)
    with TestClient(app) as client:
        assert client.get("/logs").status_code == 404
        assert client.get("/api/logs").status_code == 404


def test_viewer_streams_and_masks_secrets(tmp_path):
    logbuffer.LOG_BUFFER.clear()
    app = make_app(tmp_path, enabled=True)
    with TestClient(app) as client:
        page = client.get("/logs")
        assert page.status_code == 200
        assert "backend logs" in page.text

        logging.getLogger("projecthandoff").warning(
            "token sb_secret_abcdefghijklmnop and GOCSPX-secretvalue0123456789"
        )
        data = client.get("/api/logs?after=0").json()
        messages = " ".join(line["message"] for line in data["lines"])
        assert "token ***" in messages
        assert "sb_secret_" not in messages
        assert "GOCSPX-" not in messages
        assert data["next"] >= len(data["lines"])

        # Incremental reads only return newer lines.
        newer = client.get(f"/api/logs?after={data['next']}").json()
        assert newer["lines"] == []


def test_mask_secrets_covers_jwts():
    masked = logbuffer.mask_secrets("Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.payload.signature")
    assert "eyJhbGciOiJIUzI1NiJ9" not in masked
    assert "***" in masked
