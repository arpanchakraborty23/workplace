
from pydantic import BaseModel


class CreateChannelRequest(BaseModel):
    name: str | None = None
    type: str = "company"
    project_id: str | None = None
    member_ids: list[str] = []


class SendMessageRequest(BaseModel):
    channel_id: str
    content: str
    file_id: str | None = None

