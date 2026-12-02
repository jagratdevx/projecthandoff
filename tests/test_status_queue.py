from __future__ import annotations

from conftest import auth_headers, invite_and_join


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


def _create_task(client, team, title, department_id="", assigned_to=""):
    response = client.post(
        "/api/tasks",
        json={"title": title, "department_id": department_id, "assigned_to": assigned_to},
        headers=team["headers"],
    )
    assert response.status_code == 201, response.text
    return response.json()


def _request_status(client, headers, task_id, status="In Progress"):
    response = client.post(
        f"/api/tasks/{task_id}/status-requests", json={"status": status}, headers=headers
    )
    assert response.status_code == 201, response.text
    return response.json()


def _pending(client, token):
    return client.get("/api/tasks/status-requests/pending", headers=auth_headers(token))


def _notifications(client, token):
    response = client.get("/api/notifications", headers=auth_headers(token))
    assert response.status_code == 200, response.text
    return response.json()


def test_full_access_sees_every_pending_request_enriched(client, team):
    dept_a = _create_department(client, team, "Logistics")
    dept_b = _create_department(client, team, "Sponsors")
    member_a = invite_and_join(client, team, "queue-a@test.dev")
    member_b = invite_and_join(client, team, "queue-b@test.dev")
    _add_department_member(client, team, dept_a["department_id"], member_a["user"]["user_id"])
    _add_department_member(client, team, dept_b["department_id"], member_b["user"]["user_id"])

    task_a = _create_task(client, team, "Pack the kits", dept_a["department_id"], member_a["user"]["user_id"])
    task_b = _create_task(client, team, "Call the sponsors", dept_b["department_id"], member_b["user"]["user_id"])
    request_a = _request_status(client, auth_headers(member_a["token"]), task_a["task_id"])
    _request_status(client, auth_headers(member_b["token"]), task_b["task_id"])

    response = _pending(client, team["owner"]["token"])
    assert response.status_code == 200, response.text
    queue = response.json()
    assert {row["task_title"] for row in queue} == {"Pack the kits", "Call the sponsors"}
    row_a = next(row for row in queue if row["request_id"] == request_a["request_id"])
    assert row_a["requested_by_name"] == member_a["user"]["name"]


def test_department_coordinator_sees_only_their_department(client, team):
    dept_a = _create_department(client, team, "Logistics")
    dept_b = _create_department(client, team, "Sponsors")
    coordinator = invite_and_join(client, team, "queue-coordinator@test.dev")
    member_a = invite_and_join(client, team, "queue-own@test.dev")
    member_b = invite_and_join(client, team, "queue-other@test.dev")
    _add_department_member(
        client, team, dept_a["department_id"], coordinator["user"]["user_id"], "coordinator"
    )
    _add_department_member(client, team, dept_a["department_id"], member_a["user"]["user_id"])
    _add_department_member(client, team, dept_b["department_id"], member_b["user"]["user_id"])

    task_a = _create_task(client, team, "Pack the kits", dept_a["department_id"], member_a["user"]["user_id"])
    task_b = _create_task(client, team, "Call the sponsors", dept_b["department_id"], member_b["user"]["user_id"])
    _request_status(client, auth_headers(member_a["token"]), task_a["task_id"])
    _request_status(client, auth_headers(member_b["token"]), task_b["task_id"])

    response = _pending(client, coordinator["token"])
    assert response.status_code == 200, response.text
    queue = response.json()
    assert [row["task_title"] for row in queue] == ["Pack the kits"]


def test_plain_member_cannot_open_the_queue(client, team):
    member = invite_and_join(client, team, "queue-plain@test.dev")
    response = _pending(client, member["token"])
    assert response.status_code == 403


def test_status_request_and_decision_notify_the_right_people(client, team):
    member = invite_and_join(client, team, "queue-notify@test.dev")
    task = _create_task(client, team, "Prepare slides", assigned_to=member["user"]["user_id"])

    request = _request_status(client, auth_headers(member["token"]), task["task_id"])

    owner_notes = _notifications(client, team["owner"]["token"])
    assert any(
        note["kind"] == "status_requested" and task["title"] in note["title"]
        for note in owner_notes
    )

    approved = client.post(
        f"/api/tasks/status-requests/{request['request_id']}/approve",
        headers=team["headers"],
    )
    assert approved.status_code == 200, approved.text

    member_notes = _notifications(client, member["token"])
    assert any(note["kind"] == "status_approved" for note in member_notes)


def test_status_rejection_notifies_the_requester(client, team):
    member = invite_and_join(client, team, "queue-reject@test.dev")
    task = _create_task(client, team, "Sort cables", assigned_to=member["user"]["user_id"])
    request = _request_status(client, auth_headers(member["token"]), task["task_id"])

    rejected = client.post(
        f"/api/tasks/status-requests/{request['request_id']}/reject",
        headers=team["headers"],
    )
    assert rejected.status_code == 200, rejected.text

    member_notes = _notifications(client, member["token"])
    assert any(note["kind"] == "status_rejected" for note in member_notes)
