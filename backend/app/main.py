from __future__ import annotations

import asyncio
import logging
from contextlib import asynccontextmanager
from uuid import uuid4

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import HTMLResponse, JSONResponse

from app import logbuffer
from app.config import PROJECT_ROOT, Settings
from app.routers import (
    activity as activity_router,
    archive as archive_router,
    attachments as attachments_router,
    auth as auth_router,
    dashboard as dashboard_router,
    deployments as deployments_router,
    setup as setup_router,
    departments as departments_router,
    sync as sync_router,
    events as events_router,
    export as export_router,
    gigs as gigs_router,
    handovers as handovers_router,
    notifications as notifications_router,
    projects as projects_router,
    tasks as tasks_router,
    teams as teams_router,
)
from app.services.csvstore import (
    ConflictError,
    CsvStore,
    NotFoundError,
    StoreError,
    TeamArchivedError,
    ValidationError,
)
from app.services.drive.base import DriveAuthError, DriveError, DriveTransientError
from app.services.drive.factory import create_drive_backend
from app.services.drive_share import sync_resource_sharing

logger = logging.getLogger("projecthandoff")
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")


def _error(status: int, detail: str) -> JSONResponse:
    return JSONResponse(status_code=status, content={"detail": detail})


def create_app(settings: Settings | None = None, backend=None, persistent_cache_path=None) -> FastAPI:
    # Only the real, module-level app (uvicorn --factory) opts into the disk
    # read cache; tests and callers passing an explicit settings/backend stay
    # isolated and never read a developer's cached production data.
    use_default_cache = settings is None and backend is None
    settings = settings or Settings()
    if settings.log_viewer:
        logbuffer.install()
    # First-run wizard: restore client credentials entered through the UI.
    from app.routers.setup import load_stored_client

    load_stored_client(settings)

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        try:
            await app.state.db.init()
            await app.state.db.backfill_membership_data()
            await app.state.db.backfill_project_scope_data()
            # Team Drive folder mappings are authoritative in the app's data
            # store (Supabase/Drive), not in a Drive-side registry file. Without
            # this, a restart loses every anchor and uploads land outside the
            # team's folder.
            try:
                for team in await app.state.db.query("teams"):
                    folder_id = team.get("drive_folder_id", "")
                    if folder_id:
                        await app.state.backend.set_team_root(team["team_id"], folder_id)
            except Exception as exc:  # noqa: BLE001 — never block startup
                logger.warning("Team Drive folder mapping restore skipped: %s", exc)
            if app.state.backend.mode == "drive":
                await sync_resource_sharing(app.state.db)
            logger.info("Storage initialized (mode=%s)", app.state.backend.mode)
            if app.state.backend.mode == "local":
                logger.warning(
                    "*** LOCAL DEVELOPMENT MODE *** Data is stored in plain files on this "
                    "machine, NOT in Google Drive or Supabase. Set PH_STORAGE_MODE=drive or "
                    "configure PH_SUPABASE_URL / PH_SUPABASE_SERVICE_KEY for production use."
                )
        except Exception as exc:  # app still starts; endpoints report 5xx
            logger.error("Storage initialization failed: %s", exc)

        # Warm the read cache + the Drive session in the background so the
        # first page loads instantly after a restart instead of queueing an
        # OAuth refresh plus a serialized Drive round-trip per table.
        async def _warm() -> None:
            backend = app.state.backend
            from app.services.drive.google_drive import GoogleDriveBackend

            if isinstance(backend, GoogleDriveBackend) and backend.token_file_exists():
                try:
                    # Force the credential refresh + service build now, once,
                    # instead of inside the first user request (~11s freeze).
                    await backend._host.call(lambda svc: svc.about().get(fields="user").execute())
                    logger.info("Drive host session ready")
                except Exception as exc:  # noqa: BLE001 — warming is best effort
                    logger.warning("Drive warm-up skipped: %s", exc)
            try:
                count = await app.state.db.warm_cache()
                logger.info("Read cache warmed (%s tables)", count)
            except Exception as exc:  # noqa: BLE001 — warming is best effort
                logger.warning("Read cache warm-up skipped: %s", exc)

        warm_task = asyncio.create_task(_warm())

        yield

        warm_task.cancel()

    # API docs expose the entire route surface and are an information-
    # disclosure risk on a public deployment, so they are opt-in
    # (PH_EXPOSE_API_DOCS). The app starts and serves normally without them.
    docs_enabled = settings.expose_api_docs
    app = FastAPI(
        title="ProjectHandoff API",
        description="Team coordination with structured responsibility handovers. "
        "Google Drive CSV files are the single source of truth.",
        version="1.0.0",
        openapi_url="/openapi.json" if docs_enabled else None,
        docs_url="/docs" if docs_enabled else None,
        redoc_url="/redoc" if docs_enabled else None,
        lifespan=lifespan,
    )

    if backend is None:
        backend = create_drive_backend(settings)
    if persistent_cache_path is None and use_default_cache and getattr(backend, "mode", "") in {
        "drive",
        "supabase",
    }:
        # Key the cache by storage backend: switching Supabase ↔ Drive ↔ local
        # must never serve rows cached from a different dataset.
        persistent_cache_path = (
            PROJECT_ROOT / ".cache" / f"read_cache-{getattr(backend, 'mode', 'unknown')}.json"
        )
    db = CsvStore(
        backend,
        backup_retention=settings.backup_retention,
        persistent_cache_path=persistent_cache_path,
    )
    app.state.settings = settings
    app.state.backend = backend
    app.state.db = db

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    # ------------------------------------------------------------------ #
    # Security headers                                                    #
    # ------------------------------------------------------------------ #
    # Registered after CORS so it wraps that middleware: the headers land on
    # every response, CORS preflight included, without altering the preflight
    # itself.
    _BASE_SECURITY_HEADERS = {
        "X-Content-Type-Options": "nosniff",
        "X-Frame-Options": "DENY",
        "Referrer-Policy": "strict-origin-when-cross-origin",
        "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    }
    # The /logs page is self-contained and ships inline <script>/<style>, so a
    # strict `default-src 'none'` would break it; it is loopback-only anyway.
    _API_CSP = "default-src 'none'; frame-ancestors 'none'; base-uri 'none'"
    _HSTS = "max-age=31536000; includeSubDomains"

    @app.middleware("http")
    async def _security_headers(request: Request, call_next):
        response = await call_next(request)
        for name, value in _BASE_SECURITY_HEADERS.items():
            response.headers[name] = value
        if not request.url.path.startswith("/logs"):
            response.headers["Content-Security-Policy"] = _API_CSP
        if request.url.path.startswith("/api/auth/"):
            # Auth responses carry tokens/verification decisions; never cache.
            response.headers["Cache-Control"] = "no-store"
        # Direct TLS, or a reverse proxy that terminated it upstream.
        forwarded = request.headers.get("x-forwarded-proto", "")
        scheme = (forwarded.split(",")[0].strip() or request.url.scheme).lower()
        if scheme == "https":
            response.headers["Strict-Transport-Security"] = _HSTS
        return response

    # ------------------------------------------------------------------ #
    # Consistent error responses                                          #
    # ------------------------------------------------------------------ #

    @app.exception_handler(NotFoundError)
    async def _not_found(_req: Request, exc: NotFoundError) -> JSONResponse:
        return _error(404, str(exc))

    @app.exception_handler(ConflictError)
    async def _conflict(_req: Request, exc: ConflictError) -> JSONResponse:
        return _error(409, str(exc))

    @app.exception_handler(ValidationError)
    async def _invalid(_req: Request, exc: ValidationError) -> JSONResponse:
        return _error(400, str(exc))

    @app.exception_handler(TeamArchivedError)
    async def _archived(_req: Request, exc: TeamArchivedError) -> JSONResponse:
        return _error(409, str(exc))

    @app.exception_handler(StoreError)
    async def _store(_req: Request, exc: StoreError) -> JSONResponse:
        return _error(500, f"Storage error: {exc}")

    @app.exception_handler(DriveAuthError)
    async def _drive_auth(_req: Request, exc: DriveAuthError) -> JSONResponse:
        return _error(503, str(exc))

    @app.exception_handler(DriveTransientError)
    async def _drive_transient(_req: Request, exc: DriveTransientError) -> JSONResponse:
        return _error(503, str(exc))

    @app.exception_handler(DriveError)
    async def _drive(_req: Request, exc: DriveError) -> JSONResponse:
        return _error(502, str(exc))

    @app.exception_handler(RequestValidationError)
    async def _validation(_req: Request, exc: RequestValidationError) -> JSONResponse:
        first = exc.errors()[0] if exc.errors() else {}
        location = ".".join(str(p) for p in first.get("loc", [])[1:]) or "body"
        return JSONResponse(
            status_code=422,
            content={"detail": f"Invalid {location}: {first.get('msg', 'validation failed')}"},
        )

    @app.exception_handler(Exception)
    async def _unhandled(request: Request, exc: Exception) -> JSONResponse:
        error_id = uuid4().hex[:12]
        logger.exception(
            "Unhandled %s on %s %s [error_id=%s]",
            type(exc).__name__, request.method, request.url.path, error_id,
        )
        detail = f"{type(exc).__name__}: {exc}".strip() or "Unexpected server error"
        return JSONResponse(
            status_code=500,
            content={"detail": detail, "error_id": error_id},
        )

    # ------------------------------------------------------------------ #
    # Routers                                                             #
    # ------------------------------------------------------------------ #

    app.include_router(auth_router.router)
    app.include_router(teams_router.router)
    app.include_router(teams_router.invitations_router)
    app.include_router(teams_router.credits_router)
    app.include_router(departments_router.router)
    app.include_router(projects_router.router)
    app.include_router(tasks_router.router)
    app.include_router(tasks_router.comments_router)
    app.include_router(gigs_router.router)
    app.include_router(handovers_router.router)
    app.include_router(notifications_router.router)
    app.include_router(events_router.router)
    app.include_router(events_router.departments_router)
    app.include_router(export_router.router)
    app.include_router(attachments_router.router)
    app.include_router(activity_router.router)
    app.include_router(archive_router.router)
    app.include_router(dashboard_router.router)
    app.include_router(deployments_router.router)
    app.include_router(sync_router.router)
    app.include_router(setup_router.router)

    @app.get("/api/health", tags=["health"])
    async def health() -> dict:
        # Public liveness probe: reveal nothing about the deployment.
        return {"status": "ok"}

    # ------------------------------------------------------------------ #
    # Live log viewer (opt-in, loopback only)                             #
    # ------------------------------------------------------------------ #
    _loopback_hosts = {"127.0.0.1", "::1", "localhost", "testclient"}

    def _logs_allowed(request: Request) -> bool:
        if not settings.log_viewer:
            return False
        host = request.client.host if request.client else ""
        return host in _loopback_hosts

    @app.get("/logs", include_in_schema=False)
    async def logs_page(request: Request) -> HTMLResponse:
        if not _logs_allowed(request):
            raise HTTPException(status_code=404, detail="Not found")
        return HTMLResponse(logbuffer.LOG_VIEWER_HTML)

    @app.get("/api/logs", include_in_schema=False)
    async def logs_json(request: Request, after: int = 0) -> dict:
        if not _logs_allowed(request):
            raise HTTPException(status_code=404, detail="Not found")
        lines, last = logbuffer.LOG_BUFFER.since(max(0, after))
        return {"lines": lines, "next": last}

    return app


app = create_app()
