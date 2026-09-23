import uuid
from datetime import datetime

from sqlalchemy import BigInteger, Boolean, DateTime, Float, ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.core.ist import now_ist
from app.db.base import Base


class UserStorageQuota(Base):
    """Per-user storage quota override or unlimited flag."""

    __tablename__ = "user_storage_quotas"

    user_id: Mapped[str] = mapped_column(String, primary_key=True)
    # Stored in bytes: 2 * 1024 * 1024 * 1024 = 2147483648 (2GB default)
    quota_bytes: Mapped[int] = mapped_column(BigInteger, default=2147483648)
    is_unlimited: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=now_ist)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=now_ist, onupdate=now_ist)


class WorkplaceFile(Base):
    __tablename__ = "workplace_files"
    id: Mapped[str] = mapped_column(String, primary_key=True, default=lambda: str(uuid.uuid4()))
    file_name: Mapped[str] = mapped_column(String)
    file_path: Mapped[str] = mapped_column(String)
    file_size: Mapped[int] = mapped_column(Integer, default=0)
    mime_type: Mapped[str] = mapped_column(String, default="application/octet-stream")
    uploaded_by: Mapped[str] = mapped_column(String)
    project_id: Mapped[str | None] = mapped_column(String, nullable=True, index=True)
    task_id: Mapped[str | None] = mapped_column(String, nullable=True, index=True)
    client_id: Mapped[str | None] = mapped_column(String, nullable=True)
    log_entry_id: Mapped[str | None] = mapped_column(String, nullable=True, index=True)
    version: Mapped[int] = mapped_column(Integer, default=1)
    visibility: Mapped[str] = mapped_column(String, default="private")
    # AI generation metadata — "upload" for user uploads, "ai" for AI-generated assets
    source: Mapped[str] = mapped_column(String, default="upload", server_default="upload")
    # "image" | "video" | "document" | "report" | None for uploads
    category: Mapped[str | None] = mapped_column(String, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=now_ist)


class Channel(Base):
    __tablename__ = "channels"
    id: Mapped[str] = mapped_column(String, primary_key=True)
    name: Mapped[str] = mapped_column(String)
    project_id: Mapped[str | None] = mapped_column(String, nullable=True)
    type: Mapped[str] = mapped_column(String, default="company")  # dm, project, company
    created_at: Mapped[datetime] = mapped_column(DateTime, default=now_ist)


class ChannelMember(Base):
    __tablename__ = "channel_members"
    id: Mapped[str] = mapped_column(String, primary_key=True, default=lambda: str(uuid.uuid4()))
    channel_id: Mapped[str] = mapped_column(String, index=True)
    user_id: Mapped[str] = mapped_column(String, index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=now_ist)


class ChannelRead(Base):
    """Per-user read receipt — tracks the last time a user opened a channel.

    Unread count for (user, channel) = messages in channel with
    created_at > last_read_at and sender_id != user. No row = never read."""

    __tablename__ = "channel_reads"
    channel_id: Mapped[str] = mapped_column(String, primary_key=True, index=True)
    user_id: Mapped[str] = mapped_column(String, primary_key=True, index=True)
    last_read_at: Mapped[datetime] = mapped_column(DateTime, default=now_ist)


class Message(Base):
    __tablename__ = "messages"
    id: Mapped[str] = mapped_column(String, primary_key=True, default=lambda: str(uuid.uuid4()))
    channel_id: Mapped[str] = mapped_column(String, index=True)
    sender_id: Mapped[str] = mapped_column(String, index=True)
    content: Mapped[str] = mapped_column(Text)
    file_id: Mapped[str | None] = mapped_column(String, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=now_ist)


class Policy(Base):
    """Admin-published policy/announcement channel (HR, Attendance, etc.).

    Rendered as a read-only announcement in the Chat section; admins author +
    publish from Settings. Everyone authenticated can read."""

    __tablename__ = "policies"
    id: Mapped[str] = mapped_column(String, primary_key=True, default=lambda: str(uuid.uuid4()))
    slug: Mapped[str] = mapped_column(
        String, unique=True, index=True
    )  # hr-policy, attendance-policy, ... (drives channel id)
    title: Mapped[str] = mapped_column(String)
    body: Mapped[str] = mapped_column(Text, default="")  # markdown/rich text content
    file_name: Mapped[str | None] = mapped_column(String, nullable=True)  # optional PDF attachment
    file_path: Mapped[str | None] = mapped_column(String, nullable=True)
    file_size: Mapped[int] = mapped_column(Integer, default=0)
    published: Mapped[bool] = mapped_column(
        Integer, default=0
    )  # 0=draft, 1=published (visible to all)
    published_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    updated_by: Mapped[str] = mapped_column(String, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=now_ist)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=now_ist, onupdate=now_ist)


class DailyLog(Base):
    __tablename__ = "daily_logs"
    id: Mapped[str] = mapped_column(String, primary_key=True, default=lambda: str(uuid.uuid4()))
    user_id: Mapped[str] = mapped_column(String, index=True)
    log_date: Mapped[str] = mapped_column(String)
    project_id: Mapped[str | None] = mapped_column(String, nullable=True)
    worked_on: Mapped[str] = mapped_column(Text, default="")
    blockers: Mapped[str] = mapped_column(Text, default="")
    plan_tomorrow: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=now_ist)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=now_ist, onupdate=now_ist)


class LogEntry(Base):
    __tablename__ = "log_entries"
    id: Mapped[str] = mapped_column(String, primary_key=True, default=lambda: str(uuid.uuid4()))
    log_id: Mapped[str] = mapped_column(String, index=True)
    time: Mapped[str] = mapped_column(String)
    description: Mapped[str] = mapped_column(Text)
    duration: Mapped[str | None] = mapped_column(String, nullable=True)
    duration_minutes: Mapped[int | None] = mapped_column(Integer, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=now_ist)


class Issue(Base):
    __tablename__ = "issues"
    id: Mapped[str] = mapped_column(String, primary_key=True, default=lambda: str(uuid.uuid4()))
    project_id: Mapped[str | None] = mapped_column(String, nullable=True, index=True)
    task_id: Mapped[str | None] = mapped_column(
        String, ForeignKey("tasks.id", ondelete="SET NULL"), nullable=True, index=True
    )
    raised_by: Mapped[str] = mapped_column(String)
    assignee_id: Mapped[str | None] = mapped_column(String, nullable=True)
    title: Mapped[str] = mapped_column(String)
    description: Mapped[str] = mapped_column(Text, default="")
    severity: Mapped[str] = mapped_column(String, default="medium")
    status: Mapped[str] = mapped_column(String, default="open")
    resolved_at: Mapped[str | None] = mapped_column(String, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=now_ist)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=now_ist, onupdate=now_ist)


class Meeting(Base):
    __tablename__ = "meetings"
    id: Mapped[str] = mapped_column(String, primary_key=True, default=lambda: str(uuid.uuid4()))
    created_by: Mapped[str] = mapped_column(String, index=True)
    title: Mapped[str] = mapped_column(String)
    agenda: Mapped[str] = mapped_column(Text, default="")
    project_id: Mapped[str | None] = mapped_column(String, nullable=True, index=True)
    client_id: Mapped[str | None] = mapped_column(String, nullable=True)
    kind: Mapped[str] = mapped_column(String, default="meeting")  # meeting | call
    status: Mapped[str] = mapped_column(
        String, default="scheduled"
    )  # scheduled | ongoing | ended | cancelled
    scheduled_at: Mapped[str] = mapped_column(String, index=True)
    duration_minutes: Mapped[int] = mapped_column(Integer, default=30)
    meeting_link: Mapped[str] = mapped_column(String, default="")
    recording_url: Mapped[str] = mapped_column(String, default="")
    recorded_by: Mapped[str | None] = mapped_column(String, nullable=True, index=True)
    recording_shared_with: Mapped[str | None] = mapped_column(Text, default="", nullable=True)
    guest_emails: Mapped[str] = mapped_column(
        Text, default=""
    )  # comma-separated external guests (no accounts)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=now_ist)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=now_ist, onupdate=now_ist)


class MeetingAttendee(Base):
    __tablename__ = "meeting_attendees"
    id: Mapped[str] = mapped_column(String, primary_key=True, default=lambda: str(uuid.uuid4()))
    meeting_id: Mapped[str] = mapped_column(String, index=True)
    user_id: Mapped[str] = mapped_column(String, index=True)
    status: Mapped[str] = mapped_column(
        String, default="invited"
    )  # invited | accepted | declined | joined | left | missed
    joined_at: Mapped[str | None] = mapped_column(String, nullable=True)
    left_at: Mapped[str | None] = mapped_column(String, nullable=True)
    duration_secs: Mapped[int | None] = mapped_column(Integer, nullable=True)
    is_host: Mapped[bool] = mapped_column(Integer, default=0)  # 1 for creator
    created_at: Mapped[datetime] = mapped_column(DateTime, default=now_ist)


class MeetingKnock(Base):
    """Guest ask-to-join lobby entry — Meet-style admit/deny."""

    __tablename__ = "meeting_knocks"
    id: Mapped[str] = mapped_column(String, primary_key=True, default=lambda: str(uuid.uuid4()))
    meeting_link: Mapped[str] = mapped_column(String, index=True)  # room name
    guest_name: Mapped[str] = mapped_column(String)
    guest_identity: Mapped[str] = mapped_column(String, default="")  # filled when token minted
    status: Mapped[str] = mapped_column(
        String, default="pending", index=True
    )  # pending | admitted | denied | expired
    guest_token: Mapped[str] = mapped_column(
        Text, default=""
    )  # one-time LiveKit token issued on admit
    decided_by: Mapped[str] = mapped_column(String, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=now_ist)
    decided_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)


class CalendarEvent(Base):
    """Personal calendar event/reminder created by an employee."""

    __tablename__ = "calendar_events"
    id: Mapped[str] = mapped_column(String, primary_key=True, default=lambda: str(uuid.uuid4()))
    user_id: Mapped[str] = mapped_column(String, index=True)
    title: Mapped[str] = mapped_column(String)
    event_date: Mapped[str] = mapped_column(String, index=True)  # YYYY-MM-DD
    time: Mapped[str | None] = mapped_column(String, nullable=True)  # HH:MM optional
    notes: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=now_ist)


class AIUsageLog(Base):
    """Tracks who asked what, token consumption, latency, modality, and INR cost."""

    __tablename__ = "ai_usage_logs"
    id: Mapped[str] = mapped_column(String, primary_key=True, default=lambda: str(uuid.uuid4()))
    user_id: Mapped[str | None] = mapped_column(String, nullable=True, index=True)
    user_email: Mapped[str | None] = mapped_column(String, nullable=True)
    mode: Mapped[str] = mapped_column(
        String, default="chat", index=True
    )  # chat, web, image, video, policy
    model: Mapped[str] = mapped_column(String, default="gemini-3.6-flash")
    prompt_preview: Mapped[str | None] = mapped_column(
        Text, nullable=True
    )  # first ~500 chars of input
    prompt_tokens: Mapped[int] = mapped_column(Integer, default=0)
    completion_tokens: Mapped[int] = mapped_column(Integer, default=0)
    total_tokens: Mapped[int] = mapped_column(Integer, default=0)
    latency_ms: Mapped[int] = mapped_column(Integer, default=0)
    cost_inr: Mapped[float] = mapped_column(Float, default=0.0)
    status: Mapped[str] = mapped_column(String, default="success")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=now_ist, index=True)


class AISession(Base):
    """Stores AI Studio chat sessions persistently per user."""

    __tablename__ = "ai_sessions"
    id: Mapped[str] = mapped_column(String, primary_key=True, default=lambda: str(uuid.uuid4()))
    user_id: Mapped[str] = mapped_column(String, index=True)
    title: Mapped[str] = mapped_column(String, default="New Chat")
    history_json: Mapped[str] = mapped_column(Text, default="[]")  # JSON string of messages
    created_at: Mapped[datetime] = mapped_column(DateTime, default=now_ist)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=now_ist, onupdate=now_ist)


class AIUserMemory(Base):
    """Stores extracted user facts and preferences for AI Studio."""

    __tablename__ = "ai_user_memories"
    user_id: Mapped[str] = mapped_column(String, primary_key=True)
    memory_json: Mapped[str] = mapped_column(Text, default="{}")
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=now_ist, onupdate=now_ist)
