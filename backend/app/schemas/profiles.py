
from pydantic import BaseModel


class ProfileUpdate(BaseModel):
    full_name: str | None = None
    department: str | None = None
    designation: str | None = None
    job_title: str | None = None
    employment_type: str | None = None
    join_date: str | None = None
    phone: str | None = None
    avatar_url: str | None = None
    manager_id: str | None = None


class RoleUpdate(BaseModel):
    role: str


class RolePermissionsPayload(BaseModel):
    role: str
    permissions: dict[str, bool]  # full page -> granted map for that role


class UserPermissionsPayload(BaseModel):
    permissions: dict[str, bool]  # page -> granted (subset = the overrides the admin wants)

