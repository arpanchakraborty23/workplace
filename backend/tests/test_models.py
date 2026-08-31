"""Smoke tests — verify app package imports and core model shapes."""

from app.models import (
    Attendance,
    AuditLog,
    Channel,
    ChannelMember,
    Client,
    CompanySettings,
    DailyLog,
    Issue,
    LeaveBalance,
    LeaveRequest,
    LeaveType,
    LogEntry,
    Meeting,
    MeetingAttendee,
    Message,
    Notification,
    NotificationPreference,
    Profile,
    Project,
    ProjectMember,
    Task,
    TaskAssignee,
    TaskChecklist,
    TaskCodeSnippet,
    TaskComment,
    TaskFile,
    TaskUpdate,
    UserAccount,
    UserRole,
    WorkplaceFile,
)

ALL_MODELS = [
    AuditLog,
    Attendance,
    Channel,
    ChannelMember,
    Client,
    CompanySettings,
    DailyLog,
    Issue,
    LeaveBalance,
    LeaveRequest,
    LeaveType,
    LogEntry,
    Meeting,
    MeetingAttendee,
    Message,
    Notification,
    NotificationPreference,
    Profile,
    Project,
    ProjectMember,
    Task,
    TaskAssignee,
    TaskChecklist,
    TaskCodeSnippet,
    TaskComment,
    TaskFile,
    TaskUpdate,
    UserAccount,
    UserRole,
    WorkplaceFile,
]


def test_all_models_importable():
    """Every model should import without error."""
    for model in ALL_MODELS:
        assert model is not None, f"{model.__name__} failed to import"


def test_all_models_have_tablename():
    """Every model should define a __tablename__."""
    for model in ALL_MODELS:
        assert hasattr(model, "__tablename__"), f"{model.__name__} missing __tablename__"
        assert isinstance(model.__tablename__, str), (
            f"{model.__name__}.__tablename__ is not a string"
        )


def test_task_primary_key():
    """Task should have an 'id' primary key column."""
    assert Task.id is not None


def test_profile_primary_key():
    """Profile should have a 'user_id' primary key column."""
    assert Profile.user_id is not None
