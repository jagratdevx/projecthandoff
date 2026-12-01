"""Transactional email for verification codes.

Development (``smtp_host`` unset): the code is logged and returned so the
caller can echo it in dev responses. Production: sending happens in a worker
thread and a failure is logged, never raised — a flaky mail server must not
turn a successful registration into a 500.
"""

from __future__ import annotations

import asyncio
import logging
import smtplib
from email.message import EmailMessage

from app.config import Settings

logger = logging.getLogger("projecthandoff")


def _send_sync(to_email: str, code: str, settings: Settings) -> None:
    message = EmailMessage()
    message["Subject"] = "Your ProjectHandoff verification code"
    message["From"] = settings.smtp_from
    message["To"] = to_email
    message.set_content(
        f"Your ProjectHandoff verification code is {code}.\n"
        "It expires in 15 minutes. If you did not create an account, ignore this email."
    )
    with smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=10) as smtp:
        if settings.smtp_use_tls:
            smtp.starttls()
        if settings.smtp_username:
            smtp.login(settings.smtp_username, settings.smtp_password)
        smtp.send_message(message)


async def send_verification_code(to_email: str, code: str, settings: Settings) -> str | None:
    """Deliver ``code`` to ``to_email``.

    Returns the code only when SMTP is not configured (development), so the
    caller can surface it locally. In production always returns None and never
    raises.
    """
    if not settings.smtp_configured:
        logger.info("Email verification code for %s is %s (SMTP not configured)", to_email, code)
        return code
    try:
        await asyncio.to_thread(_send_sync, to_email, code, settings)
    except Exception as exc:  # noqa: BLE001 — mail is best effort
        logger.warning("Could not send verification email to %s: %s", to_email, exc)
    return None


__all__ = ["send_verification_code"]
