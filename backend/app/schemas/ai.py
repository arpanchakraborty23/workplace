
from pydantic import BaseModel, Field


class ChatMessage(BaseModel):
    role: str = "user"
    content: str


class FileAttachment(BaseModel):
    file_name: str
    mime_type: str
    data: str  # base64 encoded


class AIChatRequest(BaseModel):
    message: str = Field(min_length=1)
    model_mode: str = "chat"  # "chat" | "latest" | "gemini-2.5" | "web" | "image" | "video" | "policy" | "research"
    session_id: str | None = None
    history: list[ChatMessage] | None = None
    policy_id: str | None = None
    aspect_ratio: str | None = "1:1"
    files: list[FileAttachment] | None = None


class SaveMarkdownPayload(BaseModel):
    title: str = "AI Report"
    content: str


class SaveSessionRequest(BaseModel):
    id: str
    title: str
    history_json: str

