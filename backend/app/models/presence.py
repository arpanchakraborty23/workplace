"""Per-user presence (Teams-like availability).

One row per user (PK = user_id). Manual statuses set by the user win over
auto-derived ones, except `on_leave` (approved leave covering today) and
`in_meeting`/`in_call` which are system-driven. Heartbeats refresh
`last_active`; readers derive effective display status from
(status, last_active) so stale browsers fade to away/offline automatically.
"""

from datetime import datetime

from sqlalchemy import DateTime, String
from sqlalchemy.orm import Mapped, mapped_column

from app.core.ist import now_ist
from app.db.base import Base

# Canonical statuses — keep in sync with frontend src/lib/presence.ts
STATUSES = (
    "available",
    "busy",
    "do_not_disturb",
    "be_right_back",
    "away",
    "offline",
    "in_meeting",
    "on_leave",
)

MANUAL_STATUSES = ("available", "busy", "do_not_disturb", "be_right_back", "offline")


class UserPresence(Base):
    __tablename__ = "user_presence"

    user_id: Mapped[str] = mapped_column(String, primary_key=True)
    status: Mapped[str] = mapped_column(String, default="available")
    message: Mapped[str | None] = mapped_column(String, nullable=True)
    source: Mapped[str] = mapped_column(String, default="auto")  # manual | auto | system
    dnd_until: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    last_active: Mapped[datetime] = mapped_column(DateTime, default=now_ist, index=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=now_ist, onupdate=now_ist)
