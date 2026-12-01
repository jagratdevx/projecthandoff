from __future__ import annotations

import pytest

from app.services.csvstore import (
    SCHEMAS,
    ConflictError,
    ValidationError,
    new_id,
    now_iso,
    parse_csv,
    serialize_rows,
)


def test_round_trip_preserves_special_characters():
    rows = [
        {
            "user_id": new_id(),
            "name": 'Olive "The Boss" Owner',
            "email": "a,b@test.dev",
            "role": "owner",
            "team_id": "team,1",
            "joined_at": now_iso(),
            "status": "active",
            "email_verified": "",
        },
        {
            "user_id": new_id(),
            "name": "Multi\nline\nname",
            "email": "quote's@x.dev",
            "role": "member",
            "team_id": "",
            "joined_at": now_iso(),
            "status": "active",
            "email_verified": "",
        },
    ]
    content = serialize_rows("users", rows)
    parsed = parse_csv("users", content)
    assert parsed == rows


def test_serialization_always_writes_canonical_header():
    content = serialize_rows("tasks", [])
    assert content.splitlines()[0] == ",".join(SCHEMAS["tasks"])


def test_commas_and_quotes_are_escaped_not_structural():
    import csv
    import io

    rows = [{"comment_id": "c1", "task_id": "t", "user_id": "u", "comment": 'a,b,"c"\nnew', "created_at": ""}]
    content = serialize_rows("comments", rows)
    records = list(csv.reader(io.StringIO(content, newline="")))
    assert len(records) == 2  # embedded newline stays inside one CSV record
    assert parse_csv("comments", content)[0]["comment"] == 'a,b,"c"\nnew'


def test_header_mismatch_raises_validation_error():
    with pytest.raises(ValidationError):
        parse_csv("users", "wrong,header\n1,2\n")


def test_blank_lines_are_skipped():
    content = serialize_rows("teams", []) + "\n\n"
    assert parse_csv("teams", content) == []


def test_extra_columns_rejected():
    with pytest.raises(ValidationError):
        parse_csv("teams", ",".join(SCHEMAS["teams"]) + ",extra\nt1,x,y,z,a,b,c,d\n")


def test_duplicate_ids_rejected_by_store_validation():
    from app.services.csvstore import _validate_ids

    with pytest.raises(ConflictError):
        _validate_ids("teams", [{"team_id": "t1"}, {"team_id": "t1"}])


def test_missing_id_rejected():
    from app.services.csvstore import _validate_ids

    with pytest.raises(ValidationError):
        _validate_ids("teams", [{"team_id": ""}])


def test_old_invitations_header_parses():
    old_header = [
        "invitation_id", "team_id", "email", "role", "token_hash",
        "expires_at", "status", "department_id", "department_role",
    ]
    content = (
        ",".join(old_header) + "\n"
        + "i1,t1,legacy@test.dev,member,sha256hash,2026-01-01T00:00:00+00:00,pending,d1,volunteer\n"
    )
    assert parse_csv("invitations", content) == [{
        "invitation_id": "i1",
        "team_id": "t1",
        "email": "legacy@test.dev",
        "role": "member",
        "token_hash": "sha256hash",
        "expires_at": "2026-01-01T00:00:00+00:00",
        "status": "pending",
        "department_id": "d1",
        "department_role": "volunteer",
        "code_kind": "",
    }]


def test_subteam_era_headers_map_to_department_columns():
    invite_header = [
        "invitation_id", "team_id", "email", "role", "token_hash",
        "expires_at", "status", "subteam_id", "subteam_role",
    ]
    invite_csv = (
        ",".join(invite_header) + "\n"
        + "i1,t1,legacy@test.dev,member,sha256hash,2026-01-01T00:00:00+00:00,pending,d1,volunteer\n"
    )
    invite = parse_csv("invitations", invite_csv)[0]
    assert invite["department_id"] == "d1"
    assert invite["department_role"] == "volunteer"
    assert invite["code_kind"] == ""

    task_header = SCHEMAS["tasks"] + ["subteam_id"]
    task_values = ["" for _ in SCHEMAS["tasks"]] + ["stale-subteam"]
    task_values[0] = "task1"
    task_values[4] = "Legacy task"
    task_csv = ",".join(task_header) + "\n" + ",".join(task_values) + "\n"
    task = parse_csv("tasks", task_csv)[0]
    assert task["task_id"] == "task1"
    assert task["title"] == "Legacy task"
    assert "subteam_id" not in task


def test_invitations_header_with_code_kind_round_trips():
    rows = [{
        "invitation_id": "i2",
        "team_id": "t1",
        "email": "*",
        "role": "member",
        "token_hash": "keyed-hash",
        "expires_at": "",
        "status": "pending",
        "department_id": "",
        "department_role": "volunteer",
        "code_kind": "team_code",
    }]
    content = serialize_rows("invitations", rows)
    assert content.splitlines()[0] == ",".join(SCHEMAS["invitations"])
    assert parse_csv("invitations", content) == rows
