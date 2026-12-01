"""Google Identity Services sign-in: verify an ID token, return its claims.

The token is verified against Google's tokeninfo endpoint (a network call is
never made at import time). Tests replace :func:`verify_google_token` or
``httpx.get``; no test touches the network.
"""

from __future__ import annotations

import threading
import time

import httpx

TOKENINFO_URL = "https://oauth2.googleapis.com/tokeninfo"
GOOGLE_ISSUERS = ("accounts.google.com", "https://accounts.google.com")
NONCE_TTL_SECONDS = 600

# Nonces are consumed exactly once so a captured ID token cannot be replayed
# within its lifetime. In-memory is enough: the app is a single process and a
# restart only means a token minted before it could be replayed until expiry —
# Google's own ``exp`` claim still bounds that window.
_used_nonces: dict[str, float] = {}
_nonce_lock = threading.Lock()


def _consume_nonce(nonce: str) -> bool:
    """Record a nonce for :data:`NONCE_TTL_SECONDS`; False if already used."""
    now = time.monotonic()
    with _nonce_lock:
        for key, expires_at in list(_used_nonces.items()):
            if expires_at <= now:
                _used_nonces.pop(key, None)
        if nonce in _used_nonces:
            return False
        _used_nonces[nonce] = now + NONCE_TTL_SECONDS
    return True


def reset_nonces() -> None:
    """Clear the one-time nonce store (used by tests)."""
    with _nonce_lock:
        _used_nonces.clear()


def verify_google_token(id_token: str, nonce: str, client_id: str) -> dict | None:
    """Return Google's claims for a valid ID token, or None.

    Every check the app cares about happens here: audience, issuer, verified
    email, expiry, the browser nonce claim and one-time nonce consumption.
    """
    client_id = (client_id or "").strip()
    id_token = (id_token or "").strip()
    nonce = (nonce or "").strip()
    if not client_id or not id_token or not nonce:
        return None

    try:
        response = httpx.get(TOKENINFO_URL, params={"id_token": id_token}, timeout=10.0)
    except httpx.HTTPError:
        return None
    if response.status_code != 200:
        return None
    try:
        claims = response.json()
    except (ValueError, TypeError):
        return None
    if not isinstance(claims, dict):
        return None

    if claims.get("aud") != client_id:
        return None
    if claims.get("iss") not in GOOGLE_ISSUERS:
        return None
    if str(claims.get("email_verified", "")).lower() not in ("true", "1"):
        return None
    try:
        expires = float(claims.get("exp"))
    except (TypeError, ValueError):
        return None
    if expires <= time.time():
        return None
    if claims.get("nonce") != nonce:
        return None
    email = claims.get("email")
    if not isinstance(email, str) or not email.strip():
        return None
    if not isinstance(claims.get("sub"), str) or not claims["sub"].strip():
        return None

    if not _consume_nonce(nonce):
        return None
    return claims


__all__ = ["verify_google_token", "reset_nonces", "TOKENINFO_URL", "GOOGLE_ISSUERS"]
