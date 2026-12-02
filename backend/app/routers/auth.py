from __future__ import annotations

import hmac
import secrets
import time
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, HTTPException, Request

from app.auth_google import verify_google_token
from app.deps import CurrentUser, DbDep, SettingsDep, invalidate_user_cache
from app.schemas.api import (
    AccountResetIn, EmailResendIn, EmailVerifyIn, GoogleSignInIn, InviteAcceptIn, LoginIn,
    PasswordChangeIn, ProfileUpdateIn, RegisterIn,
)
from app.security import create_token, hash_invite_code, hash_password, verify_password
from app.services import ratelimit
from app.services.activity import ACTION_MEMBER_JOINED
from app.services.csvstore import now_iso, new_id
from app.services.drive.base import DriveError
from app.services.drive_share import share_resources_with_member
from app.services.mailer import send_account_exists, send_verification_code
from app.services.memberships import (
    active_memberships as active_team_memberships,
    add_team_membership as add_membership_record,
    memberships_for_user as team_memberships_for_user,
    set_current_membership,
)
from app.services.departments import add_membership, get_department, memberships_for
from app.services.invite_codes import resolve_invitation

import logging

logger = logging.getLogger("projecthandoff")

router = APIRouter(prefix="/api/auth", tags=["auth"])


def _client_key(request: Request, email: str) -> str:
    """Rate-limit bucket for this request.

    Keyed on the account, not the transport peer: uvicorn's proxy-header
    middleware rewrites ``request.client.host`` from an attacker-supplied
    ``X-Forwarded-For`` when the peer is localhost (common behind a tunnel), so
    any IP-based bucket is spoofable. The account itself is the resource being
    protected, and an attacker cannot rotate it without knowing the email.
    """
    return ratelimit.key("account", email)


def _too_many(detail: str, retry_after: int) -> HTTPException:
    return HTTPException(
        status_code=429,
        detail=detail,
        headers={"Retry-After": str(retry_after)},
    )


def _make_token(settings: SettingsDep, user: dict) -> str:
    return create_token(
        {
            "sub": user["user_id"],
            "team": user.get("team_id", ""),
            "role": user.get("role", "member"),
            "iat": int(time.time()),
            "exp": int(time.time()) + settings.token_ttl_hours * 3600,
        },
        settings.secret_key,
    )


# ---------------------------------------------------------------------------
# Email verification
# ---------------------------------------------------------------------------

VERIFICATION_CODE_TTL_MINUTES = 15
RESEND_COOLDOWN_SECONDS = 60

# One resend per email per minute. In-memory is sufficient for a single-process
# app; the window is short and losing it on restart only loosens the limit.
_resend_last: dict[str, float] = {}


def _new_verification_code() -> str:
    return f"{secrets.randbelow(1_000_000):06d}"


def _code_hash(code: str, settings: SettingsDep) -> str:
    # Keyed HMAC: a 6-digit code must not be brute-forceable from a leaked CSV.
    return hash_invite_code(code, settings.secret_key)


def _verification_payload(settings: SettingsDep, code: str) -> dict:
    payload = {"verification_required": True}
    if not settings.smtp_configured:
        # Development convenience only: production never echoes the code.
        payload["dev_code"] = code
    return payload


async def _issue_verification_code(db: DbDep, settings: SettingsDep, email: str, user_id: str) -> str:
    """Store a fresh signup code (hashed) and email it."""
    code = _new_verification_code()
    await db.insert(
        "email_verifications",
        {
            "email": email,
            "user_id": user_id,
            "purpose": "signup",
            "token_hash": _code_hash(code, settings),
            "expires_at": (
                datetime.now(timezone.utc) + timedelta(minutes=VERIFICATION_CODE_TTL_MINUTES)
            ).isoformat(),
            "used": "0",
            "created_at": now_iso(),
        },
    )
    await send_verification_code(email, code, settings)
    return code


def _is_unverified(user: dict) -> bool:
    """Only an explicit "0" counts as unverified.

    Rows written before email verification existed have an empty/missing
    column and must keep working (grandfathered as verified).
    """
    return (user.get("email_verified") or "").strip() == "0"


async def _invalidate_open_codes(db: DbDep, email: str) -> None:
    """Mark outstanding signup codes for an address as used."""

    def invalidate(records: list[dict]) -> list[dict]:
        for item in records:
            if (
                item.get("email", "").lower() == email
                and item.get("purpose") == "signup"
                and item.get("used") != "1"
            ):
                item["used"] = "1"
        return records

    await db.mutate("email_verifications", invalidate)


async def _register_existing(db: DbDep, settings: SettingsDep, email: str) -> dict:
    """Respond to a signup for an address that is already known.

    Always the same status and shape as a fresh signup so the endpoint cannot
    be used to enumerate accounts. Unverified accounts get a new code;
    verified accounts get a "you already have an account" email instead.
    """
    users = await db.query("users")
    user = next((u for u in users if u.get("email", "").lower() == email), None)
    if user is None:
        # The row vanished between our checks: stay quiet and create nothing.
        return {"verification_required": True}
    if _is_unverified(user):
        await _invalidate_open_codes(db, email)
        code = await _issue_verification_code(db, settings, email, user["user_id"])
        return _verification_payload(settings, code)
    await send_account_exists(email, settings)
    return {"verification_required": True}


@router.post("/register", status_code=201)
async def register(payload: RegisterIn, db: DbDep, settings: SettingsDep) -> dict:
    email = payload.email.lower().strip()

    users = await db.query("users")
    if any(u.get("email", "").lower() == email for u in users):
        return await _register_existing(db, settings, email)

    team_id, role = "", "member"
    department_id, department_role = "", "volunteer"
    if payload.invite_token:
        invite, is_code = await resolve_invitation(db, payload.invite_token, settings)
        if invite is None or invite.get("status") != "pending":
            raise HTTPException(status_code=400, detail="This invitation is invalid or has already been used")
        if not is_code and invite.get("expires_at") and invite["expires_at"] < now_iso():
            raise HTTPException(status_code=400, detail="This invitation has expired")
        if not is_code and invite.get("email", "").lower() != email:
            raise HTTPException(status_code=400, detail="This invitation was issued for a different email address")
        teams = await db.query("teams")
        team = next((t for t in teams if t.get("team_id") == invite["team_id"] and t.get("status") == "active"), None)
        if team is None:
            raise HTTPException(status_code=400, detail="The invited team no longer exists")
        team_id, role = invite["team_id"], invite["role"]
        department_id = invite.get("department_id", "")
        department_role = invite.get("department_role", "") or "volunteer"
        if department_id and await get_department(db, team_id, department_id) is None:
            raise HTTPException(status_code=400, detail="This invitation points to a department that no longer exists")

        if not is_code:
            def consume(rows: list[dict]) -> list[dict]:
                for row in rows:
                    if row.get("invitation_id") == invite["invitation_id"]:
                        row["status"] = "accepted"
                return rows

            await db.mutate("invitations", consume)

    user_id = new_id()
    user = {
        "user_id": user_id,
        "name": payload.name.strip(),
        "email": email,
        "role": role,
        "team_id": team_id,
        "joined_at": now_iso(),
        "status": "active",
        # New accounts prove ownership of the address before they can log in.
        "email_verified": "0",
    }

    def add_user(rows: list[dict]) -> list[dict]:
        # Re-check inside the serialized write: a concurrent signup for the
        # same address must not create a second account.
        if any(row.get("email", "").lower() == email for row in rows):
            return rows
        rows.append(user)
        created["ok"] = True
        return rows

    created = {"ok": False}
    await db.mutate("users", add_user)
    if not created["ok"]:
        return await _register_existing(db, settings, email)

    await db.insert(
        "credentials",
        {"user_id": user_id, "password_hash": hash_password(payload.password), "created_at": now_iso()},
    )
    if team_id:
        await db.ensure_team(team_id)
        is_current = not await active_team_memberships(db, user_id)
        await add_membership_record(
            db, user_id=user_id, team_id=team_id, email=email,
            role=role, state="active", is_current=is_current,
        )
        if is_current:
            await set_current_membership(db, user_id, team_id)
        if department_id:
            await add_membership(db, team_id, department_id, user_id, department_role, "")
        await _log_join(db, team_id, user)
        from app.services.drive.google_drive import GoogleDriveBackend

        if team and team.get("drive_folder_id"):
            # Members can see shared resources, never the app-data root.
            await share_resources_with_member(db, team_id, email)
    invalidate_user_cache(user_id)
    code = await _issue_verification_code(db, settings, email, user_id)

    # No session is handed out before the address is verified: the caller must
    # complete /verify-email, which signs the account in.
    return _verification_payload(settings, code)


async def _log_join(db: DbDep, team_id: str, user: dict) -> None:
    from app.services.activity import log_activity

    await log_activity(
        db,
        team_id=team_id,
        action=ACTION_MEMBER_JOINED,
        description=f"{user['name']} joined the team",
        user_id=user["user_id"],
    )


@router.post("/login")
async def login(payload: LoginIn, request: Request, db: DbDep, settings: SettingsDep) -> dict:
    email = payload.email.lower().strip()
    bucket = _client_key(request, email)
    wait = ratelimit.login_limiter.retry_after(bucket)
    if wait is not None:
        raise _too_many(f"Too many sign-in attempts. Try again in {wait} seconds.", wait)

    users = await db.query("users")
    user = next((u for u in users if u.get("email", "").lower() == email), None)
    if user is None:
        ratelimit.login_limiter.hit(bucket)
        raise HTTPException(status_code=401, detail="Invalid email or password")
    creds = await db.query("credentials")
    cred = next((c for c in creds if c.get("user_id") == user["user_id"]), None)
    if cred is None or not verify_password(payload.password, cred.get("password_hash", "")):
        ratelimit.login_limiter.hit(bucket)
        raise HTTPException(status_code=401, detail="Invalid email or password")
    if user.get("status") != "active":
        ratelimit.login_limiter.hit(bucket)
        raise HTTPException(status_code=403, detail="This account is inactive")
    if _is_unverified(user) and not settings.allow_unverified_login:
        ratelimit.login_limiter.hit(bucket)
        raise HTTPException(status_code=403, detail="Email not verified")
    ratelimit.login_limiter.clear(bucket)
    return {"token": _make_token(settings, user), "user": user}


@router.post("/verify-email")
async def verify_email(payload: EmailVerifyIn, request: Request, db: DbDep, settings: SettingsDep) -> dict:
    """Consume a signup code, mark the account verified and sign the user in."""
    email = payload.email.lower().strip()
    bucket = _client_key(request, email)
    wait = ratelimit.verify_limiter.retry_after(bucket)
    if wait is not None:
        raise _too_many(f"Too many verification attempts. Try again in {wait} seconds.", wait)

    code = payload.code.strip()
    now = now_iso()
    rows = await db.query("email_verifications")
    candidates = [
        row for row in rows
        if row.get("email", "").lower() == email
        and row.get("purpose") == "signup"
        and row.get("used") != "1"
        and (row.get("expires_at") or "") > now
    ]
    if not candidates:
        ratelimit.verify_limiter.hit(bucket)
        raise HTTPException(status_code=400, detail="This verification code is invalid or has expired")
    record = max(candidates, key=lambda row: row.get("created_at", ""))
    if not hmac.compare_digest(record.get("token_hash", ""), _code_hash(code, settings)):
        ratelimit.verify_limiter.hit(bucket)
        raise HTTPException(status_code=400, detail="This verification code is invalid or has expired")

    user_id = record.get("user_id", "")

    def mark_used(records: list[dict]) -> list[dict]:
        for item in records:
            if item.get("verification_id") == record.get("verification_id"):
                item["used"] = "1"
        return records

    await db.mutate("email_verifications", mark_used)

    verified: dict = {}

    def mark_verified(users: list[dict]) -> list[dict]:
        for row in users:
            if row.get("user_id") == user_id:
                row["email_verified"] = "1"
                verified.update(row)
                return users
        raise HTTPException(status_code=404, detail="User not found")

    await db.mutate("users", mark_verified)
    invalidate_user_cache(user_id)
    ratelimit.verify_limiter.clear(bucket)
    return {"token": _make_token(settings, verified), "user": verified}


@router.post("/resend-verification")
async def resend_verification(payload: EmailResendIn, request: Request, db: DbDep, settings: SettingsDep) -> dict:
    email = payload.email.lower().strip()
    bucket = _client_key(request, email)
    wait = ratelimit.resend_limiter.retry_after(bucket)
    if wait is not None:
        raise _too_many(f"Too many verification requests. Try again in {wait} seconds.", wait)

    now = time.monotonic()
    last = _resend_last.get(email)
    if last is not None and now - last < RESEND_COOLDOWN_SECONDS:
        raise HTTPException(
            status_code=429,
            detail="Please wait a minute before requesting another code",
            headers={"Retry-After": str(RESEND_COOLDOWN_SECONDS)},
        )

    # Count the request before looking the address up: probing unknown
    # addresses must cost the same budget as real ones.
    ratelimit.resend_limiter.hit(bucket)

    users = await db.query("users")
    user = next((u for u in users if u.get("email", "").lower() == email), None)
    if user is None or not _is_unverified(user):
        # Unknown and already-verified addresses get the same quiet 200: the
        # response must not reveal whether an account exists.
        return {"verification_required": True}

    _resend_last[email] = now
    await _invalidate_open_codes(db, email)
    code = await _issue_verification_code(db, settings, email, user["user_id"])
    return _verification_payload(settings, code)


@router.get("/google/config")
async def google_config(settings: SettingsDep) -> dict:
    """Public: lets the frontend render the Google button without build-time env."""
    return {"enabled": bool(settings.google_signin_id), "client_id": settings.google_signin_id}


@router.post("/google")
async def google_sign_in(payload: GoogleSignInIn, db: DbDep, settings: SettingsDep) -> dict:
    """Verify a Google ID token, provision the account if needed, sign in."""
    claims = verify_google_token(payload.id_token, payload.nonce, settings.google_client_id)
    if not claims:
        raise HTTPException(status_code=401, detail="Google sign-in could not be verified")

    email = str(claims.get("email", "")).lower().strip()
    users = await db.query("users")
    user = next((u for u in users if u.get("email", "").lower() == email), None)

    if user is None:
        name = str(claims.get("name") or "").strip() or email.split("@", 1)[0]
        user = {
            "user_id": new_id(),
            "name": name[:80],
            "email": email,
            "role": "member",
            "team_id": "",
            "joined_at": now_iso(),
            "status": "active",
            "email_verified": "1",
        }

        def add_user(rows: list[dict]) -> list[dict]:
            rows.append(user)
            return rows

        await db.mutate("users", add_user)
        invalidate_user_cache(user["user_id"])
    else:
        if user.get("status") != "active":
            raise HTTPException(status_code=403, detail="This account is inactive")
        if user.get("email_verified") != "1":
            # A Google-verified address also verifies an existing password account.
            def mark_verified(rows: list[dict]) -> list[dict]:
                for row in rows:
                    if row.get("user_id") == user["user_id"]:
                        row["email_verified"] = "1"
                        user.clear()
                        user.update(row)
                        break
                return rows

            await db.mutate("users", mark_verified)
            invalidate_user_cache(user["user_id"])

    return {"token": _make_token(settings, user), "user": user}


@router.post("/invitations/accept")
async def accept_invitation(payload: InviteAcceptIn, user: CurrentUser, db: DbDep, settings: SettingsDep) -> dict:
    """Let an existing account use an invite link or a reusable team code."""
    email = user.get("email", "").lower().strip()
    invite, is_code = await resolve_invitation(db, payload.invite_token, settings)
    if invite is None or invite.get("status") != "pending":
        raise HTTPException(status_code=400, detail="This invitation is invalid or has already been used")
    if not is_code and invite.get("expires_at") and invite["expires_at"] < now_iso():
        raise HTTPException(status_code=400, detail="This invitation has expired")
    if not is_code and invite.get("email", "").lower() != email:
        raise HTTPException(status_code=400, detail="This invitation was issued for a different email address")

    team_id = invite["team_id"]
    teams = await db.query("teams")
    if not any(t.get("team_id") == team_id and t.get("status") == "active" for t in teams):
        raise HTTPException(status_code=400, detail="The invited team no longer exists")
    active = await active_team_memberships(db, user["user_id"])
    if active and any(row.get("team_id") != team_id for row in active):
        raise HTTPException(status_code=409, detail="You already belong to a different active team")
    joining_new_team = not active

    department_id = invite.get("department_id", "")
    department_role = invite.get("department_role", "") or "volunteer"
    if department_id and await get_department(db, team_id, department_id) is None:
        raise HTTPException(status_code=400, detail="This invitation points to a department that no longer exists")

    if is_code and not joining_new_team:
        # Reusable codes stay valid; accepting again must not add a second membership.
        if department_id:
            await add_membership(db, team_id, department_id, user["user_id"], department_role, "")
        return {"ok": True, "team_id": team_id, "department_id": department_id}

    if not is_code:
        def consume(rows: list[dict]) -> list[dict]:
            for row in rows:
                if row.get("invitation_id") == invite["invitation_id"]:
                    row["status"] = "accepted"
            return rows

        await db.mutate("invitations", consume)
    if joining_new_team:
        def join_team(rows: list[dict]) -> list[dict]:
            for row in rows:
                if row.get("user_id") == user["user_id"]:
                    row["team_id"] = team_id
                    row["role"] = invite.get("role", "member")
            return rows

        await db.mutate("users", join_team)
        invalidate_user_cache(user["user_id"])
    await add_membership_record(
        db, user_id=user["user_id"], team_id=team_id, email=email,
        role=invite.get("role", "member"), state="active",
        is_current=joining_new_team,
    )
    if joining_new_team:
        await set_current_membership(db, user["user_id"], team_id)
    team_row = next((t for t in await db.query("teams") if t.get("team_id") == team_id), None)
    if team_row and team_row.get("drive_folder_id"):
        await share_resources_with_member(db, team_id, email)
    if department_id:
        await add_membership(db, team_id, department_id, user["user_id"], department_role, "")
    await _log_join(db, team_id, user)
    return {"ok": True, "team_id": team_id, "department_id": department_id}


@router.post("/account/reset")
async def reset_account(payload: AccountResetIn, user: CurrentUser, db: DbDep) -> dict:
    """Recovery path: detach an account from all teams without deleting its history."""
    if payload.email.lower().strip() != user.get("email", "").lower().strip():
        raise HTTPException(status_code=400, detail="The email does not match this account")
    if not payload.confirm:
        raise HTTPException(status_code=422, detail="Account reset must be confirmed")

    team_id = user.get("team_id", "")
    if team_id and user.get("role") in ("owner", "teacher"):
        teams = {t.get("team_id", ""): t for t in await db.query("teams")}
        if teams.get(team_id, {}).get("status") == "active":
            overseers = [
                u for u in await db.query("users")
                if u.get("team_id") == team_id and u.get("role") in ("owner", "teacher")
            ]
            if len(overseers) <= 1:
                raise HTTPException(
                    status_code=409,
                    detail="Complete the team or assign another overseer before resetting this account",
                )

    def detach(rows: list[dict]) -> list[dict]:
        for row in rows:
            if row.get("user_id") == user["user_id"]:
                row["team_id"] = ""
                row["role"] = "member"
        return rows

    def remove_memberships(rows: list[dict]) -> list[dict]:
        for row in rows:
            if row.get("user_id") == user["user_id"]:
                row["state"] = "removed"
                row["is_current"] = "0"
        return rows

    await db.mutate("users", detach)
    await db.mutate("team_memberships", remove_memberships)
    invalidate_user_cache(user["user_id"])
    return {"ok": True, "team_id": ""}


@router.get("/me")
async def me(user: CurrentUser, db: DbDep) -> dict:
    all_teams = await db.query("teams")
    team_names = {t.get("team_id", ""): t for t in all_teams}
    team_id = user.get("team_id", "")
    team = team_names.get(team_id) if team_id else None

    departments = []
    if team_id:
        dept_memberships = await memberships_for(db, team_id, user["user_id"])
        dept_names = {
            row.get("department_id", ""): row.get("name", "")
            for row in await db.query("departments", team_id)
        }
        departments = [
            {"department_id": sid, "name": dept_names.get(sid, ""), "role": role}
            for sid, role in sorted(
                dept_memberships.items(),
                key=lambda item: dept_names.get(item[0], "").casefold(),
            )
        ]

    memberships = await team_memberships_for_user(db, user["user_id"])
    team_rows = []
    for item in memberships:
        team_info = team_names.get(item.get("team_id", ""))
        if team_info is None or item.get("state") == "removed":
            continue
        team_rows.append({
            "team_id": item["team_id"],
            "name": team_info.get("name", ""),
            "description": team_info.get("description", ""),
            "status": team_info.get("status", ""),
            "role": item.get("role", ""),
            "state": item.get("state", ""),
            "is_current": item.get("is_current") == "1",
            "joined_at": item.get("joined_at", ""),
        })
    can_create_team = not await active_team_memberships(db, user["user_id"])
    return {
        "user": user,
        "team": team,
        "departments": departments,
        "teams": team_rows,
        "can_create_team": can_create_team,
    }


@router.patch("/me")
async def update_me(payload: ProfileUpdateIn, user: CurrentUser, db: DbDep) -> dict:
    def fn(rows: list[dict]) -> list[dict]:
        for row in rows:
            if row.get("user_id") == user["user_id"]:
                row["name"] = payload.name.strip()
                return rows
        raise HTTPException(status_code=404, detail="User not found")

    await db.mutate("users", fn)
    invalidate_user_cache(user["user_id"])
    return {"user": {**user, "name": payload.name.strip()}}


@router.post("/password")
async def change_password(payload: PasswordChangeIn, user: CurrentUser, db: DbDep) -> dict:
    creds = await db.query("credentials")
    cred = next((c for c in creds if c.get("user_id") == user["user_id"]), None)
    if cred is None or not verify_password(payload.current_password, cred.get("password_hash", "")):
        raise HTTPException(status_code=400, detail="Current password is incorrect")

    def fn(rows: list[dict]) -> list[dict]:
        for row in rows:
            if row.get("user_id") == user["user_id"]:
                row["password_hash"] = hash_password(payload.new_password)
                return rows
        raise HTTPException(status_code=404, detail="Credential row missing")

    await db.mutate("credentials", fn)
    return {"ok": True}
