from __future__ import annotations

from fastapi import APIRouter, File, Form, HTTPException, UploadFile

from app.deps import CurrentUser, DbDep, SettingsDep, require_roles, require_team
from app.services.departments import has_full_access, visible_department_ids
from app.services.activity import ACTION_FILE_DELETED, ACTION_FILE_UPLOADED, log_activity
from app.services.csvstore import now_iso, new_id
from app.services.uploads import UploadValidationError, guess_mimetype, validate_upload

router = APIRouter(prefix="/api/attachments", tags=["attachments"])


def _attachment_department(
    attachment: dict, tasks: dict[str, dict], projects: dict[str, dict]
) -> str:
    """Department that governs visibility for an attachment.

    Mirrors task visibility: the linked task's department, falling back to its
    project's department. Project-only uploads use the project's department;
    event-only/team files stay team-wide.
    """
    task = tasks.get(attachment.get("task_id", ""), {})
    if task:
        return task.get("department_id", "") or projects.get(
            task.get("project_id", ""), {}
        ).get("department_id", "")
    project = projects.get(attachment.get("project_id", ""), {})
    return project.get("department_id", "")


def _require_department_visible(
    allowed: set[str] | None, department_id: str, detail: str = "Attachment not found"
) -> None:
    if department_id and allowed is not None and department_id not in allowed:
        raise HTTPException(status_code=404, detail=detail)


async def _get_attachment(db: DbDep, user: CurrentUser, attachment_id: str) -> dict:
    team_id = require_team(user)
    attachments = await db.query("attachments", team_id)
    attachment = next((a for a in attachments if a.get("attachment_id") == attachment_id), None)
    if attachment is None:
        raise HTTPException(status_code=404, detail="Attachment not found")
    tasks = {row.get("task_id", ""): row for row in await db.query("tasks", team_id)}
    projects = {row.get("project_id", ""): row for row in await db.query("projects", team_id)}
    allowed = await visible_department_ids(db, user, team_id)
    _require_department_visible(
        allowed, _attachment_department(attachment, tasks, projects)
    )
    return attachment


def _folder_for(team_id: str, project_id: str, event_id: str) -> str:
    if project_id:
        return f"Projects/{team_id}/{project_id}/files"
    if event_id:
        return f"Events/{team_id}/{event_id}/files"
    return f"TeamData/{team_id}/files"


@router.post("", status_code=201)
async def upload_attachment(
    user: CurrentUser,
    db: DbDep,
    settings: SettingsDep,
    file: UploadFile = File(...),
    task_id: str = Form(""),
    project_id: str = Form(""),
    event_id: str = Form(""),
) -> dict:
    team_id = require_team(user)
    if not (task_id or project_id or event_id):
        raise HTTPException(status_code=400, detail="An attachment must be linked to a task, project or event")

    tasks = await db.query("tasks", team_id)
    projects = await db.query("projects", team_id)
    events = await db.query("events", team_id)
    if task_id and not any(t.get("task_id") == task_id for t in tasks):
        raise HTTPException(status_code=404, detail="Task not found")
    if project_id and not any(p.get("project_id") == project_id for p in projects):
        raise HTTPException(status_code=404, detail="Project not found")
    if event_id and not any(e.get("event_id") == event_id for e in events):
        raise HTTPException(status_code=404, detail="Event not found")
    if task_id:
        task = next(t for t in tasks if t.get("task_id") == task_id)
        project_id = project_id or task.get("project_id", "")
        event_id = event_id or task.get("event_id", "")

    # Department visibility applies to uploads too: a member must not attach
    # files to a task/project they cannot see.
    allowed = await visible_department_ids(db, user, team_id)
    if task_id:
        project = next((p for p in projects if p.get("project_id") == project_id), {})
        department_id = task.get("department_id", "") or project.get("department_id", "")
        _require_department_visible(allowed, department_id, "Task not found")
    elif project_id:
        project = next((p for p in projects if p.get("project_id") == project_id), {})
        _require_department_visible(
            allowed, project.get("department_id", ""), "Project not found"
        )

    contents = await file.read()
    try:
        safe_name = validate_upload(file.filename or "", len(contents), settings)
    except UploadValidationError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc

    folder = _folder_for(team_id, project_id, event_id)
    await db.assert_writable(team_id)
    drive_file_id = await db.backend.upload_file(folder, safe_name, contents, guess_mimetype(safe_name))

    attachment = {
        "attachment_id": new_id(),
        "task_id": task_id,
        "project_id": project_id,
        "drive_file_id": drive_file_id,
        "file_name": safe_name,
        "uploaded_by": user["user_id"],
        "uploaded_at": now_iso(),
    }
    await db.insert("attachments", attachment, team_id)
    await log_activity(
        db, team_id=team_id, project_id=project_id, task_id=task_id,
        action=ACTION_FILE_UPLOADED, description=f"{user['name']} uploaded {safe_name}",
        user_id=user["user_id"],
    )
    return attachment


@router.get("")
async def list_attachments(user: CurrentUser, db: DbDep, task_id: str = "", project_id: str = "") -> list[dict]:
    team_id = require_team(user)
    attachments = await db.query("attachments", team_id)
    if task_id:
        attachments = [a for a in attachments if a.get("task_id") == task_id]
    if project_id:
        attachments = [a for a in attachments if a.get("project_id") == project_id]

    # Enrich for the admin "Files" view: a teacher should see what a file is
    # attached to, who uploaded it and which department owns it — not raw ids.
    tasks = {row.get("task_id", ""): row for row in await db.query("tasks", team_id)}
    projects = {row.get("project_id", ""): row for row in await db.query("projects", team_id)}

    # Department-scoped members only see files attached to work they can see.
    allowed = await visible_department_ids(db, user, team_id)
    if allowed is not None:
        visible = []
        for attachment in attachments:
            department_id = _attachment_department(attachment, tasks, projects)
            if not department_id or department_id in allowed:
                visible.append(attachment)
        attachments = visible
    events = {row.get("event_id", ""): row for row in await db.query("events", team_id)}
    departments = {row.get("department_id", ""): row for row in await db.query("departments", team_id)}
    users = {row.get("user_id", ""): row for row in await db.query("users")}

    result = []
    for attachment in attachments:
        task = tasks.get(attachment.get("task_id", ""), {})
        project = projects.get(attachment.get("project_id", ""), {})
        event = events.get(attachment.get("event_id", ""), {})
        department_id = (
            task.get("department_id", "")
            or project.get("department_id", "")
            or ""
        )
        result.append({
            **attachment,
            "uploader_name": users.get(attachment.get("uploaded_by", ""), {}).get("name", ""),
            "task_title": task.get("title", ""),
            "project_name": project.get("name", ""),
            "event_name": event.get("name", ""),
            "department_id": department_id,
            "department_name": departments.get(department_id, {}).get("name", ""),
        })
    return sorted(result, key=lambda a: a.get("uploaded_at", ""), reverse=True)


@router.get("/{attachment_id}/download")
async def download_attachment(attachment_id: str, user: CurrentUser, db: DbDep) -> dict:
    team_id = require_team(user)
    attachment = await _get_attachment(db, user, attachment_id)
    data = await db.backend.download_file(attachment["drive_file_id"], team_id)
    from fastapi import Response

    return Response(
        content=data,
        media_type=guess_mimetype(attachment["file_name"]),
        headers={"Content-Disposition": f'attachment; filename="{attachment["file_name"]}"'},
    )


@router.delete("/{attachment_id}")
async def delete_attachment(attachment_id: str, user: CurrentUser, db: DbDep) -> dict:
    team_id = require_team(user)
    attachment = await _get_attachment(db, user, attachment_id)
    if attachment.get("uploaded_by") != user["user_id"] and not has_full_access(user):
        raise HTTPException(status_code=403, detail="Only the uploader or team admins can delete this file")

    try:
        await db.assert_writable(team_id)
        await db.backend.delete_file(attachment["drive_file_id"], team_id)
    except Exception:
        pass  # drive file already gone; still remove the row

    def fn(rows: list[dict]) -> list[dict]:
        return [r for r in rows if r.get("attachment_id") != attachment_id]

    await db.mutate("attachments", fn, team_id)
    await log_activity(
        db, team_id=team_id, project_id=attachment.get("project_id", ""), task_id=attachment.get("task_id", ""),
        action=ACTION_FILE_DELETED, description=f"{user['name']} deleted {attachment['file_name']}",
        user_id=user["user_id"],
    )
    return {"ok": True}
