from typing import Any

from pydantic import BaseModel


class TokenRequest(BaseModel):
    room_name: str | None = None
    participant_identity: str | None = None
    participant_name: str | None = None
    participant_metadata: str | None = None
    participant_attributes: dict[str, str] | None = None
    room_config: dict[str, Any] | None = None


class TokenResponse(BaseModel):
    server_url: str
    participant_token: str
    room: str
    identity: str


class RecordingStartRequest(BaseModel):
    room_name: str
    layout: str = "grid"


class RecordingStopRequest(BaseModel):
    egress_id: str
    room_name: str | None = None


class RecordingLayoutUpdateRequest(BaseModel):
    egress_id: str
    layout: str = "grid"


class GuestKnockRequest(BaseModel):
    room: str
    name: str = ""

