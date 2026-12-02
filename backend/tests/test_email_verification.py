from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient

from app.main import create_app
from app.routers import auth as auth_router
from app.security import hash_invite_code
from app.services.csvstore import now_iso, parse_csv
from conftest import DEFAULT_PASSWORD, auth_headers, make_settings, register


def _register_raw(client, email: str, name: str = "Vera Verify"):
    return client.post(
        "/api/auth/register",
        json={"name": name, "email": email, "password": DEFAULT_PASSWORD},
    )


def _verification_rows(client) -> list[dict]:
    path = Path(client.app.state.settings.local_data_dir) / "TeamData" / "email_verifications.csv"
    return parse_csv("email_verifications", path.read_text("utf-8"))


def _user_rows(client) -> list[dict]:
    path = Path(client.app.state.settings.local_data_dir) / "TeamData" / "users.csv"
    return parse_csv("users", path.read_text("utf-8"))


def _login(client, email: str):
    return client.post("/api/auth/login", json={"email": email, "password": DEFAULT_PASSWORD})


def test_register_requires_verification_and_stores_hashed_code(client):
    response = _register_raw(client, "vera@test.dev")
    assert response.status_code == 201, response.text
    body = response.json()
    assert body["verification_required"] is True
    # No session is issued until the address is verified.
    assert "token" not in body
    assert "user" not in body
    assert len(body["dev_code"]) == 6 and body["dev_code"].isdigit()

    user = next(row for row in _user_rows(client) if row["email"] == "vera@test.dev")
    assert user["email_verified"] == "0"

    settings = client.app.state.settings
    rows = [r for r in _verification_rows(client) if r["email"] == "vera@test.dev"]
    assert len(rows) == 1
    row = rows[0]
    assert row["purpose"] == "signup"
    assert row["used"] == "0"
    assert row["user_id"] == user["user_id"]
    assert row["expires_at"] > now_iso()
    assert row["token_hash"] != body["dev_code"]
    assert row["token_hash"] == hash_invite_code(body["dev_code"], settings.secret_key)


def test_login_blocked_until_email_verified(client):
    body = _register_raw(client, "pending@test.dev").json()
    blocked = _login(client, "pending@test.dev")
    assert blocked.status_code == 403
    assert blocked.json()["detail"] == "Email not verified"

    verified = client.post(
        "/api/auth/verify-email",
        json={"email": "pending@test.dev", "code": body["dev_code"]},
    )
    assert verified.status_code == 200, verified.text
    verified_body = verified.json()
    assert verified_body["user"]["email_verified"] == "1"
    assert verified_body["token"]
    assert client.get(
        "/api/auth/me", headers=auth_headers(verified_body["token"])
    ).status_code == 200

    assert _login(client, "pending@test.dev").status_code == 200


def test_verify_email_rejects_wrong_code_and_reuse(client):
    body = _register_raw(client, "codes@test.dev").json()
    code = body["dev_code"]
    wrong = ("1" if code[0] != "1" else "2") + code[1:]
    bad = client.post("/api/auth/verify-email", json={"email": "codes@test.dev", "code": wrong})
    assert bad.status_code == 400

    ok = client.post("/api/auth/verify-email", json={"email": "codes@test.dev", "code": code})
    assert ok.status_code == 200

    reused = client.post("/api/auth/verify-email", json={"email": "codes@test.dev", "code": code})
    assert reused.status_code == 400


def test_resend_invalidates_previous_code_and_issues_new_one(client, monkeypatch):
    body = _register_raw(client, "resend@test.dev").json()
    old_code = body["dev_code"]
    new_code = "424242" if old_code != "424242" else "535353"
    monkeypatch.setattr(auth_router, "_new_verification_code", lambda: new_code)

    resend = client.post("/api/auth/resend-verification", json={"email": "resend@test.dev"})
    assert resend.status_code == 200, resend.text
    assert resend.json()["verification_required"] is True
    assert resend.json()["dev_code"] == new_code

    stale = client.post("/api/auth/verify-email", json={"email": "resend@test.dev", "code": old_code})
    assert stale.status_code == 400
    fresh = client.post("/api/auth/verify-email", json={"email": "resend@test.dev", "code": new_code})
    assert fresh.status_code == 200


def test_resend_is_rate_limited(client):
    _register_raw(client, "ratelimit@test.dev")
    first = client.post("/api/auth/resend-verification", json={"email": "ratelimit@test.dev"})
    assert first.status_code == 200
    second = client.post("/api/auth/resend-verification", json={"email": "ratelimit@test.dev"})
    assert second.status_code == 429


def test_legacy_user_without_email_verified_can_log_in(client):
    register(client, "legacy@test.dev")

    def clear_flag(rows: list[dict]) -> list[dict]:
        for row in rows:
            if row.get("email") == "legacy@test.dev":
                row["email_verified"] = ""
        return rows

    client.portal.call(client.app.state.db.mutate, "users", clear_flag)
    assert _login(client, "legacy@test.dev").status_code == 200


def test_allow_unverified_login_setting(tmp_path):
    app = create_app(make_settings(tmp_path, allow_unverified_login=True))
    with TestClient(app) as client:
        _register_raw(client, "lenient@test.dev")
        assert _login(client, "lenient@test.dev").status_code == 200
