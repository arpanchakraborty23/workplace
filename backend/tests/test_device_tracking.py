"""Device sessions + location consent smoke tests."""

from app.models import DeviceSession


def test_device_session_model_shape():
    assert DeviceSession.__tablename__ == "device_sessions"
    cols = {c.name for c in DeviceSession.__table__.columns}
    for required in (
        "id",
        "user_id",
        "device_id",
        "device_name",
        "ip_address",
        "latitude",
        "longitude",
        "accuracy_m",
        "location_label",
        "is_active",
        "last_seen",
        "created_at",
    ):
        assert required in cols, f"DeviceSession missing column {required}"


def test_device_router_registered():
    from app.routers.devices import router

    paths = {r.path for r in router.routes}
    assert "/api/devices/register" in paths
    assert "/api/devices/me" in paths
    assert "/api/devices/consent" in paths
    assert "/api/devices/all" in paths


def test_location_schema_bounds():
    import pytest
    from pydantic import ValidationError

    from app.schemas.devices import LocationUpdate

    ok = LocationUpdate(latitude=28.6, longitude=77.2, accuracy_m=12)
    assert ok.latitude == 28.6
    with pytest.raises(ValidationError):
        LocationUpdate(latitude=120, longitude=0)
