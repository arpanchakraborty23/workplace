import uuid
from datetime import datetime

from sqlalchemy import Boolean, DateTime, Float, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.core.ist import now_ist
from app.db.base import Base


class Attendance(Base):
    __tablename__ = "attendance"
    __table_args__ = (
        UniqueConstraint("user_id", "work_date", name="uq_attendance_user_work_date"),
    )
    id: Mapped[str] = mapped_column(String, primary_key=True, default=lambda: str(uuid.uuid4()))
    user_id: Mapped[str] = mapped_column(String, index=True)
    work_date: Mapped[str] = mapped_column(String, index=True)
    check_in: Mapped[str | None] = mapped_column(String, nullable=True)
    check_out: Mapped[str | None] = mapped_column(String, nullable=True)
    status: Mapped[str] = mapped_column(String, default="present")
    work_mode: Mapped[str] = mapped_column(String, default="office")
    notes: Mapped[str] = mapped_column(String, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=now_ist)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=now_ist, onupdate=now_ist)


class LeaveType(Base):
    __tablename__ = "leave_types"
    id: Mapped[str] = mapped_column(String, primary_key=True, default=lambda: str(uuid.uuid4()))
    name: Mapped[str] = mapped_column(String)
    default_annual_quota: Mapped[int] = mapped_column(Integer, default=11)
    is_paid: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=now_ist)


class LeaveBalance(Base):
    __tablename__ = "leave_balances"
    id: Mapped[str] = mapped_column(String, primary_key=True, default=lambda: str(uuid.uuid4()))
    user_id: Mapped[str] = mapped_column(String, index=True)
    leave_type_id: Mapped[str] = mapped_column(String, index=True)
    total: Mapped[int] = mapped_column(Integer, default=11)
    used: Mapped[int] = mapped_column(Integer, default=0)
    year: Mapped[int] = mapped_column(Integer)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=now_ist)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=now_ist, onupdate=now_ist)


class LeaveRequest(Base):
    __tablename__ = "leave_requests"
    id: Mapped[str] = mapped_column(String, primary_key=True, default=lambda: str(uuid.uuid4()))
    user_id: Mapped[str] = mapped_column(String, index=True)
    leave_type_id: Mapped[str | None] = mapped_column(String, nullable=True)
    from_date: Mapped[str] = mapped_column(String)
    to_date: Mapped[str] = mapped_column(String)
    reason: Mapped[str] = mapped_column(Text, default="")
    is_wfh: Mapped[bool] = mapped_column(Boolean, default=False)
    status: Mapped[str] = mapped_column(String, default="pending")
    approver_id: Mapped[str | None] = mapped_column(String, nullable=True)
    approver_comment: Mapped[str] = mapped_column(String, default="")
    decided_at: Mapped[str | None] = mapped_column(String, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=now_ist)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=now_ist, onupdate=now_ist)


class CompanySettings(Base):
    __tablename__ = "company_settings"
    id: Mapped[str] = mapped_column(String, primary_key=True, default=lambda: str(uuid.uuid4()))
    user_id: Mapped[str | None] = mapped_column(String, nullable=True)
    company_name: Mapped[str] = mapped_column(String, default="")
    company_size: Mapped[str | None] = mapped_column(String, nullable=True)
    company_logo_url: Mapped[str | None] = mapped_column(String, nullable=True)
    company_website: Mapped[str | None] = mapped_column(String, nullable=True)
    industry: Mapped[str | None] = mapped_column(String, nullable=True)
    address: Mapped[str | None] = mapped_column(String, nullable=True)
    phone: Mapped[str | None] = mapped_column(String, nullable=True)
    work_start_time: Mapped[str] = mapped_column(String, default="09:30")
    work_end_time: Mapped[str] = mapped_column(String, default="18:30")
    late_threshold: Mapped[str] = mapped_column(String, default="10:00")
    required_hours: Mapped[float] = mapped_column(Float, default=8.0)
    auto_checkout_time: Mapped[str] = mapped_column(String, default="21:00")
    default_storage_quota_mb: Mapped[int] = mapped_column(Integer, default=2048)
    # Admin-owned performance scoring criteria, stored as TEXT JSON
    # (SQLite/Postgres portable; parsed as dicts in the API layer).
    score_weights_json: Mapped[str | None] = mapped_column(Text, nullable=True)
    tier_cutoffs_json: Mapped[str | None] = mapped_column(Text, nullable=True)
    kpi_targets_json: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=now_ist)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=now_ist, onupdate=now_ist)


class Notification(Base):
    __tablename__ = "notifications"
    id: Mapped[str] = mapped_column(String, primary_key=True, default=lambda: str(uuid.uuid4()))
    user_id: Mapped[str] = mapped_column(String, index=True)
    title: Mapped[str] = mapped_column(String)
    body: Mapped[str] = mapped_column(Text, default="")
    kind: Mapped[str] = mapped_column(String, default="info", index=True)
    link: Mapped[str] = mapped_column(String, default="")
    is_read: Mapped[bool] = mapped_column(Boolean, default=False, index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=now_ist, index=True)


class NotificationPreference(Base):
    __tablename__ = "notification_preferences"
    id: Mapped[str] = mapped_column(String, primary_key=True, default=lambda: str(uuid.uuid4()))
    user_id: Mapped[str] = mapped_column(String, index=True)
    email_on_assignment: Mapped[bool] = mapped_column(Boolean, default=True)
    email_on_comment: Mapped[bool] = mapped_column(Boolean, default=True)
    email_on_new_bug: Mapped[bool] = mapped_column(Boolean, default=True)
    email_on_sla_breach: Mapped[bool] = mapped_column(Boolean, default=True)
    email_on_status_change: Mapped[bool] = mapped_column(Boolean, default=True)
    daily_digest: Mapped[bool] = mapped_column(Boolean, default=False)
    sound_enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    ringtone_enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=now_ist)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=now_ist, onupdate=now_ist)


class CompanyHoliday(Base):
    """Admin-defined company holiday — shown on everyone's calendar."""

    __tablename__ = "company_holidays"
    id: Mapped[str] = mapped_column(String, primary_key=True, default=lambda: str(uuid.uuid4()))
    name: Mapped[str] = mapped_column(String)
    date: Mapped[str] = mapped_column(String, index=True)  # YYYY-MM-DD
    created_by: Mapped[str] = mapped_column(String, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=now_ist)
