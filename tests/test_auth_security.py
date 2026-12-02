from __future__ import annotations

import asyncio
import time

import pytest

from conftest import DEFAULT_PASSWORD, auth_headers, register

from app.security import create_token
from app.services import ratelimit


@pytest.fixture(autouse=True)
def _reset_rate_limits():
    """Buckets live at module scope, so isolate every test."""
    ratelimit.reset()
    yield
    ratelimit.reset()


def _signup_unverified(client, email: str, password: str = DEFAULT_PASSWORD) -> tuple[dict, dict]:
    """Register without verifying and return (user row, register response)."""
    response = client.post(
        "/api/auth/register",
        json={"name": "Pending", "email": email, "password": password},
    )
    assert response.status_code == 201, response.text
    body = response.json()
    assert body["verification_required"] is True
    assert "token" not in body
    users = asyncio.run(client.app.state.db.query("users"))
    user = next(u for u in users if u.get("email") == email)
    return user, body


def _mint_token(client, user: dict) -> str:
    """Forge the session token a register response would have carried."""
    now = int(time.time())
    return create_token(
        {
            "sub": user["user_id"],
            "team": user.get("team_id", ""),
            "role": user.get("role", "member"),
            "iat": now,
            "exp": now + 3600,
        },
        client.app.state.settings.secret_key,
    )


# ---------------------------------------------------------------------------
# Email verification is enforced centrally in get_current_user
# ---------------------------------------------------------------------------

def test_unverified_account_token_is_rejected_everywhere(client):
    user, body = _signup_unverified(client, "pending@test.dev")
    token = _mint_token(client, user)
    headers = auth_headers(token)

    me = client.get("/api/auth/me", headers=headers)
    assert me.status_code == 403
    assert me.json()["detail"] == "Email not verified"

    # Another authenticated endpoint (a CSV export) is blocked by the same gate.
    export = client.get("/api/export/users", headers=headers)
    assert export.status_code == 403
    assert export.json()["detail"] == "Email not verified"


def test_verified_account_can_use_its_token(client):
    user, body = _signup_unverified(client, "verified@test.dev")
    verified = client.post(
        "/api/auth/verify-email",
        json={"email": "verified@test.dev", "code": body["dev_code"]},
    )
    assert verified.status_code == 200, verified.text
    assert verified.json()["user"]["email_verified"] == "1"

    me = client.get("/api/auth/me", headers=auth_headers(verified.json()["token"]))
    assert me.status_code == 200
    assert me.json()["user"]["email"] == "verified@test.dev"


# ---------------------------------------------------------------------------
# Registration never hands out a session and never reveals an existing account
# ---------------------------------------------------------------------------

def test_register_returns_no_token_until_verified(client):
    response = client.post(
        "/api/auth/register",
        json={"name": "New", "email": "newsignup@test.dev", "password": DEFAULT_PASSWORD},
    )
    assert response.status_code == 201
    body = response.json()
    assert body["verification_required"] is True
    assert "token" not in body
    assert "user" not in body
    # SMTP is off in tests, so the dev code is still echoed.
    assert body.get("dev_code")


def test_duplicate_unverified_registration_creates_no_second_account(client):
    user, first = _signup_unverified(client, "dup-unverified@test.dev", "original-pass-1")

    second = client.post(
        "/api/auth/register",
        json={"name": "Impostor", "email": "dup-unverified@test.dev", "password": "attacker-pass-2"},
    )
    assert second.status_code == 201
    assert set(second.json()) == set(first)
    assert second.json()["verification_required"] is True

    users = asyncio.run(client.app.state.db.query("users"))
    assert sum(1 for u in users if u.get("email") == "dup-unverified@test.dev") == 1

    # The duplicate signup re-issued a code but must not have replaced the
    # original credentials: only the first password works afterwards.
    verified = client.post(
        "/api/auth/verify-email",
        json={"email": "dup-unverified@test.dev", "code": second.json()["dev_code"]},
    )
    assert verified.status_code == 200, verified.text
    assert client.post(
        "/api/auth/login",
        json={"email": "dup-unverified@test.dev", "password": "original-pass-1"},
    ).status_code == 200
    assert client.post(
        "/api/auth/login",
        json={"email": "dup-unverified@test.dev", "password": "attacker-pass-2"},
    ).status_code == 401


def test_duplicate_verified_registration_has_the_same_shape(client):
    register(client, "dup-verified@test.dev")

    response = client.post(
        "/api/auth/register",
        json={"name": "Again", "email": "dup-verified@test.dev", "password": DEFAULT_PASSWORD},
    )
    assert response.status_code == 201
    assert response.json() == {"verification_required": True}

    users = asyncio.run(client.app.state.db.query("users"))
    assert sum(1 for u in users if u.get("email") == "dup-verified@test.dev") == 1


# ---------------------------------------------------------------------------
# Rate limiting
# ---------------------------------------------------------------------------

def test_login_rate_limited_after_five_failures(client):
    register(client, "brute@test.dev")

    for _ in range(5):
        response = client.post(
            "/api/auth/login", json={"email": "brute@test.dev", "password": "wrong-password-1"}
        )
        assert response.status_code == 401

    blocked = client.post(
        "/api/auth/login", json={"email": "brute@test.dev", "password": "wrong-password-1"}
    )
    assert blocked.status_code == 429
    assert blocked.json()["detail"].startswith("Too many sign-in attempts.")
    assert "Try again in" in blocked.json()["detail"]
    assert int(blocked.headers["Retry-After"]) > 0

    # Even the right password is refused while the bucket is full.
    assert client.post(
        "/api/auth/login", json={"email": "brute@test.dev", "password": DEFAULT_PASSWORD}
    ).status_code == 429


def test_successful_login_clears_failed_attempts(client):
    register(client, "reset@test.dev")

    for _ in range(4):
        assert client.post(
            "/api/auth/login", json={"email": "reset@test.dev", "password": "wrong-password-1"}
        ).status_code == 401

    assert client.post(
        "/api/auth/login", json={"email": "reset@test.dev", "password": DEFAULT_PASSWORD}
    ).status_code == 200

    # The bucket is empty again: five more failures are allowed before a 429.
    for _ in range(5):
        assert client.post(
            "/api/auth/login", json={"email": "reset@test.dev", "password": "wrong-password-1"}
        ).status_code == 401
    assert client.post(
        "/api/auth/login", json={"email": "reset@test.dev", "password": "wrong-password-1"}
    ).status_code == 429


def test_verify_email_rate_limited_after_five_wrong_codes(client):
    _user, body = _signup_unverified(client, "codes@test.dev")
    wrong = "000000" if body["dev_code"] != "000000" else "111111"

    for _ in range(5):
        response = client.post(
            "/api/auth/verify-email", json={"email": "codes@test.dev", "code": wrong}
        )
        assert response.status_code == 400

    blocked = client.post(
        "/api/auth/verify-email", json={"email": "codes@test.dev", "code": body["dev_code"]}
    )
    assert blocked.status_code == 429
    assert int(blocked.headers["Retry-After"]) > 0


def test_resend_verification_unknown_email_returns_200(client):
    response = client.post("/api/auth/resend-verification", json={"email": "ghost@test.dev"})
    assert response.status_code == 200
    assert response.json() == {"verification_required": True}


def test_resend_verification_capped_at_three_per_window(client):
    for _ in range(3):
        response = client.post(
            "/api/auth/resend-verification", json={"email": "ghost2@test.dev"}
        )
        assert response.status_code == 200

    blocked = client.post("/api/auth/resend-verification", json={"email": "ghost2@test.dev"})
    assert blocked.status_code == 429
    assert int(blocked.headers["Retry-After"]) > 0


def test_login_rate_limit_cannot_be_evaded_with_forwarded_for(client):
    """The bucket is per account; rotating X-Forwarded-For must not reset it.

    Uvicorn's proxy-header middleware trusts XFF from localhost, so an
    IP-keyed limiter is spoofable behind a tunnel. This pins the account-keyed
    behaviour.
    """
    email = "xff@test.dev"
    for index in range(5):
        response = client.post(
            "/api/auth/login",
            json={"email": email, "password": "wrong-password"},
            headers={"X-Forwarded-For": f"198.51.100.{index}"},
        )
        assert response.status_code == 401, response.text
    blocked = client.post(
        "/api/auth/login",
        json={"email": email, "password": "wrong-password"},
        headers={"X-Forwarded-For": "203.0.113.9"},
    )
    assert blocked.status_code == 429, blocked.text
    assert blocked.headers["Retry-After"]
