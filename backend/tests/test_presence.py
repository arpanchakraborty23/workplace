"""Presence smoke tests — model shape, router surface, status priority."""

from app.models import UserPresence
from app.models.presence import MANUAL_STATUSES, STATUSES


def test_presence_model_shape():
    assert UserPresence.__tablename__ == "user_presence"
    cols = {c.name for c in UserPresence.__table__.columns}
    for required in ("user_id", "status", "message", "source", "dnd_until", "last_active"):
        assert required in cols, f"UserPresence missing column {required}"


def test_status_vocab():
    for s in (
        "available",
        "busy",
        "do_not_disturb",
        "be_right_back",
        "away",
        "offline",
        "in_meeting",
        "on_leave",
    ):
        assert s in STATUSES, f"missing status {s}"
    for s in ("available", "busy", "do_not_disturb", "be_right_back", "offline"):
        assert s in MANUAL_STATUSES


def test_presence_router_surface():
    from app.routers.presence import router

    paths = {r.path for r in router.routes}
    assert "/api/presence/me" in paths
    assert "/api/presence/heartbeat" in paths
    assert "/api/presence/team" in paths


def test_presence_set_schema_rejects_auto_statuses():
    import pytest
    from pydantic import ValidationError

    from app.schemas.presence import PresenceSet

    ok = PresenceSet(status="do_not_disturb", dnd_minutes=60)
    assert ok.status == "do_not_disturb"
    with pytest.raises(ValidationError):
        PresenceSet(status="away")
    with pytest.raises(ValidationError):
        PresenceSet(status="on_leave")
