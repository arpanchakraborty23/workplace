from datetime import datetime

from pydantic import BaseModel, Field


class DeviceRegister(BaseModel):
    device_id: str = Field(min_length=1, max_length=128)
    device_name: str | None = Field(default=None, max_length=128)
    platform: str | None = Field(default=None, max_length=64)
    user_agent: str | None = Field(default=None, max_length=512)


class LocationUpdate(BaseModel):
    latitude: float = Field(ge=-90, le=90)
    longitude: float = Field(ge=-180, le=180)
    accuracy_m: float | None = Field(default=None, ge=0)
    location_label: str | None = Field(default=None, max_length=256)


class ConsentUpdate(BaseModel):
    enabled: bool


class DeviceResponse(BaseModel):
    id: str
    user_id: str
    device_id: str
    device_name: str | None = None
    platform: str | None = None
    user_agent: str | None = None
    ip_address: str | None = None
    latitude: float | None = None
    longitude: float | None = None
    accuracy_m: float | None = None
    location_label: str | None = None
    location_updated_at: datetime | None = None
    is_active: bool = True
    is_current: bool = False
    last_seen: datetime | None = None
    created_at: datetime | None = None
    user_email: str | None = None
    user_name: str | None = None


class ConsentResponse(BaseModel):
    enabled: bool
