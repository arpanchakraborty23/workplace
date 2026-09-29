from datetime import datetime

from pydantic import BaseModel


class SettingsResponse(BaseModel):
    user_id: str
    data_saver: bool
    preferences: dict | None = None
    updated_at: datetime | None = None


class SettingsPatch(BaseModel):
    data_saver: bool | None = None
    preferences: dict | None = None

