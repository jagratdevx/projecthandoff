from __future__ import annotations

import time

import pytest
from fastapi.testclient import TestClient

from app import auth_google
from app.main import create_app
from app.routers import auth as auth_router
from conftest import DEFAULT_PASSWORD, auth_headers, make_settings


class _FakeResponse:
    def __init__(self, payload: dict, status_code: int = 200) -> None:
        self._payload = payload
        self.status_code = status_code

    def json(self) -> dict:
        return self._payload


def _claims(**overrides) -> dict:
    claims = {
        "aud": "test-client-id",
        "iss": "https://accounts.google.com",
        "email_verified": "true",
        "exp": str(int(time.time()) + 600),
        "nonce": "nonce-1",
        "email": "gina@test.dev",
        "sub": "google-sub-1",
        "name": "Gina Google",
    }
    claims.update(overrides)
    return claims


@pytest.fixture(autouse=True)
def _fresh_nonces():
    auth_google.reset_nonces()
    yield
    auth_google.reset_nonces()


# ----------------------------- token verification -----------------------------


def test_verify_google_token_accepts_valid_token(monkeypatch):
    monkeypatch.setattr(auth_google.httpx, "get", lambda *a, **k: _FakeResponse(_claims()))
    claims = auth_google.verify_google_token("id-token-value", "nonce-1", "test-client-id")
    assert claims is not None
    assert claims["email"] == "gina@test.dev"


def test_verify_google_token_rejects_wrong_audience(monkeypatch):
    monkeypatch.setattr(
        auth_google.httpx, "get", lambda *a, **k: _FakeResponse(_claims(aud="someone-else"))
    )
    assert auth_google.verify_google_token("id-token-value", "nonce-1", "test-client-id") is None


def test_verify_google_token_rejects_reused_nonce(monkeypatch):
    monkeypatch.setattr(auth_google.httpx, "get", lambda *a, **k: _FakeResponse(_claims()))
    assert auth_google.verify_google_token("id-token-value", "nonce-1", "test-client-id") is not None
    # The same nonce cannot be replayed even with matching claims.
    assert auth_google.verify_google_token("id-token-value", "nonce-1", "test-client-id") is None


def test_verify_google_token_rejects_expired_and_unverified_email(monkeypatch):
    monkeypatch.setattr(
        auth_google.httpx, "get",
        lambda *a, **k: _FakeResponse(_claims(exp=str(int(time.time()) - 5))),
    )
    assert auth_google.verify_google_token("id-token-value", "nonce-1", "test-client-id") is None

    monkeypatch.setattr(
        auth_google.httpx, "get",
        lambda *a, **k: _FakeResponse(_claims(email_verified="false", nonce="nonce-2")),
    )
    assert auth_google.verify_google_token("id-token-value", "nonce-2", "test-client-id") is None


# ----------------------------- endpoints -----------------------------


def test_google_sign_in_provisions_new_user(client, monkeypatch):
    monkeypatch.setattr(
        auth_router, "verify_google_token",
        lambda id_token, nonce, client_id: _claims(),
    )
    response = client.post("/api/auth/google", json={"id_token": "g" * 40, "nonce": "nonce-1"})
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["user"]["email"] == "gina@test.dev"
    assert body["user"]["name"] == "Gina Google"
    assert body["user"]["role"] == "member"
    assert body["user"]["team_id"] == ""
    assert body["user"]["status"] == "active"
    assert body["user"]["email_verified"] == "1"
    assert body["token"]

    me = client.get("/api/auth/me", headers=auth_headers(body["token"]))
    assert me.status_code == 200
    assert me.json()["user"]["user_id"] == body["user"]["user_id"]


def test_google_sign_in_rejects_unverified_token(client, monkeypatch):
    monkeypatch.setattr(auth_router, "verify_google_token", lambda *args: None)
    response = client.post("/api/auth/google", json={"id_token": "g" * 40, "nonce": "nonce-1"})
    assert response.status_code == 401
    assert response.json()["detail"]


def test_google_sign_in_verifies_existing_password_account(client, monkeypatch):
    registered = client.post(
        "/api/auth/register",
        json={"name": "Gina", "email": "gina@test.dev", "password": DEFAULT_PASSWORD},
    )
    assert registered.status_code == 201
    registered_body = registered.json()
    assert registered_body["verification_required"] is True
    assert "token" not in registered_body
    blocked = client.post(
        "/api/auth/login", json={"email": "gina@test.dev", "password": DEFAULT_PASSWORD}
    )
    assert blocked.status_code == 403

    monkeypatch.setattr(auth_router, "verify_google_token", lambda *args: _claims())
    response = client.post("/api/auth/google", json={"id_token": "g" * 40, "nonce": "nonce-1"})
    assert response.status_code == 200, response.text
    assert response.json()["user"]["email_verified"] == "1"

    login = client.post(
        "/api/auth/login", json={"email": "gina@test.dev", "password": DEFAULT_PASSWORD}
    )
    assert login.status_code == 200


def test_google_config_disabled_without_client_id(client):
    response = client.get("/api/auth/google/config")
    assert response.status_code == 200
    assert response.json() == {"enabled": False, "client_id": ""}


def test_google_config_enabled_when_client_id_configured(tmp_path):
    app = create_app(make_settings(tmp_path, google_client_id="client-123"))
    with TestClient(app) as client:
        response = client.get("/api/auth/google/config")
        assert response.status_code == 200
        assert response.json() == {"enabled": True, "client_id": "client-123"}
