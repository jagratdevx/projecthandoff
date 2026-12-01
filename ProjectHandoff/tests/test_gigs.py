from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone

from conftest import auth_headers, invite_and_join

GIG_APPROVED_ACTION = "gig_approved"
EXCEPTIONAL_ACTION = "exceptional_award"


# The Gig board contract exercised below:
#   POST /api/gigs                      -> create a gig (full access or the
#                                          department's coordinator)
#   POST /api/gigs/{id}/claim           -> any active team member claims open work
#   POST /api/gigs/{id}/submit          -> the claimant marks the work ready
#   POST /api/gigs/{id}/approve         -> reviewer accepts work and awards points
#   POST /api/gigs/{id}/reopen          -> clears the claim and reopens the gig
#   POST /api/credits/exceptional       -> manual award for exceptional work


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


def _create_gig(client, headers, *, title="Paint the banner", points=20, department_id="", event_id=""):
    return client.post(
        "/api/gigs",
        json={
            "title": title,
            "description": "",
            "points": points,
            "department_id": department_id,
            "event_id": event_id,
        },
        headers=headers,
    )


def _claim(client, headers, gig_id):
    return client.post(f"/api/gigs/{gig_id}/claim", headers=headers)


def _submit(client, headers, gig_id):
    return client.post(f"/api/gigs/{gig_id}/submit", headers=headers)


def _approve(client, headers, gig_id):
    return client.post(f"/api/gigs/{gig_id}/approve", headers=headers)


def _reopen(client, headers, gig_id):
    return client.post(f"/api/gigs/{gig_id}/reopen", headers=headers)


def _award_exceptional(client, headers, *, user_id, points, reason="Exceptional work", department_id=""):
    return client.post(
        "/api/credits/exceptional",
        json={
            "user_id": user_id,
            "points": points,
            "reason": reason,
            "department_id": department_id,
        },
        headers=headers,
    )


def _credit_rows(client, team_id, action):
    rows = asyncio.run(client.app.state.db.query("credits", team_id))
    return [row for row in rows if row.get("action") == action]


def _my_points(client, token):
    response = client.get("/api/dashboard", headers=auth_headers(token))
    assert response.status_code == 200, response.text
    return response.json()["my_points"]


def _leaderboard(client, headers):
    response = client.get("/api/dashboard/credits", headers=headers)
    assert response.status_code == 200, response.text
    board = response.json()
    return board.get("leaderboard", []) if isinstance(board, dict) else board


def _leaderboard_points(client, headers, user_id):
    row = next((item for item in _leaderboard(client, headers) if item.get("user_id") == user_id), None)
    return 0 if row is None else int(row["points"])


def _claimed_and_submitted(client, team, worker, *, title="Paint the banner", points=20):
    created = _create_gig(client, team["headers"], title=title, points=points)
    assert created.status_code == 201, created.text
    gig = created.json()
    claimed = _claim(client, auth_headers(worker["token"]), gig["gig_id"])
    assert claimed.status_code == 200, claimed.text
    submitted = _submit(client, auth_headers(worker["token"]), gig["gig_id"])
    assert submitted.status_code == 200, submitted.text
    return gig


def test_create_gig_requires_full_access_or_department_coordinator(client, team):
    created = _create_gig(client, team["headers"], points=25)
    assert created.status_code == 201, created.text
    gig = created.json()
    assert gig["status"] == "open"
    assert int(gig["points"]) == 25
    assert gig["claimed_by"] == ""
    assert gig["created_by"] == team["owner"]["user"]["user_id"]

    member = invite_and_join(client, team, "gig-member@test.dev")
    forbidden = _create_gig(client, auth_headers(member["token"]))
    assert forbidden.status_code == 403

    own_department = _create_department(client, team, "Logistics")
    other_department = _create_department(client, team, "Sponsors")
    coordinator = invite_and_join(client, team, "gig-coordinator@test.dev")
    _add_department_member(
        client, team, own_department["department_id"], coordinator["user"]["user_id"], "coordinator"
    )

    allowed = _create_gig(
        client,
        auth_headers(coordinator["token"]),
        department_id=own_department["department_id"],
    )
    assert allowed.status_code == 201, allowed.text
    assert allowed.json()["department_id"] == own_department["department_id"]

    denied = _create_gig(
        client,
        auth_headers(coordinator["token"]),
        department_id=other_department["department_id"],
    )
    assert denied.status_code == 403


def test_create_gig_rejects_invalid_points_and_department(client, team):
    for points in (0, -5, "twenty"):
        response = _create_gig(client, team["headers"], points=points)
        assert response.status_code in (400, 422), response.text

    missing_department = _create_gig(
        client, team["headers"], department_id="department-that-does-not-exist"
    )
    assert missing_department.status_code in (400, 404), missing_department.text


def test_any_team_member_can_claim_an_open_gig_only_once(client, team):
    created = _create_gig(client, team["headers"], title="Run the signup desk")
    assert created.status_code == 201, created.text
    gig = created.json()

    first = invite_and_join(client, team, "gig-claim-first@test.dev")
    second = invite_and_join(client, team, "gig-claim-second@test.dev")
    first_headers = auth_headers(first["token"])

    claimed = _claim(client, first_headers, gig["gig_id"])
    assert claimed.status_code == 200, claimed.text
    claimed_gig = claimed.json()
    assert claimed_gig["status"] == "claimed"
    assert claimed_gig["claimed_by"] == first["user"]["user_id"]

    # The claim is exclusive: neither the claimant nor anyone else can claim it again.
    assert _claim(client, first_headers, gig["gig_id"]).status_code == 409
    assert _claim(client, auth_headers(second["token"]), gig["gig_id"]).status_code == 409


def test_only_the_claimant_can_submit_claimed_work(client, team):
    worker = invite_and_join(client, team, "gig-submit-owner@test.dev")
    bystander = invite_and_join(client, team, "gig-submit-bystander@test.dev")
    created = _create_gig(client, team["headers"])
    assert created.status_code == 201, created.text
    gig = created.json()

    claimed = _claim(client, auth_headers(worker["token"]), gig["gig_id"])
    assert claimed.status_code == 200, claimed.text

    rejected = _submit(client, auth_headers(bystander["token"]), gig["gig_id"])
    assert rejected.status_code == 403

    submitted = _submit(client, auth_headers(worker["token"]), gig["gig_id"])
    assert submitted.status_code == 200, submitted.text
    assert submitted.json()["status"] == "submitted"
    assert submitted.json()["submitted_at"]


def test_approve_awards_configured_points_once_to_claimant(client, team):
    worker = invite_and_join(client, team, "gig-approve-worker@test.dev")
    worker_id = worker["user"]["user_id"]
    gig = _claimed_and_submitted(client, team, worker, title="Rebuild the trophy shelf", points=40)

    member_review = _approve(client, auth_headers(worker["token"]), gig["gig_id"])
    assert member_review.status_code == 403

    approved = _approve(client, team["headers"], gig["gig_id"])
    assert approved.status_code == 200, approved.text
    approved_gig = approved.json()
    assert approved_gig["status"] == "approved"
    assert approved_gig["claimed_by"] == worker_id

    rows = _credit_rows(client, team["team_id"], GIG_APPROVED_ACTION)
    assert len(rows) == 1
    assert rows[0]["user_id"] == worker_id
    assert int(rows[0]["points"]) == 40
    assert _my_points(client, worker["token"]) == 40
    assert _leaderboard_points(client, team["headers"], worker_id) == 40

    # Re-approving cannot inflate the ledger: idempotent 200 or conflict 409,
    # but never a second credit row.
    repeat = _approve(client, team["headers"], gig["gig_id"])
    assert repeat.status_code in (200, 409), repeat.text
    assert len(_credit_rows(client, team["team_id"], GIG_APPROVED_ACTION)) == 1
    assert _my_points(client, worker["token"]) == 40


def test_reopen_clears_claim_and_does_not_award(client, team):
    first = invite_and_join(client, team, "gig-reopen-first@test.dev")
    second = invite_and_join(client, team, "gig-reopen-second@test.dev")
    gig = _claimed_and_submitted(client, team, first, title="Sort the storage room", points=15)

    reopened = _reopen(client, team["headers"], gig["gig_id"])
    assert reopened.status_code == 200, reopened.text
    reopened_gig = reopened.json()
    assert reopened_gig["status"] == "open"
    assert reopened_gig["claimed_by"] == ""
    assert reopened_gig["claimed_at"] == ""
    assert _credit_rows(client, team["team_id"], GIG_APPROVED_ACTION) == []

    # Reopened work can be claimed by someone else and approved normally.
    second_headers = auth_headers(second["token"])
    assert _claim(client, second_headers, gig["gig_id"]).status_code == 200
    assert _submit(client, second_headers, gig["gig_id"]).status_code == 200
    assert _approve(client, team["headers"], gig["gig_id"]).status_code == 200

    rows = _credit_rows(client, team["team_id"], GIG_APPROVED_ACTION)
    assert len(rows) == 1
    assert rows[0]["user_id"] == second["user"]["user_id"]
    assert int(rows[0]["points"]) == 15
    assert _my_points(client, second["token"]) == 15

    # Reopening an approved gig clears the claim but does not award again.
    assert _reopen(client, team["headers"], gig["gig_id"]).status_code == 200
    assert len(_credit_rows(client, team["team_id"], GIG_APPROVED_ACTION)) == 1
    assert _my_points(client, second["token"]) == 15


def test_archived_team_rejects_gig_and_award_writes(client, team):
    worker = invite_and_join(client, team, "gig-archive-worker@test.dev")
    created = _create_gig(client, team["headers"], title="Archive-era gig")
    assert created.status_code == 201, created.text
    gig = created.json()

    completed = client.post(
        f"/api/teams/{team['team_id']}/complete",
        json={"force": True},
        headers=team["headers"],
    )
    assert completed.status_code == 200, completed.text

    assert _create_gig(client, team["headers"], title="Too late").status_code == 409
    assert _claim(client, auth_headers(worker["token"]), gig["gig_id"]).status_code == 409
    archived_award = _award_exceptional(
        client,
        team["headers"],
        user_id=worker["user"]["user_id"],
        points=5,
        reason="Archived team award",
    )
    assert archived_award.status_code == 409


def test_exceptional_award_full_access_updates_leaderboard(client, team):
    member = invite_and_join(client, team, "exceptional-member@test.dev")
    member_id = member["user"]["user_id"]

    awarded = _award_exceptional(
        client,
        team["headers"],
        user_id=member_id,
        points=12,
        reason="Covered the weekend help desk",
    )
    assert awarded.status_code in (200, 201), awarded.text

    rows = _credit_rows(client, team["team_id"], EXCEPTIONAL_ACTION)
    assert len(rows) == 1
    assert rows[0]["user_id"] == member_id
    assert int(rows[0]["points"]) == 12
    assert _my_points(client, member["token"]) == 12
    assert _leaderboard_points(client, team["headers"], member_id) == 12

    assert _award_exceptional(
        client, team["headers"], user_id=member_id, points=0, reason="Invalid"
    ).status_code in (400, 422)
    assert _award_exceptional(
        client, team["headers"], user_id="missing-user", points=5, reason="Invalid target"
    ).status_code in (400, 404)


def test_department_coordinator_exceptional_awards_are_department_scoped(client, team):
    own_department = _create_department(client, team, "Logistics")
    other_department = _create_department(client, team, "Sponsors")

    coordinator = invite_and_join(client, team, "exceptional-coordinator@test.dev")
    own_member = invite_and_join(client, team, "exceptional-own-member@test.dev")
    other_member = invite_and_join(client, team, "exceptional-other-member@test.dev")
    plain_member = invite_and_join(client, team, "exceptional-plain-member@test.dev")

    _add_department_member(
        client, team, own_department["department_id"], coordinator["user"]["user_id"], "coordinator"
    )
    _add_department_member(
        client, team, own_department["department_id"], own_member["user"]["user_id"], "volunteer"
    )
    _add_department_member(
        client, team, other_department["department_id"], other_member["user"]["user_id"], "volunteer"
    )

    coordinator_headers = auth_headers(coordinator["token"])
    allowed = _award_exceptional(
        client,
        coordinator_headers,
        user_id=own_member["user"]["user_id"],
        points=8,
        reason="Handled the supplier call",
        department_id=own_department["department_id"],
    )
    assert allowed.status_code in (200, 201), allowed.text

    cross_department = _award_exceptional(
        client,
        coordinator_headers,
        user_id=other_member["user"]["user_id"],
        points=8,
        reason="Outside my department",
        department_id=other_department["department_id"],
    )
    assert cross_department.status_code == 403

    # Naming a department you coordinate is not enough: the recipient must
    # actually belong to that department.
    mismatched_member = _award_exceptional(
        client,
        coordinator_headers,
        user_id=other_member["user"]["user_id"],
        points=8,
        reason="Wrong department member",
        department_id=own_department["department_id"],
    )
    assert mismatched_member.status_code == 403

    member_attempt = _award_exceptional(
        client,
        auth_headers(plain_member["token"]),
        user_id=plain_member["user"]["user_id"],
        points=5,
        reason="Self-award",
        department_id=own_department["department_id"],
    )
    assert member_attempt.status_code == 403

    rows = _credit_rows(client, team["team_id"], EXCEPTIONAL_ACTION)
    assert len(rows) == 1
    assert rows[0]["user_id"] == own_member["user"]["user_id"]
    assert int(rows[0]["points"]) == 8
    assert _my_points(client, own_member["token"]) == 8
    assert _my_points(client, other_member["token"]) == 0
    assert _my_points(client, plain_member["token"]) == 0
    assert _leaderboard_points(client, team["headers"], own_member["user"]["user_id"]) == 8


# ---------------------------------------------------------------------------
# Gig -> task linkage and the 48-hour stale-claim sweep
# ---------------------------------------------------------------------------

def _tasks(client, team):
    response = client.get("/api/tasks", headers=team["headers"])
    assert response.status_code == 200, response.text
    return response.json()


def _task_for_gig(client, team, gig_id):
    return next((t for t in _tasks(client, team) if t.get("gig_id") == gig_id), None)


def _backdate_claim(client, team, gig_id, task_id, when):
    def gigs(rows):
        for row in rows:
            if row.get("gig_id") == gig_id:
                row["claimed_at"] = when
        return rows

    def tasks(rows):
        for row in rows:
            if row.get("task_id") == task_id:
                row["updated_at"] = when
        return rows

    asyncio.run(client.app.state.db.mutate("gigs", gigs, team["team_id"]))
    asyncio.run(client.app.state.db.mutate("tasks", tasks, team["team_id"]))


def _notifications(client, token):
    response = client.get("/api/notifications", headers=auth_headers(token))
    assert response.status_code == 200, response.text
    return response.json()


def test_claim_creates_linked_task_for_the_claimant(client, team):
    worker = invite_and_join(client, team, "gig-link-worker@test.dev")
    created = _create_gig(
        client, team["headers"], title="Print the flyers", points=10
    )
    assert created.status_code == 201, created.text
    gig = created.json()

    claimed = _claim(client, auth_headers(worker["token"]), gig["gig_id"])
    assert claimed.status_code == 200, claimed.text
    claimed_gig = claimed.json()
    assert claimed_gig["task_id"]

    task = _task_for_gig(client, team, gig["gig_id"])
    assert task is not None
    assert task["task_id"] == claimed_gig["task_id"]
    assert task["assigned_to"] == worker["user"]["user_id"]
    assert task["status"] == "In Progress"
    assert task["title"] == "Print the flyers"
    assert task["gig_id"] == gig["gig_id"]


def test_gig_lifecycle_moves_the_linked_task(client, team):
    worker = invite_and_join(client, team, "gig-lifecycle-worker@test.dev")
    worker_id = worker["user"]["user_id"]
    created = _create_gig(client, team["headers"], title="Shelf rebuild", points=30)
    gig = created.json()

    claimed = _claim(client, auth_headers(worker["token"]), gig["gig_id"])
    assert claimed.status_code == 200, claimed.text
    task_id = claimed.json()["task_id"]

    def status():
        task = next(t for t in _tasks(client, team) if t["task_id"] == task_id)
        return task["status"], task["assigned_to"]

    assert status() == ("In Progress", worker_id)

    assert _submit(client, auth_headers(worker["token"]), gig["gig_id"]).status_code == 200
    assert status() == ("Under Review", worker_id)

    assert _approve(client, team["headers"], gig["gig_id"]).status_code == 200
    assert status() == ("Completed", worker_id)

    assert _reopen(client, team["headers"], gig["gig_id"]).status_code == 200
    assert status() == ("In Progress", worker_id)  # task stays theirs


def test_stale_claim_reopens_keeps_claimant_and_notifies(client, team):
    worker = invite_and_join(client, team, "gig-stale-worker@test.dev")
    worker_id = worker["user"]["user_id"]
    created = _create_gig(client, team["headers"], title="Water the plants", points=5)
    gig = created.json()
    claimed = _claim(client, auth_headers(worker["token"]), gig["gig_id"])
    assert claimed.status_code == 200, claimed.text
    task_id = claimed.json()["task_id"]

    stale = (datetime.now(timezone.utc) - timedelta(hours=49)).isoformat()
    _backdate_claim(client, team, gig["gig_id"], task_id, stale)

    listed = client.get("/api/gigs", headers=team["headers"])
    assert listed.status_code == 200, listed.text
    reopened = next(g for g in listed.json() if g["gig_id"] == gig["gig_id"])
    assert reopened["status"] == "reopened"
    assert reopened["claimed_by"] == worker_id  # kept for the UI
    assert reopened["claimed_at"] == stale
    assert reopened["submitted_at"] == ""

    task = next(t for t in _tasks(client, team) if t["task_id"] == task_id)
    assert task["assigned_to"] == worker_id  # the task is still theirs

    notes = _notifications(client, worker["token"])
    assert any(note["kind"] == "gig_expired" for note in notes)

    activity = asyncio.run(client.app.state.db.query("activity"))
    assert any(
        row.get("action") == "gig.expired" and row.get("team_id") == team["team_id"]
        for row in activity
    )


def test_dashboard_reads_expire_stale_claims_too(client, team):
    worker = invite_and_join(client, team, "gig-dash-worker@test.dev")
    created = _create_gig(client, team["headers"], title="Replace the bulbs")
    gig = created.json()
    claimed = _claim(client, auth_headers(worker["token"]), gig["gig_id"])
    task_id = claimed.json()["task_id"]

    stale = (datetime.now(timezone.utc) - timedelta(hours=49)).isoformat()
    _backdate_claim(client, team, gig["gig_id"], task_id, stale)

    dashboard = client.get("/api/dashboard", headers=team["headers"])
    assert dashboard.status_code == 200, dashboard.text

    reopened = next(
        g for g in client.get("/api/gigs", headers=team["headers"]).json()
        if g["gig_id"] == gig["gig_id"]
    )
    assert reopened["status"] == "reopened"
