from __future__ import annotations

from app.config import Settings

from .base import DriveBackend
from .google_drive import GoogleDriveBackend
from .local import LocalDriveBackend
from .supabase import SupabaseBackend


def _files_backend(settings: Settings) -> DriveBackend | None:
    """Backend for uploads/snapshots: team Drive in production, local in dev."""
    if settings.drive_configured:
        return GoogleDriveBackend(settings)
    if settings.allow_local_storage:
        return LocalDriveBackend(settings.local_data_dir)
    return None


def create_drive_backend(settings: Settings) -> DriveBackend:
    """Resolve the storage backend from settings.

    Multi-tenant model: in drive mode each team connects its own Google
    account at team creation — no host-wide token is required to boot. An
    optional legacy host token (PH_GOOGLE_TOKEN_FILE) keeps single-organizer
    deployments working and holds the global registry.

    ``supabase`` keeps the structured tables in Postgres (fast, no Drive
    round-trip) and delegates uploads to Drive/local. ``auto`` prefers the
    configured Supabase project, then a host Drive token, then explicit local
    development storage.
    """
    mode = settings.storage_mode.strip().lower()

    if mode == "supabase":
        return SupabaseBackend(settings, files_backend=_files_backend(settings))

    if mode == "drive":
        return GoogleDriveBackend(settings)

    if mode == "local":
        if not settings.allow_local_storage:
            raise RuntimeError(
                "PH_STORAGE_MODE=local requires PH_ALLOW_LOCAL_STORAGE=true. "
                "Local storage is for development only."
            )
        return LocalDriveBackend(settings.local_data_dir)

    if mode == "auto":
        if settings.supabase_configured:
            return SupabaseBackend(settings, files_backend=_files_backend(settings))
        if GoogleDriveBackend(settings).token_file_exists():
            return GoogleDriveBackend(settings)
        if settings.allow_local_storage:
            return LocalDriveBackend(settings.local_data_dir)
        raise RuntimeError(
            "No storage backend is configured.\n"
            "  1. Set PH_SUPABASE_URL and PH_SUPABASE_SERVICE_KEY for Supabase data, or\n"
            "  2. Set PH_STORAGE_MODE=drive (multi-tenant: teams connect their own Google accounts), or\n"
            "  3. Authorize a host account via Settings (PH_GOOGLE_CLIENT_ID / PH_GOOGLE_CLIENT_SECRET), or\n"
            "  4. Explicitly set PH_STORAGE_MODE=local AND PH_ALLOW_LOCAL_STORAGE=true for development."
        )

    raise RuntimeError(
        f"Unknown PH_STORAGE_MODE: {settings.storage_mode!r} (expected auto|supabase|drive|local)"
    )
