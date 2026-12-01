from __future__ import annotations

import asyncio

from conftest import auth_headers, invite_and_join, register
from app.services.notifications import notify


def _seed(client, team_id, user_id, title, kind="test"):
    return asyncio.run(
        notify(client.app.state.db, team_id, user_id, kind, title, body="Body", link="/x")
    )


def _notifications(client, token):
    response = client.get("/api/notifications", headers=auth_headers(token))
    assert response.status_code == 200, response.text
    return response.json()


def _create_department(client, team, name):
    response = client.post(
        f"/api/teams/{team['team_id']}/departments",
        json={"name": name, "description": ""},
        headers=team["headers"],
    )
    assert response.status_code == 201, response.text
    return response.json()


def _add_department_member(client, team, department_id, user_id, role="volunteer"):
    response = client.post(
        f"/api/teams/{team['team_id']}/departments/{department_id}/members",
        json={"user_id": user_id, "role": role},
        headers=team["headers"],
    )
    assert response.status_code == 201, response.text
    return response.json()


def test_notifications_require_a_team(client):
    outsider = register(client, "noteam@test.dev", "No Team")
    response = client.get("/api/notifications", headers=auth_headers(outsider["token"]))
    assert response.status_code == 409


def test_member_only_sees_and_marks_their_own_notifications(client, team):
    a = invite_and_join(client, team, "notify-a@test.dev")
    b = invite_and_join(client, team, "notify-b@test.dev")

    _seed(client, team["team_id"], a["user"]["user_id"], "For A")
    _seed(client, team["team_id"], b["user"]["user_id"], "For B")

    a_notes = _notifications(client, a["token"])
    assert [note["title"] for note in a_notes] == ["For A"]
    assert [note["title"] for note in _notifications(client, b["token"])] == ["For B"]

    notification_id = a_notes[0]["notification_id"]
    # Another member cannot read it.
    assert client.post(
        f"/api/notifications/{notification_id}/read", headers=auth_headers(b["token"])
    ).status_code == 404

    assert client.post(
        f"/api/notifications/{notification_id}/read", headers=auth_headers(a["token"])
    ).status_code == 200
    assert _notifications(client, a["token"])[0]["read"] == "1"


def test_read_all_marks_only_my_rows(client, team):
    a = invite_and_join(client, team, "readall-a@test.dev")
    b = invite_and_join(client, team, "readall-b@test.dev")
    _seed(client, team["team_id"], a["user"]["user_id"], "A1")
    _seed(client, team["team_id"], a["user"]["user_id"], "A2")
    _seed(client, team["team_id"], b["user"]["user_id"], "B1")

    assert client.post(
        "/api/notifications/read-all", headers=auth_headers(a["token"])
    ).status_code == 200

    assert all(note["read"] == "1" for note in _notifications(client, a["token"]))
    assert all(note["read"] == "0" for note in _notifications(client, b["token"]))


def test_gig_submit_notifies_the_department_coordinator(client, team):
    department = _create_department(client, team, "Logistics")
    coordinator = invite_and_join(client, team, "gig-note-coordinator@test.dev")
    _add_department_member(
        client, team, department["department_id"], coordinator["user"]["user_id"], "coordinator"
    )
    worker = invite_and_join(client, team, "gig-note-worker@test.dev")

    created = client.post(
        "/api/gigs",
        json={"title": "Count the stock", "description": "", "points": 12,
              "department_id": department["department_id"]},
        headers=team["headers"],
    )
    gig = created.json()
    assert client.post(
        f"/api/gigs/{gig['gig_id']}/claim", headers=auth_headers(worker["token"])
    ).status_code == 200
    assert client.post(
        f"/api/gigs/{gig['gig_id']}/submit", headers=auth_headers(worker["token"])
    ).status_code == 200

    coordinator_notes = _notifications(client, coordinator["token"])
    assert any(note["kind"] == "gig_submitted" for note in coordinator_notes)
    # The submitter is never notified of their own submission.
    assert not any(
        note["kind"] == "gig_submitted" for note in _notifications(client, worker["token"])
    )


def test_team_wide_gig_submit_notifies_full_access(client, team):
    worker = invite_and_join(client, team, "teamwide-worker@test.dev")
    created = client.post(
        "/api/gigs",
        json={"title": "Team-wide task", "description": "", "points": 7},
        headers=team["headers"],
    )
    gig = created.json()
    client.post(f"/api/gigs/{gig['gig_id']}/claim", headers=auth_headers(worker["token"]))
    client.post(f"/api/gigs/{gig['gig_id']}/submit", headers=auth_headers(worker["token"]))

    owner_notes = _notifications(client, team["owner"]["token"])
    assert any(note["kind"] == "gig_submitted" for note in owner_notes)
    assert not any(
        note["kind"] == "gig_submitted" for note in _notifications(client, worker["token"])
    )
