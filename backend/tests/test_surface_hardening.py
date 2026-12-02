from __future__ import annotations

"""Public-surface hardening: security headers, docs exposure, and the
information disclosed by unauthenticated status endpoints.

No network calls — every app instance uses the local storage backend.
"""

from fastapi.testclient import TestClient

from app.main import create_app
from conftest import auth_headers, make_settings, register


# --------------------------------------------------------------------------- #
# Security headers
# --------------------------------------------------------------------------- #

def test_security_headers_on_json_response(client):
    response = client.get("/api/health")

    assert response.status_code == 200
    assert response.headers["x-content-type-options"] == "nosniff"
    assert response.headers["x-frame-options"] == "DENY"
    assert response.headers["referrer-policy"] == "strict-origin-when-cross-origin"
    assert (
        response.headers["permissions-policy"]
        == "camera=(), microphone=(), geolocation=()"
    )
    assert (
        response.headers["content-security-policy"]
        == "default-src 'none'; frame-ancestors 'none'; base-uri 'none'"
    )
    # Plain HTTP must not advertise HSTS.
    assert "strict-transport-security" not in response.headers


def test_hsts_added_for_forwarded_https(client):
    response = client.get("/api/health", headers={"X-Forwarded-Proto": "https"})

    assert response.status_code == 200
    assert (
        response.headers["strict-transport-security"]
        == "max-age=31536000; includeSubDomains"
    )


def test_hsts_not_added_for_forwarded_http(client):
    response = client.get("/api/health", headers={"X-Forwarded-Proto": "http"})

    assert "strict-transport-security" not in response.headers


def test_hsts_added_for_direct_https(tmp_path):
    app = create_app(make_settings(tmp_path))
    with TestClient(app, base_url="https://testserver") as client:
        response = client.get("/api/health")

    assert (
        response.headers["strict-transport-security"]
        == "max-age=31536000; includeSubDomains"
    )


def test_logs_page_skips_csp_but_keeps_other_headers(tmp_path):
    app = create_app(make_settings(tmp_path, log_viewer=True))
    with TestClient(app) as client:
        page = client.get("/logs")
        assert page.status_code == 200
        # Inline <script>/<style> would be blocked by the API CSP.
        assert "content-security-policy" not in page.headers
        assert page.headers["x-content-type-options"] == "nosniff"
        assert page.headers["x-frame-options"] == "DENY"

        # The JSON log feed is not the HTML page and stays hardened.
        feed = client.get("/api/logs")
        assert feed.status_code == 200
        assert "content-security-policy" in feed.headers


def test_cors_preflight_still_succeeds(client):
    response = client.options(
        "/api/health",
        headers={
            "Origin": "http://localhost:5173",
            "Access-Control-Request-Method": "GET",
        },
    )

    assert response.status_code == 200
    assert response.headers["access-control-allow-origin"] == "http://localhost:5173"
    # The security layer wraps CORS, so preflight responses carry the headers too.
    assert response.headers["x-content-type-options"] == "nosniff"


# --------------------------------------------------------------------------- #
# API docs are opt-in
# --------------------------------------------------------------------------- #

def test_api_docs_hidden_by_default(client):
    assert client.get("/openapi.json").status_code == 404
    assert client.get("/docs").status_code == 404
    assert client.get("/redoc").status_code == 404


def test_api_docs_available_when_explicitly_enabled(tmp_path):
    app = create_app(make_settings(tmp_path, expose_api_docs=True))
    with TestClient(app) as client:
        schema = client.get("/openapi.json")
        assert schema.status_code == 200
        assert "openapi" in schema.json()
        assert client.get("/docs").status_code == 200


# --------------------------------------------------------------------------- #
# Health + authenticated status endpoints
# --------------------------------------------------------------------------- #

def test_health_discloses_only_status(client):
    assert client.get("/api/health").json() == {"status": "ok"}


def test_sync_status_requires_authentication(client):
    assert client.get("/api/sync/status").status_code == 401


def test_drive_status_requires_authentication(client):
    assert client.get("/api/drive/status").status_code == 401


def test_sync_status_returns_payload_for_signed_in_user(tmp_path):
    # SMTP explicitly off: registration stays in dev mode (returns a code)
    # instead of attempting a real email, so the test never touches the network.
    app = create_app(make_settings(tmp_path, smtp_host="", smtp_username="", smtp_password=""))
    with TestClient(app) as client:
        owner = register(client, "sync@test.dev")

        response = client.get("/api/sync/status", headers=auth_headers(owner["token"]))

    assert response.status_code == 200
    body = response.json()
    assert set(body) == {"server_time", "storage_mode", "note"}
    assert body["storage_mode"] == "local"


def test_drive_status_returns_payload_for_signed_in_user(tmp_path):
    app = create_app(make_settings(tmp_path, smtp_host="", smtp_username="", smtp_password=""))
    with TestClient(app) as client:
        owner = register(client, "drive@test.dev")

        response = client.get("/api/drive/status", headers=auth_headers(owner["token"]))

    assert response.status_code == 200
    body = response.json()
    assert body["storage_mode"] == "local"
    assert "drive_configured" in body


# --------------------------------------------------------------------------- #
# Setup status disclosure
# --------------------------------------------------------------------------- #

def test_setup_status_is_minimal_when_nothing_needs_setup(client):
    body = client.get("/api/setup/status").json()

    assert body == {"needs_setup": False, "storage_mode": "local"}
    assert "redirect_uri" not in body
    assert "client_configured" not in body
    assert "authorized" not in body


def test_setup_status_hides_configuration_in_drive_mode(tmp_path):
    app = create_app(
        make_settings(
            tmp_path,
            storage_mode="drive",
            google_client_id="id.apps.googleusercontent.com",
            google_client_secret="GOCSPX-secret",
        )
    )
    with TestClient(app) as client:
        body = client.get("/api/setup/status").json()

    assert body == {"needs_setup": False, "storage_mode": "drive"}
    assert "redirect_uri" not in body
    assert "client_configured" not in body
    assert "authorized" not in body
