
from pydantic import BaseModel, Field


class PolicyPayload(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    body: str = ""
    file_name: str | None = None
    file_path: str | None = None
    file_size: int = 0
    published: bool = False


class PolicyAskPayload(BaseModel):
    question: str

