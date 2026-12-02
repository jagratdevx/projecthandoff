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


def test_owner_cannot_approve_their_own_gig(client, team):
    headers = team["headers"]
    gig = client.post(
        "/api/gigs", json={"title": "Own work", "points": 5}, headers=headers
    ).json()
    assert client.post(f"/api/gigs/{gig['gig_id']}/claim", headers=headers).status_code == 200
    assert client.post(f"/api/gigs/{gig['gig_id']}/submit", headers=headers).status_code == 200
    blocked = client.post(f"/api/gigs/{gig['gig_id']}/approve", headers=headers)
    assert blocked.status_code == 403, blocked.text
    assert "approve your own work" in blocked.json()["detail"]


def test_member_cannot_award_themselves_credits(client, team):
    member = invite_and_join(client, team, "self-award@test.dev")
    response = client.post(
        f"/api/teams/{team['team_id']}/credits/award",
        json={"user_id": member["user"]["user_id"], "points": 20, "reason": "me"},
        headers=auth_headers(member["token"]),
    )
    # Plain members lack award rights entirely; the self-award guard is what an
    # owner/coordinator would hit, so test that path too.
    assert response.status_code == 403
    owner_self = client.post(
        f"/api/teams/{team['team_id']}/credits/award",
        json={"user_id": team["owner"]["user"]["user_id"], "points": 20, "reason": "me"},
        headers=team["headers"],
    )
    assert owner_self.status_code == 403
    assert "yourself" in owner_self.json()["detail"]


def test_status_request_requires_the_assignee(client, team):
    member = invite_and_join(client, team, "assignee-only@test.dev")
    unassigned = client.post(
        "/api/tasks", json={"title": "Nobody's task"}, headers=team["headers"]
    ).json()
    denied = client.post(
        f"/api/tasks/{unassigned['task_id']}/status-requests",
        json={"status": "In Progress"},
        headers=auth_headers(member["token"]),
    )
    # Volunteers cannot see unassigned tasks at all, so this is 404 rather than
    # a 403 that would confirm the task exists.
    assert denied.status_code == 404

    assigned = client.post(
        "/api/tasks",
        json={"title": "My task", "assigned_to": member["user"]["user_id"]},
        headers=team["headers"],
    ).json()
    allowed = client.post(
        f"/api/tasks/{assigned['task_id']}/status-requests",
        json={"status": "In Progress"},
        headers=auth_headers(member["token"]),
    )
    assert allowed.status_code == 201, allowed.text


def test_gig_linked_task_has_no_status_approval_flow(client, team):
    headers = team["headers"]
    gig = client.post(
        "/api/gigs", json={"title": "Reviewed by gig", "points": 5}, headers=headers
    ).json()
    claimed = client.post(f"/api/gigs/{gig['gig_id']}/claim", headers=headers).json()
    task_id = claimed["task_id"]
    assert task_id
    response = client.post(
        f"/api/tasks/{task_id}/status-requests",
        json={"status": "Under Review"},
        headers=headers,
    )
    assert response.status_code == 400
    assert "gig" in response.json()["detail"]


def test_cross_department_move_requires_target_coordinator(client, team):
    dept_a = _create_department(client, team, "Move From")
    dept_b = _create_department(client, team, "Move To")
    coordinator = invite_and_join(client, team, "mover-coord@test.dev")
    _add_department_member(
        client, team, dept_a["department_id"], coordinator["user"]["user_id"], "coordinator"
    )
    task = client.post(
        "/api/tasks",
        json={"title": "Stays put", "department_id": dept_a["department_id"]},
        headers=team["headers"],
    ).json()
    response = client.patch(
        f"/api/tasks/{task['task_id']}",
        json={"department_id": dept_b["department_id"]},
        headers=auth_headers(coordinator["token"]),
    )
    assert response.status_code == 403, response.text
    assert "target department" in response.json()["detail"]
