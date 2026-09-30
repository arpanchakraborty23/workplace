from __future__ import annotations

import resend

from app.core.events import event_bus
from app.services.cache import invalidate_table

"""Shared notification helper — pushes in-app + optional Resend email."""


import asyncio
import logging
import sys

from sqlalchemy import select as sa_select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.exceptions import CustomException
from app.models.hr import Notification, NotificationPreference
from app.models.user import Profile

logger = logging.getLogger("markom.notifications")


# ─── Email templates (dict-driven) ──────────────────────────────
def _wrap_html(content: str) -> str:
    return (
        '<div style="color: black; font-family: sans-serif;">'
        '<img src="{app_url}/markom-logo.png" alt="Markom" style="height: 40px; margin-bottom: 20px; display: block;" />'
        f"{content}"
        "</div>"
    )


EMAIL_TEMPLATES: dict[str, dict[str, str]] = {
    "task_assigned": {
        "subject": "Task assigned to you — {title}",
        "html": _wrap_html(
            "<p>Hi {name},</p><p>You have been assigned a new task:</p>"
            "<p><strong>{title}</strong></p>"
            '<p><a href="{app_url}/tasks">View Tasks</a></p>'
        ),
    },
    "task_comment": {
        "subject": "New comment on {title}",
        "html": _wrap_html(
            "<p>Hi {name},</p><p>{actor} commented on <strong>{title}</strong>:</p>"
            "<p><em>{comment}</em></p>"
            '<p><a href="{app_url}/tasks">View Task</a></p>'
        ),
    },
    "leave_request": {
        "subject": "Leave request from {actor}",
        "html": _wrap_html(
            "<p>Hi {name},</p><p>{actor} has submitted a leave request:</p>"
            "<p><strong>{leave_type}</strong> · {from_date} → {to_date} ({days}d)</p>"
            '<p><a href="{app_url}/leaves">Review</a></p>'
        ),
    },
    "leave_approved": {
        "subject": "Your leave has been approved",
        "html": _wrap_html(
            "<p>Hi {name},</p><p>Your <strong>{leave_type}</strong> request "
            "({from_date} → {to_date}) has been <strong>approved</strong>.</p>"
            '<p><a href="{app_url}/leaves">View Leaves</a></p>'
        ),
    },
    "leave_rejected": {
        "subject": "Your leave has been rejected",
        "html": _wrap_html(
            "<p>Hi {name},</p><p>Your <strong>{leave_type}</strong> request "
            "({from_date} → {to_date}) has been <strong>rejected</strong>.</p>"
            '<p><a href="{app_url}/leaves">View Leaves</a></p>'
        ),
    },
    "meeting_invite": {
        "subject": "Meeting: {title}",
        "html": _wrap_html(
            "<p>Hi {name},</p><p>You've been invited to <strong>{title}</strong>.</p>"
            '<p><a href="{app_url}/meetings?room={room}">Join Meeting</a></p>'
        ),
    },
    "daily_meeting": {
        "subject": "Daily Meeting: {title} at {time} IST",
        "html": _wrap_html(
            "<p>Hi {name},</p><p>A recurring daily meeting <strong>{title}</strong> has been scheduled at <strong>{time} IST</strong> ({recurrence}).</p>"
            "<p>Host: {actor}</p>"
            '<p><a href="{app_url}/meetings?room={room}">Join Meeting Room</a></p>'
        ),
    },
    "daily_meeting_reminder": {
        "subject": "Reminder: Meeting {title} today at {time} IST",
        "html": _wrap_html(
            "<p>Hi {name},</p><p>Your meeting <strong>{title}</strong> is scheduled for today at <strong>{time} IST</strong>.</p>"
            '<p><a href="{app_url}/meetings?room={room}">Join Meeting Room</a></p>'
        ),
    },
    "call_incoming": {
        "subject": "Incoming call from {actor}",
        "html": _wrap_html(
            "<p>Hi {name},</p><p><strong>{actor}</strong> is calling you.</p>"
            '<p><a href="{app_url}/meetings?room={room}">Answer Call</a></p>'
        ),
    },
}


def _send_resend_email(to: str, subject: str, html: str) -> dict:
    """Send via Resend; graceful fallback in dev mode."""
    if not settings.resend_api_key:
        logger.info(f"[dev email] to={to} subject={subject}")
        return {"id": "dev-mock", "to": to}
    try:
        resend.api_key = settings.resend_api_key
        resp = resend.Emails.send(
            {
                "from": settings.resend_from_email,
                "to": [to],
                "subject": subject,
                "html": html,
            }
        )
        return {"id": getattr(resp, "id", None), "to": to}
    except Exception as e:
        raise CustomException(e, sys) from e


async def _send_resend_email_async(to: str, subject: str, html: str) -> dict:
    """Async wrapper for Resend email — runs in background."""
    return await asyncio.to_thread(_send_resend_email, to, subject, html)


# ─── Preference → email toggle mapping ───────────────────────────
_PREF_MAP: dict[str, str] = {
    "task_assigned": "email_on_assignment",
    "task_comment": "email_on_comment",
    "leave_request": "email_on_assignment",
    "leave_approved": "email_on_status_change",
    "leave_rejected": "email_on_status_change",
    "meeting_invite": "email_on_assignment",
    "daily_meeting": "email_on_assignment",
    "daily_meeting_reminder": "email_on_assignment",
    "call_incoming": "email_on_assignment",
}


async def _should_send_email(db: AsyncSession, user_id: str, kind: str) -> bool:
    """Check NotificationPreference; default True if no pref row exists."""
    pref_key = _PREF_MAP.get(kind)
    if not pref_key:
        return True
    try:
        row = (
            (
                await db.execute(
                    sa_select(NotificationPreference).where(
                        NotificationPreference.user_id == user_id
                    )
                )
            )
            .scalars()
            .first()
        )
        if row is None:
            return True  # no prefs yet → send by default
        return getattr(row, pref_key, True)
    except Exception:
        return True


async def _get_user_email_and_name(db: AsyncSession, user_id: str) -> tuple[str, str]:
    """Return (email, full_name) for a user_id."""
    prof = (
        (await db.execute(sa_select(Profile).where(Profile.user_id == user_id))).scalars().first()
    )
    if prof:
        return prof.email or "", prof.full_name or "there"
    return "", "there"


# ─── Public API ──────────────────────────────────────────────────


async def create_notification(
    db: AsyncSession,
    *,
    user_id: str,
    title: str,
    body: str = "",
    kind: str = "info",
    link: str = "",
    # Optional email template vars — if provided, an email is sent
    email_kind: str | None = None,
    email_vars: dict[str, str] | None = None,
    email_actor: str = "",
) -> Notification:
    """Insert an in-app notification and optionally send an email via Resend."""
    n = Notification(user_id=user_id, title=title, body=body, kind=kind, link=link)
    db.add(n)
    await db.flush()

    try:
        await invalidate_table("notifications", user_id)
        await event_bus.broadcast("notifications", "insert", n.id)
    except Exception as e:
        logger.debug(f"Notification cache/event broadcast error: {e}")

    # Attempt email delivery — background, non-blocking
    if email_kind and email_kind in EMAIL_TEMPLATES:
        try:
            if await _should_send_email(db, user_id, email_kind):
                email, name = await _get_user_email_and_name(db, user_id)
                if email:
                    tpl = EMAIL_TEMPLATES[email_kind]
                    vars_merged = {
                        "name": name,
                        "app_url": settings.app_url,
                        "actor": email_actor,
                        **(email_vars or {}),
                    }
                    subject = tpl["subject"].format(**vars_merged)
                    html = tpl["html"].format(**vars_merged)
                    # Fire-and-forget background email
                    asyncio.create_task(_send_resend_email_async(email, subject, html))
        except Exception as e:
            logger.warning(f"Email notification failed for {user_id}: {e}")

    return n


async def create_notifications_batch(
    db: AsyncSession,
    *,
    user_ids: list[str],
    title: str,
    body: str = "",
    kind: str = "info",
    link: str = "",
    email_kind: str | None = None,
    email_vars: dict[str, str] | None = None,
    email_actor: str = "",
) -> list[Notification]:
    """Insert one notification per user_id; send email to each if enabled."""
    rows = []
    for uid in user_ids:
        n = await create_notification(
            db,
            user_id=uid,
            title=title,
            body=body,
            kind=kind,
            link=link,
            email_kind=email_kind,
            email_vars=email_vars,
            email_actor=email_actor,
        )
        rows.append(n)
    return rows
