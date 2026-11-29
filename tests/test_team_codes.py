from __future__ import annotations

import asyncio
import re

from conftest import auth_headers, register
from app.security import hash_invite_code


def _create_code(client, team) -> str:
    response = client.post(
        f"/api/teams/{team['team_id']}/team-code", headers=team["headers"]
    )
    assert response.status_code == 201, response.text
    return response.json()["code"]


def _invitations(client) -> list[dict]:
    return asyncio.run(client.app.state.db.query("invitations"))


def _code_row(client, team_id: str) -> dict:
    rows = [
        row for row in _invitations(client)
        if row.get("team_id") == team_id and row.get("code_kind") == "team_code"
    ]
    assert len(rows) == 1, rows
    return rows[0]


def test_team_code_is_eight_uppercase_chars_and_stored_hashed(client, team):
    code = _create_code(client, team)

    assert re.fullmatch(r"[A-Z0-9]{8}", code), code
    row = _code_row(client, team["team_id"])
    assert row["status"] == "pending"
    assert row["email"] == "*"
    assert row["expires_at"] == ""
    assert len(row["token_hash"]) == 64
    assert row["token_hash"] != code
    assert row["token_hash"] == hash_invite_code(
        code, client.app.state.settings.secret_key
    )


def test_team_code_validation_normalizes_case_and_separator(client, team):
    code = _create_code(client, team)
    for variant in (code.lower(), f"{code[:4]}-{code[4:]}", f"  {code.lower()}  "):
        response = client.get("/api/invitations/validate", params={"token": variant})
        assert response.status_code == 200, response.text
        result = response.json()
        assert result["kind"] == "team_code"
        assert result["reusable"] is True
        assert result["email"] == "*"
        assert result["role"] == "member"


def test_team_code_is_reusable_and_never_consumed(client, team):
    code = _create_code(client, team)
    original_hash = _code_row(client, team["team_id"])["token_hash"]

    first = register(client, "code-one@test.dev", "Code One", invite_token=code.lower())
    second = register(
        client, "code-two@test.dev", "Code Two",
        invite_token=f"{code[:4]}-{code[4:]}",
    )
    for user in (first["user"], second["user"]):
        assert user["team_id"] == team["team_id"]
        assert user["role"] == "member"

    row = _code_row(client, team["team_id"])
    assert row["status"] == "pending"
    assert row["token_hash"] == original_hash
    assert client.get(
        "/api/invitations/validate", params={"token": code}
    ).status_code == 200


def test_team_code_works_for_existing_account_without_granting_privilege(client, team):
    code = _create_code(client, team)
    existing = register(client, "code-existing@test.dev", "Code Existing")
    headers = auth_headers(existing["token"])

    response = client.post(
        "/api/auth/invitations/accept",
        json={"invite_token": code.lower()},
        headers=headers,
    )
    assert response.status_code == 200, response.text
    me = client.get("/api/auth/me", headers=headers).json()
    assert me["user"]["team_id"] == team["team_id"]
    assert me["user"]["role"] == "member"

    forbidden = client.post(
        f"/api/teams/{team['team_id']}/invitations",
        json={"email": "not-allowed@test.dev"},
        headers=headers,
    )
    assert forbidden.status_code == 403

    joined = register(
        client, "code-registered@test.dev", "Code Registered", invite_token=code
    )
    assert joined["user"]["role"] == "member"


def test_wrong_and_revoked_team_codes_are_rejected(client, team):
    code = _create_code(client, team)
    wrong = "AAAAAAAA" if code != "AAAAAAAA" else "BBBBBBBB"

    assert client.get(
        "/api/invitations/validate", params={"token": wrong}
    ).status_code == 400
    bad_register = client.post(
        "/api/auth/register",
        json={
            "name": "Wrong Code", "email": "wrong-code@test.dev",
            "password": "sup3rsecret-pass", "invite_token": wrong,
        },
    )
    assert bad_register.status_code == 400

    revoked = client.post(
        f"/api/teams/{team['team_id']}/team-code/revoke", headers=team["headers"]
    )
    assert revoked.status_code == 200, revoked.text
    assert _code_row(client, team["team_id"])["status"] == "revoked"
    assert client.get(
        "/api/invitations/validate", params={"token": code}
    ).status_code == 400
    after_revoke = client.post(
        "/api/auth/register",
        json={
            "name": "Revoked Code", "email": "revoked-code@test.dev",
            "password": "sup3rsecret-pass", "invite_token": code,
        },
    )
    assert after_revoke.status_code == 400


def test_legacy_invite_remains_single_use_and_email_bound(client, team):
    invite = client.post(
        f"/api/teams/{team['team_id']}/invitations",
        json={"email": "legacy-code@test.dev"},
        headers=team["headers"],
    ).json()
    token = invite["token"]

    mismatch = client.post(
        "/api/auth/register",
        json={
            "name": "Mismatch", "email": "not-legacy@test.dev",
            "password": "sup3rsecret-pass", "invite_token": token,
        },
    )
    assert mismatch.status_code == 400

    joined = register(
        client, "legacy-code@test.dev", "Legacy", invite_token=token
    )
    assert joined["user"]["team_id"] == team["team_id"]

    replay = client.post(
        "/api/auth/register",
        json={
            "name": "Replay", "email": "legacy-replay@test.dev",
            "password": "sup3rsecret-pass", "invite_token": token,
        },
    )
    assert replay.status_code == 400
    assert client.get(
        "/api/invitations/validate", params={"token": token}
    ).status_code == 400
    rows = [row for row in _invitations(client) if row.get("invitation_id") == invite["invitation_id"]]
    assert rows[0]["status"] == "accepted"
    assert rows[0]["code_kind"] == ""
