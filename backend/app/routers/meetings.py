import uuid
from datetime import datetime, timedelta
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel
from sqlalchemy import and_, false, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.events import event_bus
from app.core.ist import now_ist, to_ist_naive
from app.core.roles import is_privileged
from app.core.security import get_current_user
from app.db.session import get_db
from app.models.hr import Attendance, LeaveRequest
from app.models.project import Project, ProjectMember
from app.models.task import Task, TaskAssignee
from app.models.workplace import Meeting, MeetingAttendee
from app.services.cache import invalidate_table

router = APIRouter(prefix="/api", tags=["meetings"])


async def _can_access_client(db: AsyncSession, user: dict, client_id: str | None) -> bool:
    if not client_id:
        return True
    roles = user.get("roles", [])
    if is_privileged(roles) or any(r in ("admin", "manager") for r in roles):
        return True
    uid = user.get("user_id")
    has_proj = (
        await db.execute(
            select(Project.id).where(
                Project.client_id == client_id,
                or_(
                    Project.lead_id == uid,
                    Project.created_by == uid,
                    Project.id.in_(
                        select(ProjectMember.project_id).where(ProjectMember.user_id == uid)
                    ),
                ),
            )
        )
    ).scalars().first()
    if has_proj is not None:
        return True

    # Also check if user has tasks in a project belonging to this client
    has_task_proj = (
        await db.execute(
            select(Project.id).where(
                Project.client_id == client_id,
                Project.id.in_(
                    select(Task.project_id).where(
                        Task.id.in_(
                            select(TaskAssignee.task_id).where(TaskAssignee.user_id == uid)
                        )
                    )
                ),
            )
        )
    ).scalars().first()
    return has_task_proj is not None


# Pydantic schemas — dict-driven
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


# Dict-driven constants — no if/else
MEETING_KIND: dict[str, str] = {"meeting": "meeting", "call": "call"}
STATUS_MAP: dict[str, str] = {
    "scheduled": "scheduled",
    "ringing": "ringing",
    "ongoing": "ongoing",
    "ended": "ended",
}
ROOM_PREFIX: dict[str, str] = {"call": "call", "meeting": "mtg", "project": "proj"}


def _room_name(kind: str, meeting_id: str, extra: str | None = None) -> str:
    prefix = ROOM_PREFIX.get(kind, "mtg")
    return f"{prefix}:{meeting_id}" + (f":{extra}" if extra else "")


@router.post("/meetings", status_code=201)
async def create_meeting(
    payload: MeetingCreate, db: AsyncSession = Depends(get_db), user=Depends(get_current_user)
):
    # Host = creator (meeting admin, not org admin)
    host_id = user["user_id"]
    # Resolve client_id: direct payload.client_id takes priority, or via project
    client_id = payload.client_id
    if not client_id and payload.project_id:
        proj = (
            (await db.execute(select(Project).where(Project.id == payload.project_id)))
            .scalars()
            .first()
        )
        if proj:
            client_id = proj.client_id
    if client_id and not await _can_access_client(db, user, client_id):
        raise HTTPException(
            status_code=403,
            detail="Forbidden: only users dealing with this client or managers can access client information",
        )
    m_dt = to_ist_naive(payload.scheduled_at)
    sched_iso = f"{m_dt.strftime('%Y-%m-%d')}T{m_dt.strftime('%H:%M:%S')}+05:30"
    meeting = Meeting(
        created_by=host_id,
        title=payload.title,
        agenda=payload.agenda or "",
        project_id=payload.project_id,
        client_id=client_id,
        kind=MEETING_KIND.get(payload.kind, "meeting"),
        status=STATUS_MAP["scheduled"],
        scheduled_at=sched_iso,
        duration_minutes=payload.duration_minutes,
        meeting_link="",  # filled after id
        guest_emails=",".join(e.strip() for e in payload.guest_emails if e.strip())[:2000],
    )
    db.add(meeting)
    await db.flush()
    meeting.meeting_link = _room_name(payload.kind, meeting.id)
    # Attendees via dict comprehension
    attendees = list({*payload.attendee_ids, host_id})  # include host, dedup
    for uid in attendees:
        is_host = 1 if uid == host_id else 0
        db.add(
            MeetingAttendee(meeting_id=meeting.id, user_id=uid, status="invited", is_host=is_host)
        )
    # Auto-notifications dict-driven
    from app.utils.notifications import create_notification

    actor_name = getattr(user.get("profile"), "full_name", None) or "A colleague"
    for uid in attendees:
        if uid == host_id:
            continue
        await create_notification(
            db,
            user_id=uid,
            title=f"New meeting: {payload.title}",
            body=f"{actor_name} invited you to {payload.title} on {sched_iso[:10]}",
            kind="meeting",
            link=f"/meetings?room={meeting.meeting_link}",
            email_kind="meeting_invite",
            email_vars={"title": payload.title, "room": meeting.meeting_link},
            email_actor=actor_name,
        )
    await db.commit()
    await db.refresh(meeting)
    await event_bus.broadcast("meetings", "insert", str(meeting.id) or "")
    for uid in attendees:
        await invalidate_table("meetings", uid, str(meeting.id))
        await invalidate_table("notifications", uid)
    return meeting


@router.post("/calls/direct", status_code=201)
async def direct_call(
    payload: DirectCallRequest, db: AsyncSession = Depends(get_db), user=Depends(get_current_user)
):
    host_id = user["user_id"]
    if not payload.callee_ids:
        raise HTTPException(status_code=400, detail="callee_ids required")
    # Room for ringing: call:{sortedIds}:{uuid} — or the existing room being invited into
    if payload.room_override:
        room = payload.room_override.strip()
        colon_room = room.replace("-", ":")
        hyphen_room = room.replace(":", "-")
        meeting = (
            (
                await db.execute(
                    select(Meeting).where(
                        or_(
                            Meeting.meeting_link == room,
                            Meeting.meeting_link == colon_room,
                            Meeting.meeting_link == hyphen_room,
                            Meeting.id == room,
                        )
                    )
                )
            )
            .scalars()
            .first()
        )
        now_iso = now_ist().isoformat()
        if not meeting:
            meeting = Meeting(
                created_by=host_id,
                title=payload.title or "Meeting",
                project_id=None,
                kind="call",
                status="ongoing",
                scheduled_at=now_iso,
                duration_minutes=30,
                meeting_link=room,
            )
            db.add(meeting)
            await db.flush()
            for uid in sorted({*payload.callee_ids, host_id}):
                db.add(
                    MeetingAttendee(
                        meeting_id=meeting.id,
                        user_id=uid,
                        status="ringing" if uid != host_id else "joined",
                        joined_at=now_iso if uid == host_id else None,
                        is_host=1 if uid == host_id else 0,
                    )
                )
        else:
            if meeting.status == "scheduled":
                meeting.status = "ongoing"
            if payload.title and (
                not meeting.title
                or meeting.title == "Unlisted Meeting"
                or meeting.title.startswith("call-")
                or meeting.title.startswith("call:")
            ):
                meeting.title = payload.title

            for uid in payload.callee_ids:
                exists = (
                    (
                        await db.execute(
                            select(MeetingAttendee).where(
                                MeetingAttendee.meeting_id == meeting.id,
                                MeetingAttendee.user_id == uid,
                            )
                        )
                    )
                    .scalars()
                    .first()
                )
                if not exists:
                    db.add(MeetingAttendee(meeting_id=meeting.id, user_id=uid, status="ringing"))
                else:
                    exists.status = "ringing"
    else:
        all_ids = sorted({*payload.callee_ids, host_id})
        room = f"call:{':'.join(all_ids)}"
        title = payload.title or f"Call with {', '.join(payload.callee_ids[:2])}"
        now_iso = now_ist().isoformat()
        
        # Look for existing meeting for this pair
        meeting = (
            (await db.execute(select(Meeting).where(Meeting.meeting_link == room)))
            .scalars()
            .first()
        )
        
        if not meeting:
            meeting = Meeting(
                created_by=host_id,
                title=title,
                project_id=None,
                kind="call",
                status="ringing",
                scheduled_at=now_iso,
                duration_minutes=30,
                meeting_link=room,
            )
            db.add(meeting)
            await db.flush()
            for uid in all_ids:
                is_host = 1 if uid == host_id else 0
                db.add(
                    MeetingAttendee(
                        meeting_id=meeting.id,
                        user_id=uid,
                        status="ringing" if uid != host_id else "joined",
                        joined_at=now_iso if is_host else None,
                        is_host=is_host,
                    )
                )
        else:
            meeting.scheduled_at = now_iso
            meeting.status = "ringing"
            meeting.title = title
            # Update attendees
            for uid in all_ids:
                is_host = 1 if uid == host_id else 0
                exists = (
                    (await db.execute(
                        select(MeetingAttendee).where(
                            MeetingAttendee.meeting_id == meeting.id,
                            MeetingAttendee.user_id == uid
                        )
                    ))
                    .scalars()
                    .first()
                )
                if not exists:
                    db.add(MeetingAttendee(
                        meeting_id=meeting.id,
                        user_id=uid,
                        status="ringing" if uid != host_id else "joined",
                        joined_at=now_iso if is_host else None,
                        is_host=is_host
                    ))
                else:
                    exists.status = "ringing" if uid != host_id else "joined"
                    exists.joined_at = now_iso if is_host else None

        # Post to DM channel
        from app.models.workplace import Channel, ChannelMember, Message
        if len(all_ids) == 2:
            dm_id = f"dm:{all_ids[0]}:{all_ids[1]}"
            ch = (await db.execute(select(Channel).where(Channel.id == dm_id))).scalars().first()
            if not ch:
                ch = Channel(id=dm_id, name="DM", type="dm")
                db.add(ch)
                db.add(ChannelMember(channel_id=dm_id, user_id=all_ids[0]))
                db.add(ChannelMember(channel_id=dm_id, user_id=all_ids[1]))
                await db.flush()
            
            db.add(Message(
                channel_id=dm_id,
                sender_id=host_id,
                content=f"\U0001f4de Call started. [Join Call](/meetings?room={room})"
            ))

    caller_name = "A colleague"
    if user.get("profile"):
        caller_name = getattr(user["profile"], "full_name", None) or "A colleague"

    # Ringtone notifications dict
    from app.utils.notifications import create_notification

    call_title = payload.title or (meeting.title if meeting else "Meeting")
    for uid in payload.callee_ids:
        await create_notification(
            db,
            user_id=uid,
            title=f"Incoming call from {caller_name}",
            body=call_title,
            kind="call",
            link=f"/meetings?room={room}",
            email_kind="call_incoming",
            email_vars={"room": room},
            email_actor=caller_name,
        )
    await db.commit()
    await db.refresh(meeting)
    await event_bus.broadcast("meetings", "insert", str(meeting.id) or "")
    await invalidate_table("meetings", user["user_id"], str(meeting.id))
    for uid in payload.callee_ids:
        await invalidate_table("notifications", uid)
    
    if not payload.room_override:
        all_ids = sorted({*payload.callee_ids, host_id})
        if len(all_ids) == 2:
            dm_id = f"dm:{all_ids[0]}:{all_ids[1]}"
            await event_bus.broadcast("chat", "message", dm_id)
            
    return {"meeting_id": meeting.id, "room": room, "title": call_title}


@router.get("/meetings")
async def list_meetings(
    scope: str = Query("upcoming", enum=["upcoming", "history", "recordings", "all"]),
    project_id: str | None = None,
    client_id: str | None = None,
    db: AsyncSession = Depends(get_db),
    user=Depends(get_current_user),
):
    # Scope filter dict — IST
    now = now_ist().isoformat()
    uid = user["user_id"]

    # Get attendee meeting_ids for user
    att_rows = (
        (await db.execute(select(MeetingAttendee.meeting_id).where(MeetingAttendee.user_id == uid)))
        .scalars()
        .all()
    )
    att_set = set(att_rows)

    def can_access_recording(m: Meeting) -> bool:
        if not m.recording_url or str(m.recording_url).startswith("egress:"):
            return False
        rec_by = getattr(m, "recorded_by", None)
        # If user recorded it, they always have access
        if rec_by and rec_by == uid:
            return True
        # If legacy recording without recorded_by, host has access
        if not rec_by and m.created_by == uid:
            return True
        shared = (getattr(m, "recording_shared_with", "") or "").strip()
        if not shared:
            return False
        if shared == "all":
            return True
        if shared == "attendees":
            return uid == m.created_by or m.id in att_set
        shared_uids = [u.strip() for u in shared.split(",") if u.strip()]
        return uid in shared_uids

    now_dt = now_ist()

    def _is_upcoming(m: Meeting) -> bool:
        if m.status not in ("scheduled", "ringing", "ongoing"):
            return False
        m_dt = to_ist_naive(m.scheduled_at)
        dur = int(getattr(m, "duration_minutes", 30) or 30)
        # Give a 2-hour buffer for meetings that might run long, but don't keep them forever.
        return (m_dt + timedelta(minutes=dur + 120)) >= now_dt

    def _is_history(m: Meeting) -> bool:
        if m.status in ("ended", "cancelled"):
            return True
        return not _is_upcoming(m)

    scope_filter: dict[str, Any] = {
        "upcoming": _is_upcoming,
        "history": _is_history,
        "recordings": lambda m: bool(
            m.recording_url
            and not str(m.recording_url).startswith("egress:")
            and can_access_recording(m)
        ),
        "all": lambda _m: True,
    }

    # Privacy: host or attendee or project member
    stmt = select(Meeting).where(
        or_(Meeting.created_by == uid, Meeting.id.in_(att_rows) if att_rows else false())
    )
    if scope == "recordings":
        stmt = select(Meeting).where(
            and_(
                Meeting.recording_url != None,
                Meeting.recording_url != "",
                ~Meeting.recording_url.startswith("egress:"),
            )
        )
    else:
        stmt = select(Meeting).where(
            or_(Meeting.created_by == uid, Meeting.id.in_(att_rows) if att_rows else false())
        )
    if project_id:
        stmt = stmt.where(Meeting.project_id == project_id)
    if client_id:
        stmt = stmt.where(Meeting.client_id == client_id)
    if scope == "upcoming":
        stmt = stmt.order_by(Meeting.scheduled_at.asc())
    else:
        stmt = stmt.order_by(Meeting.scheduled_at.desc())
    rows = (await db.execute(stmt)).scalars().all()

    fn = scope_filter.get(scope, scope_filter["all"])
    filtered = [r for r in rows if fn(r)]
    if scope == "upcoming":
        filtered.sort(key=lambda m: to_ist_naive(m.scheduled_at))
    elif scope in ("history", "all"):
        filtered.sort(key=lambda m: to_ist_naive(m.scheduled_at), reverse=True)

    m_ids = [r.id for r in filtered]
    att_map: dict[str, list[str]] = {}
    if m_ids:
        att_records = (
            await db.execute(
                select(MeetingAttendee.meeting_id, MeetingAttendee.user_id).where(
                    MeetingAttendee.meeting_id.in_(m_ids)
                )
            )
        ).all()
        for mid, u_id in att_records:
            att_map.setdefault(mid, []).append(u_id)

    result = []
    for r in filtered:
        allowed = can_access_recording(r)
        rec_by = getattr(r, "recorded_by", None) or r.created_by
        is_rec = (rec_by == uid) or (user.get("role") == "admin")
        result.append(
            {
                "id": r.id,
                "created_by": r.created_by,
                "title": r.title,
                "agenda": r.agenda,
                "project_id": r.project_id,
                "client_id": r.client_id,
                "kind": r.kind,
                "status": r.status,
                "scheduled_at": r.scheduled_at,
                "duration_minutes": r.duration_minutes,
                "meeting_link": r.meeting_link,
                "recording_url": r.recording_url if allowed else "",
                "recorded_by": getattr(r, "recorded_by", None),
                "recording_shared_with": getattr(r, "recording_shared_with", "") or "",
                "is_recorder": is_rec,
                "guest_emails": r.guest_emails,
                "attendee_ids": att_map.get(r.id, []),
                "created_at": r.created_at.isoformat() if r.created_at else None,
                "updated_at": r.updated_at.isoformat() if r.updated_at else None,
            }
        )
    return result


@router.post("/meetings/{meeting_id}/recording/share")
async def share_recording(
    meeting_id: str,
    payload: RecordingShareRequest,
    db: AsyncSession = Depends(get_db),
    user=Depends(get_current_user),
):
    uid = user["user_id"]
    mt = (await db.execute(select(Meeting).where(Meeting.id == meeting_id))).scalars().first()
    if not mt:
        raise HTTPException(status_code=404, detail="Meeting not found")

    rec_by = getattr(mt, "recorded_by", None) or mt.created_by
    if rec_by != uid and user.get("role") != "admin":
        raise HTTPException(
            status_code=403,
            detail="Only the person who recorded this meeting can change sharing permissions",
        )

    if payload.share_type == "private":
        mt.recording_shared_with = ""
    elif payload.share_type == "attendees":
        mt.recording_shared_with = "attendees"
    elif payload.share_type == "all":
        mt.recording_shared_with = "all"
    elif payload.share_type == "custom":
        mt.recording_shared_with = ",".join(sorted(set(payload.user_ids)))
    else:
        raise HTTPException(status_code=400, detail="Invalid share_type")

    await db.commit()
    await invalidate_table("meetings")
    try:
        await event_bus.broadcast("meetings", "update", meeting_id)
    except Exception:
        pass

    return {
        "ok": True,
        "meeting_id": meeting_id,
        "recording_shared_with": mt.recording_shared_with,
        "recorded_by": rec_by,
    }


@router.get("/meetings/{meeting_id}/recording/share")
async def get_recording_share(
    meeting_id: str,
    db: AsyncSession = Depends(get_db),
    user=Depends(get_current_user),
):
    uid = user["user_id"]
    mt = (await db.execute(select(Meeting).where(Meeting.id == meeting_id))).scalars().first()
    if not mt:
        raise HTTPException(status_code=404, detail="Meeting not found")

    rec_by = getattr(mt, "recorded_by", None) or mt.created_by
    shared = getattr(mt, "recording_shared_with", "") or ""

    att_rows = (
        (
            await db.execute(
                select(MeetingAttendee.user_id).where(MeetingAttendee.meeting_id == meeting_id)
            )
        )
        .scalars()
        .all()
    )

    return {
        "meeting_id": meeting_id,
        "recorded_by": rec_by,
        "is_recorder": rec_by == uid or user.get("role") == "admin",
        "recording_shared_with": shared,
        "attendee_ids": list(set(att_rows)),
    }


@router.get("/meetings/calendar")
async def calendar_events(
    month: str = Query(..., description="YYYY-MM"),
    db: AsyncSession = Depends(get_db),
    user=Depends(get_current_user),
):
    # Calendar shows: meetings + holidays (approved leaves) + past attendance
    uid = user["user_id"]
    # Meetings for user in month
    start = f"{month}-01"
    # naive end: next month
    y, m = map(int, month.split("-"))
    nm = m + 1 if m < 12 else 1
    ny = y if m < 12 else y + 1
    end = f"{ny:04d}-{nm:02d}-01"
    att_rows = (
        (await db.execute(select(MeetingAttendee.meeting_id).where(MeetingAttendee.user_id == uid)))
        .scalars()
        .all()
    )
    meetings = (
        (
            await db.execute(
                select(Meeting).where(
                    and_(Meeting.scheduled_at >= start, Meeting.scheduled_at < end),
                    or_(
                        Meeting.created_by == uid, Meeting.id.in_(att_rows) if att_rows else false()
                    ),
                )
            )
        )
        .scalars()
        .all()
    )
    # Leaves taken (holidays) in month
    leaves = (
        (
            await db.execute(
                select(LeaveRequest).where(
                    and_(
                        LeaveRequest.user_id == uid,
                        LeaveRequest.status == "approved",
                        LeaveRequest.from_date >= start,
                        LeaveRequest.from_date < end,
                    )
                )
            )
        )
        .scalars()
        .all()
    )
    # Attendance in month (past)
    atts = (
        (
            await db.execute(
                select(Attendance).where(
                    and_(
                        Attendance.user_id == uid,
                        Attendance.work_date >= start,
                        Attendance.work_date < end,
                    )
                )
            )
        )
        .scalars()
        .all()
    )
    # Build dict events
    events: list[dict] = []
    for mt in meetings:
        events.append(
            {
                "date": mt.scheduled_at[:10],
                "kind": "meeting",
                "title": mt.title,
                "project_id": mt.project_id,
                "client_id": mt.client_id,
                "meeting_id": mt.id,
                "duration": mt.duration_minutes,
                "is_host": mt.created_by == uid,
            }
        )
    for lv in leaves:
        events.append(
            {
                "date": lv.from_date,
                "kind": "holiday",
                "title": f"Leave: {lv.reason[:20] or 'Holiday'}",
                "from": lv.from_date,
                "to": lv.to_date,
                "status": lv.status,
            }
        )
    for at in atts:
        events.append(
            {
                "date": at.work_date,
                "kind": "attendance",
                "title": f"Attendance {at.status}",
                "status": at.status,
                "work_mode": at.work_mode,
                "check_in": at.check_in,
                "check_out": at.check_out,
            }
        )
    # Sort by date
    events.sort(key=lambda e: e["date"])
    return {"month": month, "events": events}


@router.patch("/meetings/by-link/{meeting_link:path}")
async def update_meeting_title(
    meeting_link: str,
    payload: dict,
    db: AsyncSession = Depends(get_db),
    user=Depends(get_current_user),
):
    clean_link = meeting_link.strip()
    colon_link = clean_link.replace("-", ":")
    hyphen_link = clean_link.replace(":", "-")
    mt = (
        (
            await db.execute(
                select(Meeting).where(
                    or_(
                        Meeting.meeting_link == clean_link,
                        Meeting.meeting_link == colon_link,
                        Meeting.meeting_link == hyphen_link,
                        Meeting.id == clean_link,
                    )
                )
            )
        )
        .scalars()
        .first()
    )
    title = (payload.get("title") or "").strip()[:200]
    if not title:
        title = "Unlisted Meeting"

    if not mt:
        now_iso = now_ist().isoformat()
        mt = Meeting(
            created_by=user["user_id"],
            title=title,
            agenda="",
            kind="meeting",
            status="ongoing",
            scheduled_at=now_iso,
            duration_minutes=30,
            meeting_link=clean_link,
        )
        db.add(mt)
        await db.flush()
        db.add(
            MeetingAttendee(
                meeting_id=mt.id,
                user_id=user["user_id"],
                status="joined",
                joined_at=now_iso,
                is_host=1,
            )
        )
    else:
        is_admin_mgr = any(r in ("admin", "manager") for r in user.get("roles", []))
        is_creator = mt.created_by == user["user_id"]
        att = (
            (
                await db.execute(
                    select(MeetingAttendee).where(
                        MeetingAttendee.meeting_id == mt.id,
                        MeetingAttendee.user_id == user["user_id"],
                    )
                )
            )
            .scalars()
            .first()
        )
        if not (is_admin_mgr or is_creator or att):
            raise HTTPException(status_code=403, detail="Not authorized to rename this meeting")
        mt.title = title

    await db.commit()
    await db.refresh(mt)
    await event_bus.broadcast("meetings", "update", mt.id)
    await invalidate_table("meetings", user["user_id"], mt.id)
    return {"ok": True, "title": mt.title}


@router.get("/meetings/{meeting_id}")
async def get_meeting(
    meeting_id: str, db: AsyncSession = Depends(get_db), user=Depends(get_current_user)
):
    mt = (await db.execute(select(Meeting).where(Meeting.id == meeting_id))).scalars().first()
    if not mt:
        raise HTTPException(status_code=404, detail="Meeting not found")
    # Privacy: must be host or attendee
    att = (
        (
            await db.execute(
                select(MeetingAttendee).where(
                    and_(
                        MeetingAttendee.meeting_id == meeting_id,
                        MeetingAttendee.user_id == user["user_id"],
                    )
                )
            )
        )
        .scalars()
        .first()
    )
    if not att and mt.created_by != user["user_id"]:
        raise HTTPException(status_code=403, detail="Not invited")
    attendees = (
        (await db.execute(select(MeetingAttendee).where(MeetingAttendee.meeting_id == meeting_id)))
        .scalars()
        .all()
    )
    return {"meeting": mt, "attendees": attendees, "is_host": mt.created_by == user["user_id"]}


@router.post("/meetings/{meeting_id_or_link:path}/end")
async def end_meeting(
    meeting_id_or_link: str, db: AsyncSession = Depends(get_db), user=Depends(get_current_user)
):
    clean_link = meeting_id_or_link.strip()
    colon_link = clean_link.replace("-", ":")
    mt = (
        (await db.execute(
            select(Meeting).where(
                or_(
                    Meeting.id == clean_link,
                    Meeting.meeting_link == clean_link,
                    Meeting.meeting_link == colon_link
                )
            )
        )).scalars().first()
    )
    if not mt:
        raise HTTPException(status_code=404, detail="Meeting not found")

    uid = user["user_id"]
    attendees = (
        (await db.execute(select(MeetingAttendee).where(MeetingAttendee.meeting_id == mt.id)))
        .scalars()
        .all()
    )

    is_attendee = any(a.user_id == uid for a in attendees)
    if mt.created_by != uid and (mt.kind != "call" or not is_attendee):
        raise HTTPException(status_code=403, detail="Only host (creator) can end meeting")

    # Missed call logic
    if mt.kind == "call" and len(attendees) == 2 and mt.status != "ended":
        host_id = mt.created_by
        callee = next((a for a in attendees if a.user_id != host_id), None)
        if callee and not callee.joined_at:
            from app.models.workplace import Channel, Message
            all_ids = sorted([host_id, callee.user_id])
            dm_id = f"dm:{all_ids[0]}:{all_ids[1]}"
            db.add(Message(
                channel_id=dm_id,
                sender_id=host_id,
                content="\u274c Missed call"
            ))
            await event_bus.broadcast("chat", "message", dm_id)

    mt.status = "ended"
    now = now_ist().isoformat()
    for at in attendees:
        if at.joined_at and not at.left_at:
            at.left_at = now
            try:
                j = datetime.fromisoformat(
                    at.joined_at.replace("Z", "").replace("+05:30", "+05:30")
                )
                l = datetime.fromisoformat(now.replace("Z", ""))
                at.duration_secs = int((l - j).total_seconds())
            except Exception:
                pass
    await db.commit()
    await event_bus.broadcast("meetings", "update", str(mt.id) or "")
    await invalidate_table("meetings", user["user_id"], str(mt.id))
    return {"ok": True, "meeting_id": mt.id}


@router.get("/meetings/{meeting_id}/attendance")
async def attendance_report(
    meeting_id: str, db: AsyncSession = Depends(get_db), user=Depends(get_current_user)
):
    mt = (await db.execute(select(Meeting).where(Meeting.id == meeting_id))).scalars().first()
    if not mt:
        raise HTTPException(status_code=404, detail="Meeting not found")
    if mt.created_by != user["user_id"]:
        raise HTTPException(status_code=403, detail="Only host can view attendance")
    rows = (
        (await db.execute(select(MeetingAttendee).where(MeetingAttendee.meeting_id == meeting_id)))
        .scalars()
        .all()
    )
    return [
        {
            "user_id": r.user_id,
            "joined_at": r.joined_at,
            "left_at": r.left_at,
            "duration_secs": r.duration_secs,
            "status": r.status,
            "is_host": bool(r.is_host),
        }
        for r in rows
    ]


# ---- Guest ask-to-join lobby — host side ----
from pydantic import BaseModel as _BM


class KnockDecision(_BM):
    decision: str  # admitted | denied


@router.get("/meetings/{room}/knocks")
async def list_knocks(
    room: str, db: AsyncSession = Depends(get_db), user=Depends(get_current_user)
):
    from datetime import datetime

    from app.models.workplace import MeetingKnock

    clean = room.strip()
    room_variants = {
        clean,
        clean.replace(":", "-"),
        clean.replace("-", ":"),
        clean.lower(),
        clean.lower().replace(":", "-"),
        clean.lower().replace("-", ":"),
    }

    # Lazy-expire stale pendings so the host never sees ghosts
    rows = (
        (
            await db.execute(
                select(MeetingKnock).where(
                    MeetingKnock.meeting_link.in_(room_variants), MeetingKnock.status == "pending"
                )
            )
        )
        .scalars()
        .all()
    )
    now = datetime.utcnow()
    out = []
    for k in rows:
        if (now - k.created_at.replace(tzinfo=None)).total_seconds() > 300:
            k.status = "expired"
            continue
        out.append({"id": k.id, "name": k.guest_name, "created_at": k.created_at.isoformat()})
    if len(out) != len(rows):
        await db.commit()
    return out


@router.post("/knocks/{knock_id}/decide")
async def decide_knock(
    knock_id: str,
    payload: KnockDecision,
    db: AsyncSession = Depends(get_db),
    user=Depends(get_current_user),
):
    from app.core.ist import now_ist
    from app.models.workplace import MeetingKnock

    k = (
        (await db.execute(select(MeetingKnock).where(MeetingKnock.id == knock_id)))
        .scalars()
        .first()
    )
    if not k:
        raise HTTPException(status_code=404, detail="Unknown knock")
    if k.status != "pending":
        raise HTTPException(status_code=409, detail=f"Already {k.status}")
    if payload.decision not in ("admitted", "denied"):
        raise HTTPException(status_code=400, detail="decision must be admitted|denied")
    if payload.decision == "admitted":
        identity = f"guest:{k.id[:8]}{uuid.uuid4().hex[:4]}"
        try:
            from app.routers.livekit import _mint_token

            k.guest_token = _mint_token(k.meeting_link, identity, k.guest_name)
        except Exception as e:
            raise HTTPException(status_code=502, detail=f"Token mint failed: {e}")
        k.guest_identity = identity
    k.status = payload.decision
    k.decided_by = user["user_id"]
    k.decided_at = now_ist()
    await db.commit()
    return {"id": k.id, "status": k.status}


# ---- Calendar page: personal events + daily meetings + meeting delete ----
class EventCreate(_BM):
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


@router.post("/meetings/daily", status_code=201)
async def create_daily_meeting(
    payload: DailyMeetingCreate, db: AsyncSession = Depends(get_db), user=Depends(get_current_user)
):
    host_id = user["user_id"]
    if not payload.title.strip():
        raise HTTPException(status_code=400, detail="Title is required")
    if not payload.time.strip():
        raise HTTPException(status_code=400, detail="Time is required")

    start_date_str = (payload.start_date or "").strip()[:10]
    try:
        start_dt = datetime.strptime(start_date_str, "%Y-%m-%d")
    except Exception:
        start_dt = now_ist()

    short_id = uuid.uuid4().hex[:8]
    room = f"mtg:daily:{short_id}"
    attendees = list({*payload.attendee_ids, host_id})

    client_id = payload.client_id
    if not client_id and payload.project_id:
        proj = (
            (await db.execute(select(Project).where(Project.id == payload.project_id)))
            .scalars()
            .first()
        )
        if proj:
            client_id = proj.client_id
    if client_id and not await _can_access_client(db, user, client_id):
        raise HTTPException(
            status_code=403,
            detail="Forbidden: only users dealing with this client or managers can access client information",
        )

    created_meetings = []
    # Determine which weekdays to schedule on (0=Mon, 1=Tue, 2=Wed, 3=Thu, 4=Fri, 5=Sat, 6=Sun)
    if payload.recurrence_pattern == "custom" and payload.custom_days:
        target_weekdays = set(payload.custom_days)
    elif payload.recurrence_pattern == "weekdays" or payload.weekdays_only:
        target_weekdays = {0, 1, 2, 3, 4}
    elif payload.recurrence_pattern == "weekly":
        target_weekdays = {start_dt.weekday()}
    elif payload.custom_days:
        target_weekdays = set(payload.custom_days)
    else:  # daily
        target_weekdays = {0, 1, 2, 3, 4, 5, 6}

    days_to_generate = 12 * 7 if payload.recurrence_pattern == "weekly" else max(1, min(payload.days_count, 60))
    guest_str = ",".join(e.strip() for e in payload.guest_emails if e.strip())[:2000]

    for i in range(days_to_generate):
        cur = start_dt + timedelta(days=i)
        if cur.weekday() not in target_weekdays:
            continue

        date_str = cur.strftime("%Y-%m-%d")
        time_clean = payload.time.strip()
        if len(time_clean) == 5:
            time_clean += ":00"
        sched_iso = f"{date_str}T{time_clean}+05:30"

        m = Meeting(
            created_by=host_id,
            title=payload.title.strip(),
            agenda=payload.agenda or "Daily recurring meeting",
            project_id=payload.project_id,
            client_id=client_id,
            kind="meeting",
            status=STATUS_MAP["scheduled"],
            scheduled_at=sched_iso,
            duration_minutes=payload.duration_minutes,
            meeting_link=room,
            guest_emails=guest_str,
        )
        db.add(m)
        await db.flush()
        created_meetings.append(m)

        for uid in attendees:
            db.add(
                MeetingAttendee(
                    meeting_id=m.id,
                    user_id=uid,
                    status="invited",
                    is_host=1 if uid == host_id else 0,
                )
            )

    # In-app notifications and email dispatch to all attendees
    from app.utils.notifications import create_notification

    actor_name = getattr(user.get("profile"), "full_name", None) or "A colleague"
    day_abbrs = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
    if target_weekdays == {0, 1, 2, 3, 4}:
        recur_str = "Every weekday (Mon–Fri)"
    elif target_weekdays == {0, 1, 2, 3, 4, 5, 6}:
        recur_str = "Every day"
    elif len(target_weekdays) == 1:
        recur_str = f"Weekly on {day_abbrs[list(target_weekdays)[0]]}"
    else:
        recur_str = f"Weekly on {', '.join(day_abbrs[d] for d in sorted(target_weekdays))}"
    time_display = payload.time[:5]

    for uid in attendees:
        # Send in-app notification (shows in top bell icon) and email
        await create_notification(
            db,
            user_id=uid,
            title=f"Daily Meeting: {payload.title.strip()}",
            body=f"{actor_name} scheduled daily meeting at {time_display} IST ({recur_str}). Click to join.",
            kind="meeting",
            link=f"/meetings?room={room}",
            email_kind="daily_meeting",
            email_vars={
                "title": payload.title.strip(),
                "time": time_display,
                "recurrence": recur_str,
                "room": room,
            },
            email_actor=actor_name,
        )

    await db.commit()

    # Invalidate cache and broadcast SSE
    await event_bus.broadcast("meetings", "insert", room)
    await event_bus.broadcast("notifications", "insert", room)
    for uid in attendees:
        await invalidate_table("meetings", uid)
        await invalidate_table("notifications", uid)

    return {
        "ok": True,
        "room": room,
        "created_count": len(created_meetings),
        "first_id": created_meetings[0].id if created_meetings else None,
    }


@router.get("/calendar/events")
async def list_events(
    month: str = Query(..., description="YYYY-MM"),
    db: AsyncSession = Depends(get_db),
    user=Depends(get_current_user),
):
    from app.models.workplace import CalendarEvent

    y, m = map(int, month.split("-"))
    nm = m + 1 if m < 12 else 1
    ny = y if m < 12 else y + 1
    start, end = f"{y:04d}-{m:02d}-01", f"{ny:04d}-{nm:02d}-01"
    rows = (
        (
            await db.execute(
                select(CalendarEvent)
                .where(
                    CalendarEvent.user_id == user["user_id"],
                    CalendarEvent.event_date >= start,
                    CalendarEvent.event_date < end,
                )
                .order_by(CalendarEvent.event_date.asc())
            )
        )
        .scalars()
        .all()
    )
    return [
        {"id": r.id, "title": r.title, "event_date": r.event_date, "time": r.time, "notes": r.notes}
        for r in rows
    ]


@router.post("/calendar/events", status_code=201)
async def create_event(
    payload: EventCreate, db: AsyncSession = Depends(get_db), user=Depends(get_current_user)
):
    from app.models.workplace import CalendarEvent

    if not payload.title.strip() or not payload.event_date:
        raise HTTPException(status_code=400, detail="Title and date required")

    if payload.is_daily and payload.time:
        daily_req = DailyMeetingCreate(
            title=payload.title,
            project_id=payload.project_id,
            time=payload.time,
            start_date=payload.event_date,
            duration_minutes=payload.duration_minutes,
            attendee_ids=payload.attendee_ids,
            guest_emails=payload.guest_emails,
            weekdays_only=payload.weekdays_only,
            agenda=payload.notes,
        )
        res = await create_daily_meeting(daily_req, db, user)
        return {
            "id": res.get("first_id") or str(uuid.uuid4()),
            "title": payload.title.strip(),
            "event_date": payload.event_date,
            "time": payload.time,
            "notes": payload.notes,
            "is_daily": True,
            "room": res.get("room"),
        }

    ev = CalendarEvent(
        user_id=user["user_id"],
        title=payload.title.strip()[:120],
        event_date=payload.event_date,
        time=payload.time or None,
        notes=(payload.notes or "")[:500],
    )
    db.add(ev)
    await db.commit()
    await db.refresh(ev)
    await event_bus.broadcast("calendar_events", "insert", str(ev.id) or "")
    return {
        "id": ev.id,
        "title": ev.title,
        "event_date": ev.event_date,
        "time": ev.time,
        "notes": ev.notes,
    }


@router.delete("/calendar/events/{event_id}")
async def delete_event(
    event_id: str, db: AsyncSession = Depends(get_db), user=Depends(get_current_user)
):
    from app.models.workplace import CalendarEvent

    ev = (
        (await db.execute(select(CalendarEvent).where(CalendarEvent.id == event_id)))
        .scalars()
        .first()
    )
    if not ev:
        raise HTTPException(status_code=404, detail="Event not found")
    if ev.user_id != user["user_id"]:
        raise HTTPException(status_code=403, detail="Only the owner can delete this event")
    await db.delete(ev)
    await db.commit()
    await event_bus.broadcast("calendar_events", "delete", str(event_id) or "")
    return {"ok": True}


@router.put("/meetings/{meeting_id}")
async def update_meeting(
    meeting_id: str,
    payload: MeetingUpdate,
    db: AsyncSession = Depends(get_db),
    user=Depends(get_current_user),
):
    mt = (await db.execute(select(Meeting).where(Meeting.id == meeting_id))).scalars().first()
    if not mt:
        raise HTTPException(status_code=404, detail="Meeting not found")

    uid = user["user_id"]
    roles = user.get("roles", [])
    is_admin_mgr = is_privileged(roles) or any(r in ("admin", "manager") for r in roles)
    if mt.created_by != uid and not is_admin_mgr:
        # Check if user is a host attendee
        is_host = (
            await db.execute(
                select(MeetingAttendee.id).where(
                    MeetingAttendee.meeting_id == meeting_id,
                    MeetingAttendee.user_id == uid,
                    MeetingAttendee.is_host == 1,
                )
            )
        ).scalars().first()
        if not is_host:
            raise HTTPException(
                status_code=403, detail="Forbidden: only the meeting host or managers can edit this meeting"
            )

    # Client verification if client_id is updated
    target_client_id = payload.client_id if payload.client_id is not None else mt.client_id
    if target_client_id and target_client_id != "none" and target_client_id != mt.client_id:
        if not await _can_access_client(db, user, target_client_id):
            raise HTTPException(
                status_code=403,
                detail="Forbidden: only users dealing with this client or managers can access client information",
            )

    is_series = bool(mt.meeting_link and mt.meeting_link.startswith("mtg:daily:"))
    new_project_id = (
        payload.project_id if payload.project_id != "none" else None
    ) if payload.project_id is not None else mt.project_id
    new_client_id = (
        payload.client_id if payload.client_id != "none" else None
    ) if payload.client_id is not None else mt.client_id
    new_guest_str = (
        ",".join(e.strip() for e in payload.guest_emails if e.strip())[:2000]
        if payload.guest_emails is not None
        else mt.guest_emails
    )
    new_duration = payload.duration_minutes if payload.duration_minutes is not None else mt.duration_minutes
    new_title = payload.title.strip() if payload.title is not None else mt.title
    new_agenda = payload.agenda if payload.agenda is not None else mt.agenda

    # Check if updating recurring series
    if payload.update_series and is_series:
        current_date_str = mt.scheduled_at[:10]
        future_meetings = list(
            (
                await db.execute(
                    select(Meeting).where(
                        Meeting.meeting_link == mt.meeting_link,
                        Meeting.scheduled_at >= current_date_str,
                        Meeting.status == "scheduled",
                    ).order_by(Meeting.scheduled_at.asc())
                )
            )
            .scalars()
            .all()
        )

        # If custom_days or recurrence_pattern was provided, reschedule series on new days
        if payload.custom_days is not None or payload.recurrence_pattern is not None:
            if payload.recurrence_pattern == "custom" and payload.custom_days:
                target_weekdays = set(payload.custom_days)
            elif payload.recurrence_pattern == "weekdays":
                target_weekdays = {0, 1, 2, 3, 4}
            elif payload.recurrence_pattern == "daily":
                target_weekdays = {0, 1, 2, 3, 4, 5, 6}
            elif payload.custom_days:
                target_weekdays = set(payload.custom_days)
            else:
                target_weekdays = {0, 1, 2, 3, 4}

            # Delete future instances
            for fm in future_meetings:
                for att in (
                    await db.execute(select(MeetingAttendee).where(MeetingAttendee.meeting_id == fm.id))
                ).scalars().all():
                    await db.delete(att)
                await db.delete(fm)

            try:
                start_dt = datetime.strptime(current_date_str, "%Y-%m-%d")
            except Exception:
                start_dt = now_ist()

            time_clean = (payload.time or mt.scheduled_at[11:16]).strip()
            if len(time_clean) == 5:
                time_clean += ":00"

            all_attendees = list(
                {*payload.attendee_ids, mt.created_by}
                if payload.attendee_ids is not None
                else {
                    att.user_id
                    for att in (
                        await db.execute(
                            select(MeetingAttendee.user_id).where(MeetingAttendee.meeting_id == mt.id)
                        )
                    ).scalars().all()
                }
            )

            for i in range(45):
                cur = start_dt + timedelta(days=i)
                if cur.weekday() not in target_weekdays:
                    continue
                date_str = cur.strftime("%Y-%m-%d")
                sched_iso = f"{date_str}T{time_clean}+05:30"
                new_m = Meeting(
                    created_by=mt.created_by,
                    title=new_title,
                    agenda=new_agenda,
                    project_id=new_project_id,
                    client_id=new_client_id,
                    kind=mt.kind,
                    status=STATUS_MAP["scheduled"],
                    scheduled_at=sched_iso,
                    duration_minutes=new_duration,
                    meeting_link=mt.meeting_link,
                    guest_emails=new_guest_str,
                )
                db.add(new_m)
                await db.flush()
                for uid_att in all_attendees:
                    db.add(
                        MeetingAttendee(
                            meeting_id=new_m.id,
                            user_id=uid_att,
                            status="invited",
                            is_host=1 if uid_att == mt.created_by else 0,
                        )
                    )
        else:
            # Metadata or time changed across future meetings
            new_time = (payload.time or "").strip()
            if len(new_time) == 5:
                new_time += ":00"

            all_attendees = (
                list({*payload.attendee_ids, mt.created_by})
                if payload.attendee_ids is not None
                else None
            )

            for fm in future_meetings:
                fm.title = new_title
                fm.agenda = new_agenda
                fm.project_id = new_project_id
                fm.client_id = new_client_id
                fm.duration_minutes = new_duration
                fm.guest_emails = new_guest_str
                if new_time:
                    date_part = fm.scheduled_at[:10]
                    fm.scheduled_at = f"{date_part}T{new_time}+05:30"

                if all_attendees is not None:
                    curr_atts = (
                        await db.execute(select(MeetingAttendee).where(MeetingAttendee.meeting_id == fm.id))
                    ).scalars().all()
                    for cat in curr_atts:
                        await db.delete(cat)
                    for uid_att in all_attendees:
                        db.add(
                            MeetingAttendee(
                                meeting_id=fm.id,
                                user_id=uid_att,
                                status="invited",
                                is_host=1 if uid_att == mt.created_by else 0,
                            )
                        )
    else:
        # Single occurrence update
        mt.title = new_title
        mt.agenda = new_agenda
        mt.project_id = new_project_id
        mt.client_id = new_client_id
        mt.duration_minutes = new_duration
        mt.guest_emails = new_guest_str

        if payload.date or payload.time or payload.scheduled_at:
            if payload.scheduled_at and "T" in payload.scheduled_at:
                mt.scheduled_at = payload.scheduled_at
            else:
                date_part = payload.date or mt.scheduled_at[:10]
                time_clean = (payload.time or mt.scheduled_at[11:16]).strip()
                if len(time_clean) == 5:
                    time_clean += ":00"
                mt.scheduled_at = f"{date_part}T{time_clean}+05:30"

        if payload.attendee_ids is not None:
            all_attendees = list({*payload.attendee_ids, mt.created_by})
            curr_atts = (
                await db.execute(select(MeetingAttendee).where(MeetingAttendee.meeting_id == mt.id))
            ).scalars().all()
            for cat in curr_atts:
                await db.delete(cat)
            for uid_att in all_attendees:
                db.add(
                    MeetingAttendee(
                        meeting_id=mt.id,
                        user_id=uid_att,
                        status="invited",
                        is_host=1 if uid_att == mt.created_by else 0,
                    )
                )

    await db.commit()
    await event_bus.broadcast("meetings", "update", mt.id)
    await invalidate_table("meetings", uid, mt.id)
    return {"ok": True, "message": "Meeting updated successfully"}


@router.delete("/meetings/{meeting_id}")
async def delete_meeting(
    meeting_id: str,
    delete_series: bool = Query(False),
    db: AsyncSession = Depends(get_db),
    user=Depends(get_current_user),
):
    mt = (await db.execute(select(Meeting).where(Meeting.id == meeting_id))).scalars().first()
    if not mt:
        raise HTTPException(status_code=404, detail="Meeting not found")

    uid = user["user_id"]
    is_admin_mgr = any(r in ("admin", "manager") for r in user.get("roles", [])) or user.get(
        "role"
    ) in ("admin", "manager")

    if mt.created_by != uid and not is_admin_mgr:
        # If attendee, remove attendee entry so it leaves their history/calendar view
        att = (
            (
                await db.execute(
                    select(MeetingAttendee).where(
                        MeetingAttendee.meeting_id == meeting_id,
                        MeetingAttendee.user_id == uid,
                    )
                )
            )
            .scalars()
            .first()
        )
        if att:
            await db.delete(att)
            await db.commit()
            await event_bus.broadcast("meetings", "update", str(meeting_id) or "")
            await invalidate_table("meetings", uid, str(meeting_id))
            return {"ok": True, "removed": True}
        raise HTTPException(
            status_code=403, detail="Only the host or admin can delete this meeting"
        )

    from app.models.workplace import MeetingKnock

    # If delete_series is requested and it's a recurring series:
    if delete_series and mt.meeting_link and mt.meeting_link.startswith("mtg:daily:"):
        series_meetings = (
            await db.execute(
                select(Meeting).where(
                    Meeting.meeting_link == mt.meeting_link,
                    Meeting.scheduled_at >= mt.scheduled_at[:10],
                )
            )
        ).scalars().all()
        for sm in series_meetings:
            for att in (
                await db.execute(select(MeetingAttendee).where(MeetingAttendee.meeting_id == sm.id))
            ).scalars().all():
                await db.delete(att)
            await db.delete(sm)
        for k in (
            await db.execute(select(MeetingKnock).where(MeetingKnock.meeting_link == mt.meeting_link))
        ).scalars().all():
            await db.delete(k)
        await db.commit()
        await event_bus.broadcast("meetings", "delete", str(meeting_id) or "")
        await invalidate_table("meetings", uid, str(meeting_id))
        return {"ok": True, "series_deleted": True}

    for att in (
        (await db.execute(select(MeetingAttendee).where(MeetingAttendee.meeting_id == meeting_id)))
        .scalars()
        .all()
    ):
        await db.delete(att)
    for k in (
        (await db.execute(select(MeetingKnock).where(MeetingKnock.meeting_link == mt.meeting_link)))
        .scalars()
        .all()
    ):
        await db.delete(k)
    await db.delete(mt)
    await db.commit()
    await event_bus.broadcast("meetings", "delete", str(meeting_id) or "")
    await invalidate_table("meetings", uid, str(meeting_id))
    return {"ok": True}
