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


def _send_account_exists_sync(to_email: str, settings: Settings) -> None:
    message = EmailMessage()
    message["Subject"] = "You already have a ProjectHandoff account"
    message["From"] = settings.smtp_from
    message["To"] = to_email
    message.set_content(
        "Someone tried to create a ProjectHandoff account with this email address, "
        "but one already exists.\n"
        "If that was you, sign in as usual — or use the password reset flow if you "
        "have forgotten your password. No action is needed otherwise."
    )
    with smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=10) as smtp:
        if settings.smtp_use_tls:
            smtp.starttls()
        if settings.smtp_username:
            smtp.login(settings.smtp_username, settings.smtp_password)
        smtp.send_message(message)


async def send_account_exists(to_email: str, settings: Settings) -> None:
    """Tell the address owner an account already exists (no code attached).

    Registration must not reveal in its response whether an address is known;
    this email lets the real owner act without leaking anything to the caller.
    In development it is only logged.
    """
    if not settings.smtp_configured:
        logger.info("Account already exists for %s (SMTP not configured)", to_email)
        return
    try:
        await asyncio.to_thread(_send_account_exists_sync, to_email, settings)
    except Exception as exc:  # noqa: BLE001 — mail is best effort
        logger.warning("Could not send account-exists email to %s: %s", to_email, exc)


__all__ = ["send_account_exists", "send_verification_code"]
