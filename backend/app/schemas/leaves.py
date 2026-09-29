
from pydantic import BaseModel


class ApplyPayload(BaseModel):
    leave_type_id: str | None = None  # required unless is_wfh
    is_wfh: bool = False
    from_date: str  # YYYY-MM-DD
    to_date: str  # YYYY-MM-DD
    reason: str = ""


class DecidePayload(BaseModel):
    status: str  # "approved" | "rejected"
    reason: str = ""

