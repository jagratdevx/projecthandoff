from __future__ import annotations

import secrets

from app.config import Settings
from app.security import hash_invite_code, hash_token
from app.services.csvstore import CsvStore

CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
CODE_LENGTH = 8


def generate_team_code() -> str:
    return "".join(secrets.choice(CODE_ALPHABET) for _ in range(CODE_LENGTH))


def looks_like_team_code(value: str) -> bool:
    normalized = "".join(ch for ch in value.strip().upper() if ch not in "- ")
    return len(normalized) == CODE_LENGTH and all(ch in CODE_ALPHABET for ch in normalized)


async def resolve_invitation(db: CsvStore, value: str, settings: Settings) -> tuple[dict | None, bool]:
    """Resolve a legacy token or a reusable team code. Returns (row, is_code)."""
    raw = value.strip()
    if not raw:
        return None, False
    token_hash = hash_token(raw)
    invites = await db.query("invitations")
    legacy = next(
        (row for row in invites if row.get("token_hash") == token_hash and row.get("code_kind", "") != "team_code"),
        None,
    )
    if legacy is not None:
        return legacy, False
    if looks_like_team_code(raw):
        code_hash = hash_invite_code(raw, settings.secret_key)
        code_row = next(
            (
                row for row in invites
                if row.get("code_kind") == "team_code" and row.get("token_hash") == code_hash
            ),
            None,
        )
        return code_row, True
    return None, False
