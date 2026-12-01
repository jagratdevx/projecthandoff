from __future__ import annotations

from conftest import auth_headers, invite_and_join


def _setup_task(client, team, assignee_id=None):
    response = client.post(
        "/api/tasks",
        json={"title": "Draft the schedule", "assigned_to": assignee_id or ""},
        headers=team["headers"],
    )
    assert response.status_code == 201, response.text
    return response.json()


def _create_handover(client, headers, task_id, proposed_owner_id, *, draft=False, **overrides):
    payload = {
        "task_id": task_id,
        "proposed_owner_id": proposed_owner_id,
        "completed_work": "Drafted the first half",
        "remaining_work": "Finish the second half",
        **overrides,
    }
    if draft:
        payload["save_as_draft"] = True
    return client.post("/api/handovers", json=payload, headers=headers)


def _notifications(client, token):
    response = client.get("/api/notifications", headers=auth_headers(token))
    assert response.status_code == 200, response.text
    return response.json()


def test_draft_handover_is_private_and_does_not_notify(client, team):
    proposed = invite_and_join(client, team, "draft-proposed@test.dev")
    task = _setup_task(client, team, team["owner"]["user"]["user_id"])

    response = _create_handover(
        client, team["headers"], task["task_id"], proposed["user"]["user_id"], draft=True
    )
    assert response.status_code == 201, response.text
    handover = response.json()
    assert handover["status"] == "draft"

    # The proposed owner cannot see or be told about the unpublished draft.
    incoming = client.get(
        "/api/handovers?direction=incoming", headers=auth_headers(proposed["token"])
    )
    assert incoming.status_code == 200
    assert incoming.json() == []
    detail = client.get(
        f"/api/handovers/{handover['handover_id']}", headers=auth_headers(proposed["token"])
    )
    assert detail.status_code == 404
    assert _notifications(client, proposed["token"]) == []

    # The author can still see it.
    outgoing = client.get("/api/handovers?direction=outgoing", headers=team["headers"]).json()
    assert any(row["handover_id"] == handover["handover_id"] for row in outgoing)


def test_draft_can_be_edited_then_submitted(client, team):
    proposed = invite_and_join(client, team, "draft-submit@test.dev")
    task = _setup_task(client, team, team["owner"]["user"]["user_id"])
    handover = _create_handover(
        client, team["headers"], task["task_id"], proposed["user"]["user_id"], draft=True
    ).json()

    patched = client.patch(
        f"/api/handovers/{handover['handover_id']}",
        json={"remaining_work": "Finish the wiring", "next_actions": "1. Wire 2. Test"},
        headers=team["headers"],
    )
    assert patched.status_code == 200, patched.text
    assert patched.json()["remaining_work"] == "Finish the wiring"
    assert patched.json()["next_actions"] == "1. Wire 2. Test"

    # Only the author may edit or submit the draft.
    outsider = invite_and_join(client, team, "draft-outsider@test.dev")
    assert client.patch(
        f"/api/handovers/{handover['handover_id']}",
        json={"remaining_work": "Hijack"},
        headers=auth_headers(outsider["token"]),
    ).status_code == 403
    assert client.post(
        f"/api/handovers/{handover['handover_id']}/submit",
        headers=auth_headers(outsider["token"]),
    ).status_code == 403

    submitted = client.post(
        f"/api/handovers/{handover['handover_id']}/submit", headers=team["headers"]
    )
    assert submitted.status_code == 200, submitted.text
    assert submitted.json()["status"] == "pending"

    incoming = client.get(
        "/api/handovers?direction=incoming", headers=auth_headers(proposed["token"])
    ).json()
    assert [row["handover_id"] for row in incoming] == [handover["handover_id"]]
    assert any(
        note["kind"] == "handover_requested"
        for note in _notifications(client, proposed["token"])
    )


def test_only_drafts_can_be_edited_or_resubmitted(client, team):
    proposed = invite_and_join(client, team, "draft-pending@test.dev")
    task = _setup_task(client, team, team["owner"]["user"]["user_id"])
    handover = _create_handover(
        client, team["headers"], task["task_id"], proposed["user"]["user_id"]
    ).json()
    assert handover["status"] == "pending"

    assert client.patch(
        f"/api/handovers/{handover['handover_id']}",
        json={"remaining_work": "Nope"},
        headers=team["headers"],
    ).status_code == 409
    assert client.post(
        f"/api/handovers/{handover['handover_id']}/submit", headers=team["headers"]
    ).status_code == 409


def test_pending_handover_still_notifies_the_proposed_owner(client, team):
    proposed = invite_and_join(client, team, "draft-normal@test.dev")
    task = _setup_task(client, team, team["owner"]["user"]["user_id"])
    response = _create_handover(
        client, team["headers"], task["task_id"], proposed["user"]["user_id"]
    )
    assert response.status_code == 201, response.text
    assert response.json()["status"] == "pending"
    assert any(
        note["kind"] == "handover_requested"
        for note in _notifications(client, proposed["token"])
    )
