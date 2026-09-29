
from pydantic import BaseModel


class UserQuotaPayload(BaseModel):
    quota_bytes: int
    is_unlimited: bool = False


class DefaultQuotaPayload(BaseModel):
    default_quota_mb: int

