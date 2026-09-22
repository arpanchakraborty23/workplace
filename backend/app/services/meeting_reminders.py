"""Meeting reminders service — checks for upcoming meetings and daily meetings,
sending automatic notifications to top bell icon and email.
"""

import asyncio
import logging
from datetime import datetime, timedelta

from sqlalchemy import select

from app.core.ist import IST, now_ist, to_ist_naive
from app.db.session import async_session
from app.models.workplace import Meeting, MeetingAttendee
from app.utils.notifications import create_notification

logger = logging.getLogger("markom.meeting_reminders")

# In-memory tracking of meeting IDs that have already had reminders sent for today
_reminded_meetings: set[str] = set()


async def check_and_send_meeting_reminders() -> int:
    """Scan today's upcoming meetings and dispatch reminders 15 minutes prior."""
    now = now_ist()
    today_str = now.strftime("%Y-%m-%d")
    lookahead = now + timedelta(minutes=20)

    count = 0
    try:
        async with async_session() as db:
            # Fetch scheduled meetings
            res = await db.execute(
                select(Meeting).where(Meeting.status.in_(["scheduled", "ongoing"]))
            )
            meetings = res.scalars().all()

            for m in meetings:
                if not m.scheduled_at:
                    continue
                m_dt = to_ist_naive(m.scheduled_at)
                if m_dt.strftime("%Y-%m-%d") != today_str:
                    continue

                reminder_key = f"{m.id}:{today_str}"
                if reminder_key in _reminded_meetings:
                    continue

                # Trigger reminder if meeting is starting within 20 minutes or up to 5 min past start
                time_diff = (m_dt - now).total_seconds() / 60.0
                if -5 <= time_diff <= 20:
                    _reminded_meetings.add(reminder_key)

                    # Get attendees
                    att_res = await db.execute(
                        select(MeetingAttendee.user_id).where(MeetingAttendee.meeting_id == m.id)
                    )
                    attendee_ids = list(set(att_res.scalars().all()) | {m.created_by})

                    time_display = m_dt.strftime("%I:%M %p")
                    room = m.meeting_link or f"mtg:{m.id}"

                    for uid in attendee_ids:
                        try:
                            await create_notification(
                                db,
                                user_id=uid,
                                title=f"Meeting reminder: {m.title}",
                                body=f"Scheduled for {time_display} IST. Click to join room.",
                                kind="meeting",
                                link=f"/meetings?room={room}",
                                email_kind="daily_meeting_reminder",
                                email_vars={
                                    "title": m.title,
                                    "time": time_display,
                                    "room": room,
                                },
                                email_actor="System",
                            )
                        except Exception as e:
                            logger.warning(f"Failed to send reminder for user {uid}: {e}")

                    count += 1

            if count > 0:
                await db.commit()
                logger.info(f"Sent meeting reminders for {count} meeting(s)")

    except Exception as e:
        logger.warning(f"check_and_send_meeting_reminders failed: {e}", exc_info=True)

    return count


async def meeting_reminders_loop() -> None:
    """Background task running every 60 seconds to dispatch timely meeting reminders."""
    # Brief delay after startup
    await asyncio.sleep(10)
    while True:
        try:
            await check_and_send_meeting_reminders()
        except asyncio.CancelledError:
            logger.info("meeting_reminders_loop cancelled")
            break
        except Exception as e:
            logger.warning(f"meeting_reminders_loop error: {e}", exc_info=True)

        await asyncio.sleep(60)
