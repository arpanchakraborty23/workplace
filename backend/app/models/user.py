import uuid
from datetime import datetime

from sqlalchemy import DateTime, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.core.ist import now_ist
from app.db.base import Base


class Profile(Base):
    __tablename__ = "profiles"
    id: Mapped[str] = mapped_column(String, primary_key=True, default=lambda: str(uuid.uuid4()))
    user_id: Mapped[str] = mapped_column(String, unique=True, index=True)
    full_name: Mapped[str] = mapped_column(String, default="")
    email: Mapped[str | None] = mapped_column(String, nullable=True, index=True)
    avatar_url: Mapped[str | None] = mapped_column(String, nullable=True)
    department: Mapped[str | None] = mapped_column(String, nullable=True)
    designation: Mapped[str | None] = mapped_column(String, nullable=True)
    job_title: Mapped[str | None] = mapped_column(String, nullable=True)
    employment_type: Mapped[str | None] = mapped_column(String, nullable=True)
    emp_no: Mapped[str | None] = mapped_column(String, nullable=True)
    join_date: Mapped[str | None] = mapped_column(String, nullable=True)
    manager_id: Mapped[str | None] = mapped_column(String, nullable=True)
    phone: Mapped[str | None] = mapped_column(String, nullable=True)
    is_blocked: Mapped[bool] = mapped_column(default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=now_ist)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=now_ist, onupdate=now_ist)


class UserRole(Base):
    __tablename__ = "user_roles"
    id: Mapped[str] = mapped_column(String, primary_key=True, default=lambda: str(uuid.uuid4()))
    user_id: Mapped[str] = mapped_column(String, index=True)
    role: Mapped[str] = mapped_column(String)  # admin, manager, user, moderator


class UserAccount(Base):
    """Auth accounts: separate from profiles; simple email+password."""

    __tablename__ = "user_accounts"
    id: Mapped[str] = mapped_column(String, primary_key=True, default=lambda: str(uuid.uuid4()))
    email: Mapped[str] = mapped_column(String, unique=True, index=True)
    password_hash: Mapped[str] = mapped_column(String)
    user_id: Mapped[str] = mapped_column(String, unique=True)  # links to profiles.user_id
    created_at: Mapped[datetime] = mapped_column(DateTime, default=now_ist)


class RolePermission(Base):
    """Admin-configurable per-role page permissions (defaults per role)."""

    __tablename__ = "role_permissions"
    __table_args__ = (UniqueConstraint("role", "page_key", name="uq_role_permission"),)
    id: Mapped[str] = mapped_column(String, primary_key=True, default=lambda: str(uuid.uuid4()))
    role: Mapped[str] = mapped_column(String, index=True)  # admin / manager / team_lead / employee
    page_key: Mapped[str] = mapped_column(String, index=True)  # home / analytics / settings / ...
    granted: Mapped[bool] = mapped_column(default=True)


class UserPermission(Base):
    """Per-user overrides layered on top of role permissions (admin grants)."""

    __tablename__ = "user_permissions"
    __table_args__ = (UniqueConstraint("user_id", "page_key", name="uq_user_permission"),)
    id: Mapped[str] = mapped_column(String, primary_key=True, default=lambda: str(uuid.uuid4()))
    user_id: Mapped[str] = mapped_column(String, index=True)
    page_key: Mapped[str] = mapped_column(String, index=True)
    granted: Mapped[bool] = mapped_column(default=True)
