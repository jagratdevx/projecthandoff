from __future__ import annotations

import asyncio

from conftest import auth_headers, invite_and_join, register
from app.services.credits import award_once
from app.services.csvstore import now_iso


def _credits(client, team_id: str) -> list[dict]:
    return asyncio.run(client.app.state.db.query("credits", team_id))


def _my_points(client, token: str) -> int:
    response = client.get("/api/dashboard", headers=auth_headers(token))
    assert response.status_code == 200, response.text
    return response.json()["my_points"]


def _request_and_approve_completion(client, team, task_id: str, headers: dict) -> str:
    requested = client.post(
        f"/api/tasks/{task_id}/status-requests",
        json={"status": "Completed"},
        headers=headers,
    )
    assert requested.status_code == 201, requested.text
    request_id = requested.json()["request_id"]
    approved = client.post(
        f"/api/tasks/status-requests/{request_id}/approve", headers=team["headers"]
    )
    assert approved.status_code == 200, approved.text
    return request_id


def _set_status(client, team, task_id: str, status: str) -> None:
    response = client.patch(
        f"/api/tasks/{task_id}", json={"status": status}, headers=team["headers"]
    )
    assert response.status_code == 200, response.text


def test_task_completion_awards_assignee_ten_points(client, team):
    worker = invite_and_join(client, team, "credit-worker@test.dev")
    worker_id = worker["user"]["user_id"]
    task = client.post(
        "/api/tasks",
        json={"title": "Wire the display", "assigned_to": worker_id},
        headers=team["headers"],
    ).json()

    _request_and_approve_completion(
        client, team, task["task_id"], auth_headers(worker["token"])
    )

    rows = [
        row for row in _credits(client, team["team_id"])
        if row.get("task_id") == task["task_id"]
    ]
    assert len(rows) == 1
    assert rows[0]["user_id"] == worker_id
    assert rows[0]["action"] == "task_completed"
    assert int(rows[0]["points"]) == 10
    assert _my_points(client, worker["token"]) == 10


def test_reapprove_and_repatch_do_not_duplicate_task_credit(client, team):
    worker = invite_and_join(client, team, "credit-replay@test.dev")
    worker_id = worker["user"]["user_id"]
    task = client.post(
        "/api/tasks",
        json={"title": "Repeatable work", "assigned_to": worker_id},
        headers=team["headers"],
    ).json()
    task_id = task["task_id"]
    request_id = _request_and_approve_completion(
        client, team, task_id, auth_headers(worker["token"])
    )

    repeat_approve = client.post(
        f"/api/tasks/status-requests/{request_id}/approve", headers=team["headers"]
    )
    assert repeat_approve.status_code < 500, repeat_approve.text

    _set_status(client, team, task_id, "Completed")
    _set_status(client, team, task_id, "Completed")
    _set_status(client, team, task_id, "In Progress")
    _request_and_approve_completion(
        client, team, task_id, auth_headers(worker["token"])
    )

    rows = [
        row for row in _credits(client, team["team_id"])
        if row.get("task_id") == task_id
    ]
    assert len(rows) == 1
    assert int(rows[0]["points"]) == 10
    assert _my_points(client, worker["token"]) == 10


def test_handover_acceptance_awards_proposed_owner_five_points_once(client, team):
    receiver = invite_and_join(client, team, "credit-receiver@test.dev")
    receiver_id = receiver["user"]["user_id"]
    receiver_headers = auth_headers(receiver["token"])
    task = client.post(
        "/api/tasks",
        json={
            "title": "Hand this over",
            "assigned_to": team["owner"]["user"]["user_id"],
        },
        headers=team["headers"],
    ).json()
    handover = client.post(
        "/api/handovers",
        json={
            "task_id": task["task_id"],
            "proposed_owner_id": receiver_id,
            "completed_work": "Design notes",
        },
        headers=team["headers"],
    ).json()
    handover_id = handover["handover_id"]

    accepted = client.post(
        f"/api/handovers/{handover_id}/accept", headers=receiver_headers
    )
    assert accepted.status_code == 200, accepted.text

    def rows():
        return [
            row for row in _credits(client, team["team_id"])
            if row.get("handover_id") == handover_id
        ]

    assert len(rows()) == 1
    assert rows()[0]["user_id"] == receiver_id
    assert rows()[0]["action"] == "handover_accepted"
    assert int(rows()[0]["points"]) == 5
    assert _my_points(client, receiver["token"]) == 5

    repeat = client.post(
        f"/api/handovers/{handover_id}/accept", headers=receiver_headers
    )
    assert repeat.status_code >= 400

    # Replay the acceptance after reopening the row: the deterministic id must
    # still prevent a second ledger entry.
    async def reopen():
        def fn(rows_: list[dict]) -> list[dict]:
            for row in rows_:
                if row.get("handover_id") == handover_id:
                    row["status"] = "pending"
            return rows_

        await client.app.state.db.mutate("handovers", fn, team["team_id"])

    asyncio.run(reopen())
    replay = client.post(
        f"/api/handovers/{handover_id}/accept", headers=receiver_headers
    )
    assert replay.status_code < 500, replay.text
    assert len(rows()) == 1
    assert _my_points(client, receiver["token"]) == 5


def test_credits_leaderboard_orders_by_points_and_stays_team_scoped(client, team):
    peer = invite_and_join(client, team, "credit-peer@test.dev")
    outsider = register(client, "credit-other-team@test.dev", "Other Lead")
    outsider_headers = auth_headers(outsider["token"])
    created = client.post(
        "/api/teams", json={"name": "Other Club"}, headers=outsider_headers
    )
    assert created.status_code == 201, created.text
    other_team_id = created.json()["team_id"]

    async def seed() -> None:
        db = client.app.state.db
        await db.insert(
            "credits",
            {
                "credit_id": "seed-peer-task", "user_id": peer["user"]["user_id"],
                "team_id": team["team_id"], "department_id": "",
                "task_id": "task-a", "handover_id": "",
                "action": "task_completed", "points": "10", "created_at": now_iso(),
            },
            team["team_id"],
        )
        await db.insert(
            "credits",
            {
                "credit_id": "seed-peer-handover", "user_id": peer["user"]["user_id"],
                "team_id": team["team_id"], "department_id": "",
                "task_id": "", "handover_id": "handover-a",
                "action": "handover_accepted", "points": "10", "created_at": now_iso(),
            },
            team["team_id"],
        )
        await db.insert(
            "credits",
            {
                "credit_id": "seed-owner-task", "user_id": team["owner"]["user"]["user_id"],
                "team_id": team["team_id"], "department_id": "",
                "task_id": "task-b", "handover_id": "",
                "action": "task_completed", "points": "10", "created_at": now_iso(),
            },
            team["team_id"],
        )
        await db.insert(
            "credits",
            {
                "credit_id": "seed-other-task", "user_id": outsider["user"]["user_id"],
                "team_id": other_team_id, "department_id": "",
                "task_id": "task-other", "handover_id": "",
                "action": "task_completed", "points": "999", "created_at": now_iso(),
            },
            other_team_id,
        )

    asyncio.run(seed())

    response = client.get("/api/dashboard/credits", headers=team["headers"])
    assert response.status_code == 200, response.text
    board = response.json()
    if isinstance(board, dict):
        board = board.get("leaderboard", [])
    assert [row["user_id"] for row in board] == [
        peer["user"]["user_id"], team["owner"]["user"]["user_id"],
    ]
    assert [row["points"] for row in board] == [20, 10]
    assert [row["rank"] for row in board] == [1, 2]
    assert board[0]["tasks_completed"] == 1
    assert board[0]["handovers_accepted"] == 1
    assert all(row["user_id"] != outsider["user"]["user_id"] for row in board)

    other_response = client.get(
        "/api/dashboard/credits", headers=outsider_headers
    )
    assert other_response.status_code == 200, other_response.text
    other_board = other_response.json()
    if isinstance(other_board, dict):
        other_board = other_board.get("leaderboard", [])
    assert [row["user_id"] for row in other_board] == [outsider["user"]["user_id"]]
    assert [row["points"] for row in other_board] == [999]


def test_exceptional_award_is_idempotent_and_counts_once(client, team):
    """Manual awards use the same deterministic ledger as task/gig credits."""
    member = invite_and_join(client, team, "credit-exceptional@test.dev")
    member_id = member["user"]["user_id"]

    async def award_twice() -> None:
        db = client.app.state.db
        for _ in range(2):
            await award_once(
                db,
                team_id=team["team_id"],
                credit_id="exceptional:test-award",
                user_id=member_id,
                action="exceptional_award",
                points=7,
            )

    asyncio.run(award_twice())

    rows = [
        row for row in _credits(client, team["team_id"])
        if row.get("action") == "exceptional_award"
    ]
    assert len(rows) == 1
    assert rows[0]["user_id"] == member_id
    assert int(rows[0]["points"]) == 7
    assert _my_points(client, member["token"]) == 7

    response = client.get("/api/dashboard/credits", headers=team["headers"])
    assert response.status_code == 200, response.text
    board = response.json()
    if isinstance(board, dict):
        board = board.get("leaderboard", [])
    row = next(item for item in board if item["user_id"] == member_id)
    assert row["points"] == 7
