"""Tests for pydantic schemas and constants."""

from app.routers.employees import FIELD_POLICY
from app.schemas.auth import AuthResponse, AuthUser, SignInRequest
from app.schemas.common import (
    PRIORITY_TONE,
    ROLE_HIERARCHY,
    STATUS_TONE,
    ApiResponse,
)


def test_api_response_defaults():
    resp = ApiResponse()
    assert resp.data is None
    assert resp.error is None


def test_api_response_with_data():
    resp = ApiResponse(data={"ok": True})
    assert resp.data == {"ok": True}
    assert resp.error is None


def test_api_response_with_error():
    resp = ApiResponse(error="not found")
    assert resp.error == "not found"
    assert resp.data is None


def test_status_tone_keys():
    """STATUS_TONE should cover all task statuses."""
    expected = {"todo", "in_progress", "blocked", "done"}
    assert set(STATUS_TONE.keys()) == expected


def test_priority_tone_keys():
    """PRIORITY_TONE should cover all priority levels."""
    expected = {"low", "medium", "high", "critical"}
    assert set(PRIORITY_TONE.keys()) == expected


def test_role_hierarchy_ordering():
    """ROLE_HIERARCHY should have admin > manager > user."""
    assert ROLE_HIERARCHY["admin"] > ROLE_HIERARCHY["manager"]
    assert ROLE_HIERARCHY["manager"] > ROLE_HIERARCHY["user"]


def test_sign_in_request_validation():
    req = SignInRequest(email="test@example.com", password="secret")
    assert req.email == "test@example.com"
    assert req.password == "secret"


def test_auth_response_fields():
    user = AuthUser(id="u1", email="test@example.com")
    resp = AuthResponse(user=user, access_token="abc123", roles=["admin"])
    assert resp.user.id == "u1"
    assert resp.access_token == "abc123"
    assert resp.roles == ["admin"]
    assert resp.token_type == "bearer"


def test_auth_response_default_roles():
    user = AuthUser(id="u1", email="test@example.com")
    resp = AuthResponse(user=user, access_token="tok")
    assert resp.roles == []


def test_self_profile_policy_allows_employment_fields():
    self_fields = FIELD_POLICY["self"]
    for field in {"employment_type", "join_date", "email", "phone", "department", "designation"}:
        assert field in self_fields
    assert "manager_id" not in self_fields
    assert "manager_id" in FIELD_POLICY["admin"]
