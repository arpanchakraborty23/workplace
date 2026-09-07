"""
User Settings — isolated service boundary for per-user preferences.

Designed to be extractable as a standalone microservice:
- Own table `user_settings` (PK = user_id FK→profiles.user_id)
- No cross-table triggers to other domains except auth
- JSON `preferences` allows future flags without schema churn
- `data_saver` is explicit bool for low-bandwidth mode (general tab)

Mirrored by frontend `AudioDeviceSettings.tsx` General tab.
"""

import uuid
from datetime import datetime

from sqlalchemy import Boolean, DateTime, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.core.ist import now_ist
from app.db.base import Base


class UserSettings(Base):
    __tablename__ = "user_settings"

    user_id: Mapped[str] = mapped_column(String, primary_key=True)
    # Low-bandwidth / Data Saver mode (General tab).
    data_saver: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    # Extensible JSON bag for future flags (audio preset, mirror, whoCanShare default, etc.)
    # Stored as TEXT JSON for SQLite/postgres portability; parsed as dict in API layer.
    preferences: Mapped[str | None] = mapped_column(Text, nullable=True, default=None)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=now_ist)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=now_ist, onupdate=now_ist)
