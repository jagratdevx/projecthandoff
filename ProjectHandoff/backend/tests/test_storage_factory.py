from __future__ import annotations

"""Storage backend selection tests (no network)."""

import sys
from pathlib import Path

import pytest

# Make `app.*` importable regardless of the pytest invocation directory.
BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.config import Settings
from app.services.drive.factory import create_drive_backend
from app.services.drive.local import LocalDriveBackend
from app.services.drive.supabase import SupabaseBackend


def make_settings(**overrides) -> Settings:
    values = dict(
        secret_key="unit-test-secret",
        google_client_id="",
        google_client_secret="",
        allow_local_storage=False,
        supabase_url="",
        supabase_service_key="",
    )
    values.update(overrides)
    return Settings(**values)


def test_supabase_mode_builds_supabase_backend(monkeypatch):
    settings = make_settings(storage_mode="supabase")
    # Fake credentials are enough: constructing the backend never calls out.
    monkeypatch.setattr(settings, "supabase_url", "https://fake.supabase.co")
    monkeypatch.setattr(settings, "supabase_service_key", "fake-service-key")

    backend = create_drive_backend(settings)

    assert isinstance(backend, SupabaseBackend)
    assert backend.mode == "supabase"


def test_auto_prefers_supabase_when_configured(tmp_path, monkeypatch):
    settings = make_settings(
        storage_mode="auto",
        allow_local_storage=True,
        local_data_dir=str(tmp_path / "data"),
    )
    monkeypatch.setattr(settings, "supabase_url", "https://fake.supabase.co")
    monkeypatch.setattr(settings, "supabase_service_key", "fake-service-key")

    backend = create_drive_backend(settings)

    assert isinstance(backend, SupabaseBackend)
    assert backend.mode == "supabase"


def test_local_mode_still_builds_local_backend(tmp_path):
    settings = make_settings(
        storage_mode="local",
        allow_local_storage=True,
        local_data_dir=str(tmp_path / "data"),
    )

    backend = create_drive_backend(settings)

    assert isinstance(backend, LocalDriveBackend)
    assert backend.mode == "local"


def test_unknown_mode_raises():
    settings = make_settings(storage_mode="not-a-mode")

    with pytest.raises(RuntimeError, match="Unknown PH_STORAGE_MODE"):
        create_drive_backend(settings)
