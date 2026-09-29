
from pydantic import BaseModel


class MeetingCreate(BaseModel):
    title: str
    project_id: str | None = None
    client_id: str | None = None
    scheduled_at: str  # ISO
    duration_minutes: int = 30
    attendee_ids: list[str] = []
    agenda: str | None = None
    kind: str = "meeting"  # meeting | call
    guest_emails: list[str] = []  # external guests — they join via /meet/<room> link


class DailyMeetingCreate(BaseModel):
    title: str
    project_id: str | None = None
    client_id: str | None = None
    time: str  # e.g. "10:00"
    start_date: str = ""  # YYYY-MM-DD (defaults to today)
    duration_minutes: int = 30
    attendee_ids: list[str] = []
    guest_emails: list[str] = []
    days_count: int = 30
    weekdays_only: bool = True  # Mon-Fri (since Sat & Sun are Off Days)
    recurrence_pattern: str = "weekdays"  # "weekdays" | "daily" | "weekly" | "custom"
    custom_days: list[int] = []  # 0=Mon, 1=Tue, 2=Wed, 3=Thu, 4=Fri, 5=Sat, 6=Sun
    agenda: str | None = None


class MeetingUpdate(BaseModel):
    title: str | None = None
    project_id: str | None = None
    client_id: str | None = None
    scheduled_at: str | None = None
    date: str | None = None
    time: str | None = None
    duration_minutes: int | None = None
    attendee_ids: list[str] | None = None
    guest_emails: list[str] | None = None
    agenda: str | None = None
    update_series: bool = False
    recurrence_pattern: str | None = None  # "weekdays" | "daily" | "weekly" | "custom"
    custom_days: list[int] | None = None  # [0, 2, 4] for Mon, Wed, Fri etc.


class DirectCallRequest(BaseModel):
    callee_ids: list[str]
    title: str | None = None
    is_video: bool = True
    room_override: str | None = None  # ring callee into an existing room (in-meeting invite)


class RecordingShareRequest(BaseModel):
    share_type: str  # "private" | "attendees" | "all" | "custom"
    user_ids: list[str] = []


class KnockDecision(BaseModel):
    decision: str  # admitted | denied



class EventCreate(BaseModel):
    title: str
    project_id: str | None = None
    event_date: str  # YYYY-MM-DD
    time: str | None = None  # HH:MM
    notes: str | None = None
    is_daily: bool = False
    duration_minutes: int = 30
    attendee_ids: list[str] = []
    guest_emails: list[str] = []
    weekdays_only: bool = True



