"""Small in-memory fixed-window rate limiter.

Used by the auth endpoints to blunt password guessing and verification-code
brute force without adding a dependency or a shared store. State is per
process: restarting the backend resets every bucket, which can only loosen a
limit for a moment and is acceptable for a single-process deployment.

Every operation is synchronous and guarded by a lock, so it is safe to call
from the async handlers (the critical sections never await).
"""

from __future__ import annotations

import math
import threading
import time
from collections import deque

# How many distinct keys we keep around before sweeping expired ones. Without
# this a client could grow the dict by spraying arbitrary email addresses.
_SWEEP_THRESHOLD = 10_000


def key(client_ip: str, email: str) -> str:
    """Bucket key: one limit per (client IP, normalised email) pair."""
    return f"{client_ip}|{email.lower().strip()}"


class FixedWindowLimiter:
    """Allow at most ``limit`` events per ``window_seconds`` for a given key."""

    def __init__(self, limit: int, window_seconds: float) -> None:
        if limit < 1:
            raise ValueError("limit must be at least 1")
        self.limit = limit
        self.window_seconds = float(window_seconds)
        self._events: dict[str, deque[float]] = {}
        self._lock = threading.Lock()

    def retry_after(self, bucket: str, *, now: float | None = None) -> int | None:
        """Return whole seconds to wait when blocked, or None when allowed.

        Checking does not consume an attempt; call :meth:`hit` when an attempt
        is actually made.
        """
        now = time.monotonic() if now is None else now
        with self._lock:
            events = self._events.get(bucket)
            if not events:
                return None
            self._expire(events, now)
            if not events:
                del self._events[bucket]
                return None
            if len(events) < self.limit:
                return None
            wait = events[0] + self.window_seconds - now
            return max(1, math.ceil(wait))

    def hit(self, bucket: str, *, now: float | None = None) -> None:
        """Record one attempt for ``bucket``."""
        now = time.monotonic() if now is None else now
        with self._lock:
            events = self._events.setdefault(bucket, deque())
            self._expire(events, now)
            events.append(now)
            if len(self._events) > _SWEEP_THRESHOLD:
                self._sweep(now)

    def clear(self, bucket: str) -> None:
        """Forget a bucket (a successful attempt resets the window)."""
        with self._lock:
            self._events.pop(bucket, None)

    def reset(self) -> None:
        with self._lock:
            self._events.clear()

    def _expire(self, events: deque[float], now: float) -> None:
        cutoff = now - self.window_seconds
        while events and events[0] <= cutoff:
            events.popleft()

    def _sweep(self, now: float) -> None:
        for bucket in list(self._events):
            events = self._events[bucket]
            self._expire(events, now)
            if not events:
                del self._events[bucket]


# Login: 5 failed sign-ins per (IP, email) per minute.
login_limiter = FixedWindowLimiter(limit=5, window_seconds=60)
# verify-email: 5 attempts per (IP, email) per 10 minutes.
verify_limiter = FixedWindowLimiter(limit=5, window_seconds=10 * 60)
# resend-verification: 3 requests per (IP, email) per 10 minutes.
resend_limiter = FixedWindowLimiter(limit=3, window_seconds=10 * 60)


def reset() -> None:
    """Clear every bucket. Tests only — never call this from a request."""
    login_limiter.reset()
    verify_limiter.reset()
    resend_limiter.reset()


__all__ = [
    "FixedWindowLimiter",
    "key",
    "login_limiter",
    "resend_limiter",
    "reset",
    "verify_limiter",
]
