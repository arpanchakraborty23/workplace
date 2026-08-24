from typing import Any
from pydantic import BaseModel

class ApiResponse(BaseModel):
    data: Any | None = None
    error: str | None = None

# Dict-driven status/priority mappings instead of if/else chains
STATUS_TONE: dict[str, str] = {
    "todo": "muted",
    "in_progress": "info",
    "blocked": "destructive",
    "bug": "destructive",
    "done": "success",
}
PRIORITY_TONE: dict[str, str] = {
    "low": "muted",
    "medium": "warning",
    "high": "destructive",
    "critical": "destructive",
}
ROLE_HIERARCHY: dict[str, int] = {"user": 0, "manager": 1, "admin": 2, "moderator": 1}
