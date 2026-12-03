from __future__ import annotations

from functools import cached_property
from pathlib import Path

from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

# Project root — anchors cwd-relative defaults so the app behaves the same
# no matter which directory uvicorn is launched from.
PROJECT_ROOT = Path(__file__).resolve().parent.parent.parent


class Settings(BaseSettings):
    """Application settings, loaded from environment variables prefixed with PH_.

    Also reads the project's .env (or backend/../.env when run from backend/).
    """

    model_config = SettingsConfigDict(
        env_prefix="PH_",
        env_file=(".env", "../.env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    # Security
    secret_key: str = "dev-insecure-secret-change-me"
    token_ttl_hours: int = 168

    # Storage: auto | drive | local | supabase
    storage_mode: str = "auto"
    allow_local_storage: bool = False
    local_data_dir: str = str(PROJECT_ROOT / "data")

    @field_validator("local_data_dir", mode="before")
    @classmethod
    def _default_local_data_dir(cls, value: object) -> str:
        """An empty PH_LOCAL_DATA_DIR must mean the default, not the cwd.

        pydantic passes "" through, and Path("").resolve() is the process cwd —
        which made the backend and scripts stage files in different folders.
        """
        text = str(value).strip() if value is not None else ""
        return text or str(PROJECT_ROOT / "data")

    # Supabase (Postgres) — structured tables live here when enabled.
    # File uploads still use Google Drive via the team's connected account.
    supabase_url: str = ""
    supabase_service_key: str = ""
    supabase_files_table: str = "ph_files"

    # Google OAuth (organizer account authorizes the backend)
    google_client_id: str = ""
    google_client_secret: str = ""
    # Optional separate OAuth client for "Sign in with Google" (ID-token flow).
    # When empty, the Drive client above is reused. Only the client ID is
    # needed for ID-token verification; no secret is sent to the browser.
    google_signin_client_id: str = ""
    google_oauth_redirect_uri: str = "http://localhost:8000/api/drive/oauth/callback"
    google_token_file: str = str(PROJECT_ROOT / ".tokens" / "token.json")

    # Google Drive layout
    drive_root_folder_id: str = ""
    drive_root_folder_name: str = "ProjectHandoff"
    # Hard ceiling for one Drive HTTP call — a stalled connection must never
    # hold the backend's I/O queue (and the whole app) hostage. Normal calls
    # here take 0.5–3 s, so 15 s is already very generous.
    drive_timeout_seconds: int = 15

    # Uploads
    max_upload_mb: int = 10
    allowed_extensions: str = "pdf,doc,docx,xls,xlsx,ppt,pptx,csv,txt,md,png,jpg,jpeg,gif,webp,zip"

    # CORS / URLs
    cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173"
    frontend_url: str = "http://localhost:5173"

    # Email verification + transactional mail (SMTP).
    # Leave the host empty in development: verification codes are logged and
    # returned in dev responses instead of being emailed.
    smtp_host: str = ""
    smtp_port: int = 587
    smtp_username: str = ""
    smtp_password: str = ""
    smtp_from: str = "ProjectHandoff <no-reply@projecthandoff.local>"
    smtp_use_tls: bool = True
    allow_unverified_login: bool = False

    # Live backend log viewer at /logs (loopback-only, opt-in). Useful when the
    # server runs in a background terminal, container, or another pane.
    log_viewer: bool = False

    # Interactive API docs (/docs, /redoc, /openapi.json). Off by default: the
    # schema describes the whole surface and is an information-disclosure
    # surface on a public deployment. Enable only for trusted environments.
    expose_api_docs: bool = False

    # Backups
    backup_retention: int = 20

    # Deployment history (written by the host's updater, outside the repo)
    deployments_file: str = ""
    deployments_repo_url: str = "https://github.com/jagratdevx/projecthandoff"

    @property
    def max_upload_bytes(self) -> int:
        return self.max_upload_mb * 1024 * 1024

    @cached_property
    def allowed_ext_set(self) -> frozenset[str]:
        return frozenset(
            e.strip().lower().lstrip(".")
            for e in self.allowed_extensions.split(",")
            if e.strip()
        )

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]

    @property
    def drive_configured(self) -> bool:
        return bool(self.google_client_id and self.google_client_secret)

    @property
    def supabase_configured(self) -> bool:
        return bool(self.supabase_url.strip() and self.supabase_service_key.strip())

    @property
    def smtp_configured(self) -> bool:
        return bool(self.smtp_host.strip())

    @property
    def google_signin_id(self) -> str:
        """Audience for ID-token sign-in (separate client or the Drive one)."""
        return self.google_signin_client_id.strip() or self.google_client_id.strip()

    @property
    def team_oauth_redirect_uri(self) -> str:
        """Default OAuth redirect for per-team connections.

        Derived from the host redirect URI so an operator who deployed behind
        a custom domain only configures one URI in .env. The Google console
        registration for team owners points at the teams callback.
        """
        uri = self.google_oauth_redirect_uri.rstrip("/")
        if uri.endswith("/api/drive/oauth/callback"):
            return uri[: -len("/api/drive/oauth/callback")] + "/api/teams/drive/oauth/callback"
        return self.google_oauth_redirect_uri
