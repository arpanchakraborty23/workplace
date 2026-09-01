from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import Boolean, DateTime, ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.ist import now_ist
from app.db.base import Base


class Task(Base):
    __tablename__ = "tasks"
    id: Mapped[str] = mapped_column(String, primary_key=True, default=lambda: str(uuid.uuid4()))
    project_id: Mapped[str | None] = mapped_column(String, nullable=True, index=True)
    created_by: Mapped[str] = mapped_column(String)
    assigned_to: Mapped[str | None] = mapped_column(String, nullable=True, index=True)
    title: Mapped[str] = mapped_column(String)
    description: Mapped[str] = mapped_column(Text, default="")
    status: Mapped[str] = mapped_column(String, default="todo")
    priority: Mapped[str] = mapped_column(String, default="medium")
    task_type: Mapped[str | None] = mapped_column(String, nullable=True)
    due_date: Mapped[str | None] = mapped_column(String, nullable=True)
    completed_at: Mapped[str | None] = mapped_column(String, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=now_ist)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=now_ist, onupdate=now_ist)

    assignees: Mapped[list[TaskAssignee]] = relationship(
        "TaskAssignee", back_populates="task", cascade="all, delete-orphan"
    )
    checklist_items: Mapped[list[TaskChecklist]] = relationship(
        "TaskChecklist", back_populates="task", cascade="all, delete-orphan"
    )
    comments: Mapped[list[TaskComment]] = relationship(
        "TaskComment", back_populates="task", cascade="all, delete-orphan"
    )
    updates: Mapped[list[TaskUpdate]] = relationship(
        "TaskUpdate", back_populates="task", cascade="all, delete-orphan"
    )
    code_snippets: Mapped[list[TaskCodeSnippet]] = relationship(
        "TaskCodeSnippet", back_populates="task", cascade="all, delete-orphan"
    )
    files: Mapped[list[TaskFile]] = relationship(
        "TaskFile", back_populates="task", cascade="all, delete-orphan"
    )


class TaskAssignee(Base):
    __tablename__ = "task_assignees"
    id: Mapped[str] = mapped_column(String, primary_key=True, default=lambda: str(uuid.uuid4()))
    task_id: Mapped[str] = mapped_column(
        String, ForeignKey("tasks.id", ondelete="CASCADE"), index=True
    )
    user_id: Mapped[str] = mapped_column(String, index=True)
    assigned_at: Mapped[datetime] = mapped_column(DateTime, default=now_ist)

    task: Mapped[Task] = relationship("Task", back_populates="assignees")


class TaskChecklist(Base):
    __tablename__ = "task_checklist"
    id: Mapped[str] = mapped_column(String, primary_key=True, default=lambda: str(uuid.uuid4()))
    task_id: Mapped[str] = mapped_column(
        String, ForeignKey("tasks.id", ondelete="CASCADE"), index=True
    )
    title: Mapped[str] = mapped_column(String)
    done: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=now_ist)

    task: Mapped[Task] = relationship("Task", back_populates="checklist_items")


class TaskComment(Base):
    __tablename__ = "task_comments"
    id: Mapped[str] = mapped_column(String, primary_key=True, default=lambda: str(uuid.uuid4()))
    task_id: Mapped[str] = mapped_column(
        String, ForeignKey("tasks.id", ondelete="CASCADE"), index=True
    )
    user_id: Mapped[str] = mapped_column(String)
    note: Mapped[str] = mapped_column(Text)
    file_id: Mapped[str | None] = mapped_column(String, nullable=True, index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=now_ist)

    task: Mapped[Task] = relationship("Task", back_populates="comments")


class TaskUpdate(Base):
    """Rich employee update: text + code + files + supporting data."""

    __tablename__ = "task_updates"
    id: Mapped[str] = mapped_column(String, primary_key=True, default=lambda: str(uuid.uuid4()))
    task_id: Mapped[str] = mapped_column(
        String, ForeignKey("tasks.id", ondelete="CASCADE"), index=True
    )
    user_id: Mapped[str] = mapped_column(String)
    note: Mapped[str] = mapped_column(Text, default="")
    code_snippet: Mapped[str | None] = mapped_column(Text, nullable=True)
    code_language: Mapped[str | None] = mapped_column(String, nullable=True)
    supporting_info: Mapped[str | None] = mapped_column(Text, nullable=True)
    file_ids: Mapped[str | None] = mapped_column(Text, nullable=True)  # JSON list of file ids
    created_at: Mapped[datetime] = mapped_column(DateTime, default=now_ist)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=now_ist, onupdate=now_ist)

    task: Mapped[Task] = relationship("Task", back_populates="updates")


class TaskCodeSnippet(Base):
    """Standalone code snippet attached to a task."""

    __tablename__ = "task_code_snippets"
    id: Mapped[str] = mapped_column(String, primary_key=True, default=lambda: str(uuid.uuid4()))
    task_id: Mapped[str] = mapped_column(
        String, ForeignKey("tasks.id", ondelete="CASCADE"), index=True
    )
    user_id: Mapped[str] = mapped_column(String)
    title: Mapped[str | None] = mapped_column(String, nullable=True)
    language: Mapped[str] = mapped_column(String, default="text")
    code: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=now_ist)

    task: Mapped[Task] = relationship("Task", back_populates="code_snippets")


class TaskFile(Base):
    """File attachment scoped to a task."""

    __tablename__ = "task_files"
    id: Mapped[str] = mapped_column(String, primary_key=True, default=lambda: str(uuid.uuid4()))
    task_id: Mapped[str] = mapped_column(
        String, ForeignKey("tasks.id", ondelete="CASCADE"), index=True
    )
    uploaded_by: Mapped[str] = mapped_column(String, index=True)
    file_name: Mapped[str] = mapped_column(String)
    file_path: Mapped[str] = mapped_column(String)
    file_size: Mapped[int] = mapped_column(Integer, default=0)
    mime_type: Mapped[str] = mapped_column(String, default="application/octet-stream")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=now_ist)

    task: Mapped[Task] = relationship("Task", back_populates="files")
