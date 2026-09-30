from datetime import datetime

from pydantic import BaseModel, Field


class PresenceSet(BaseModel):
    status: str = Field(pattern="^(available|busy|do_not_disturb|be_right_back|offline)$")
    message: str | None = Field(default=None, max_length=140)
    dnd_minutes: int | None = Field(default=None, ge=1, le=1440)


class HeartbeatIn(BaseModel):
    in_call: bool = False
    in_meeting: bool = False


class PresenceResponse(BaseModel):
    user_id: str
    status: str
    effective_status: str
    message: str | None = None
    source: str = "auto"
    last_active: datetime | None = None
    updated_at: datetime | None = None
    user_email: str | None = None
    user_name: str | None = None
