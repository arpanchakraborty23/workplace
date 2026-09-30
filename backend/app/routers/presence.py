"""Presence API (Teams-like availability).

Prefix: /api/presence
- GET  /me         own presence (effective status resolved server-side)
- PUT  /me         set manual status (available/busy/dnd/brb/offline) + optional message/DND timer
- POST /heartbeat  activity ping; body {in_call, in_meeting} flags a live call
- GET  /team       everyone’s effective presence (for Chat roster / Team page)

Effective-status priority:
  on_leave > do_not_disturb(active timer) > in_meeting/in_call > manual busy/brb >
  auto (available <5m idle, away <15m, offline beyond) ; manual offline sticks.
"""

from datetime import datetime, timedelta
from typing import overload

from fastapi import APIRouter, Depends
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.ist import now_ist
from app.core.security import get_current_user
from app.db.session import get_db
from app.models.hr import LeaveRequest
from app.models.presence import MANUAL_STATUSES, UserPresence
from app.models.user import Profile
from app.models.workplace import Meeting, MeetingAttendee
from app.schemas.presence import HeartbeatIn, PresenceResponse, PresenceSet

router = APIRouter(prefix="/api/presence", tags=["presence"])

AWAY_AFTER = timedelta(minutes=5)
OFFLINE_AFTER = timedelta(minutes=15)


@overload
def _naive(dt: None) -> None: ...


@overload
def _naive(dt: datetime) -> datetime: ...


def _naive(dt: datetime | None) -> datetime | None:
    if dt is None:
        return None
    try:
        return dt.replace(tzinfo=None)
    except Exception:
        return dt


async def _on_leave_today(db: AsyncSession, user_id: str) -> bool:
    today = now_ist().date().isoformat()
    rows = (
        (
            await db.execute(
                select(LeaveRequest).where(
                    LeaveRequest.user_id == user_id,
                    LeaveRequest.status == "approved",
                    LeaveRequest.is_wfh == False,  # noqa: E712
                    LeaveRequest.from_date <= today,
                    LeaveRequest.to_date >= today,
                )
            )
        )
        .scalars()
        .all()
    )
    return len(rows) > 0


async def _in_ongoing_meeting(db: AsyncSession, user_id: str) -> bool:
    try:
        mids = (
            (
                await db.execute(
                    select(MeetingAttendee.meeting_id).where(MeetingAttendee.user_id == user_id)
                )
            )
            .scalars()
            .all()
        )
        stmt = select(Meeting.id).where(Meeting.status == "ongoing")
        if mids:
            stmt = stmt.where(or_(Meeting.id.in_(mids), Meeting.created_by == user_id))
        else:
            stmt = stmt.where(Meeting.created_by == user_id)
        rows = (await db.execute(stmt)).scalars().all()
        return len(rows) > 0
    except Exception:
        return False


async def _effective(
    db: AsyncSession, row: UserPresence | None, user_id: str, now: datetime
) -> str:
    if row is None:
        return "offline"
    if row.status == "offline" and row.source == "manual":
        return "offline"
    try:
        if await _on_leave_today(db, user_id):
            return "on_leave"
    except Exception:
        pass
    if row.source == "manual" and row.status == "do_not_disturb":
        if row.dnd_until is None:
            return "do_not_disturb"
        dnd_naive = _naive(row.dnd_until)
        if dnd_naive is not None and dnd_naive > now:
            return "do_not_disturb"
    # System in-meeting expires after 15 min without a heartbeat refresh.
    if row.status == "in_meeting" and row.source == "system" and row.last_active:
        last_naive = _naive(row.last_active)
        if last_naive is not None and (now - last_naive) <= OFFLINE_AFTER:
            return "in_meeting"
    try:
        if await _in_ongoing_meeting(db, user_id):
            return "in_meeting"
    except Exception:
        pass
    if row.source == "manual" and row.status in ("busy", "be_right_back"):
        return row.status
    last = _naive(row.last_active) or _naive(row.updated_at) or now
    idle = now - last
    if idle <= AWAY_AFTER:
        return "available"
    if idle <= OFFLINE_AFTER:
        return "away"
    return "offline"


def _to_resp(
    row: UserPresence, user_id: str, effective: str, profile: Profile | None = None
) -> dict:
    return {
        "user_id": user_id,
        "status": row.status if row else "offline",
        "effective_status": effective,
        "message": row.message if row else None,
        "source": row.source if row else "auto",
        "last_active": row.last_active if row else None,
        "updated_at": row.updated_at if row else None,
        "user_email": getattr(profile, "email", None) if profile else None,
        "user_name": getattr(profile, "full_name", None) if profile else None,
    }


async def _get_or_create(db: AsyncSession, user_id: str) -> UserPresence:
    row = (
        (await db.execute(select(UserPresence).where(UserPresence.user_id == user_id)))
        .scalars()
        .first()
    )
    if not row:
        row = UserPresence(user_id=user_id, status="available", source="auto")
        db.add(row)
        await db.flush()
    return row


@router.get("/me", response_model=PresenceResponse)
async def my_presence(db: AsyncSession = Depends(get_db), user=Depends(get_current_user)):
    uid = user["user_id"]
    row = (
        (await db.execute(select(UserPresence).where(UserPresence.user_id == uid)))
        .scalars()
        .first()
    )
    now = _naive(now_ist())
    eff = await _effective(db, row, uid, now)
    if row is None:
        return _to_resp(UserPresence(user_id=uid, status="offline", source="auto"), uid, eff)
    return _to_resp(row, uid, eff)


@router.put("/me", response_model=PresenceResponse)
async def set_presence(
    payload: PresenceSet,
    db: AsyncSession = Depends(get_db),
    user=Depends(get_current_user),
):
    uid = user["user_id"]
    if payload.status not in MANUAL_STATUSES:
        payload.status = "available"
    row = await _get_or_create(db, uid)
    now = now_ist()
    row.status = payload.status
    row.message = (payload.message or "").strip()[:140] or None
    row.source = "manual"
    row.dnd_until = (
        (now + timedelta(minutes=payload.dnd_minutes))
        if (payload.status == "do_not_disturb" and payload.dnd_minutes)
        else None
    )
    row.last_active = now
    row.updated_at = now
    await db.commit()
    await db.refresh(row)
    eff = await _effective(db, row, uid, _naive(now))
    return _to_resp(row, uid, eff)


@router.post("/heartbeat", response_model=PresenceResponse)
async def heartbeat(
    payload: HeartbeatIn,
    db: AsyncSession = Depends(get_db),
    user=Depends(get_current_user),
):
    uid = user["user_id"]
    row = await _get_or_create(db, uid)
    now = now_ist()
    row.last_active = now
    if payload.in_call or payload.in_meeting:
        # Live call wins over idle-derived states (but not leave/DND).
        if row.source != "manual" or row.status not in ("do_not_disturb", "busy", "offline"):
            row.status = "in_meeting"
            row.source = "system"
    elif row.source == "system" and row.status == "in_meeting":
        # Call ended — fall back to auto availability.
        row.status = "available"
        row.source = "auto"
    elif row.source != "manual":
        row.status = "available"
        row.source = "auto"
    # Manual offline sticks; manual available fades via reader logic.
    row.updated_at = now
    await db.commit()
    await db.refresh(row)
    eff = await _effective(db, row, uid, _naive(now))
    return _to_resp(row, uid, eff)


@router.get("/team", response_model=list[PresenceResponse])
async def team_presence(db: AsyncSession = Depends(get_db), user=Depends(get_current_user)):
    profiles = (await db.execute(select(Profile))).scalars().all()
    rows = (await db.execute(select(UserPresence))).scalars().all()
    by_user = {r.user_id: r for r in rows}
    now = _naive(now_ist())
    out = []
    for p in profiles:
        row = by_user.get(p.user_id)
        if row is None:
            row = UserPresence(user_id=p.user_id, status="offline", source="auto")
        eff = await _effective(db, by_user.get(p.user_id), p.user_id, now)
        out.append(_to_resp(row, p.user_id, eff, p))
    # Most-recently-active first so online teammates surface at top.
    out.sort(
        key=lambda d: (d["effective_status"] == "offline", str(d["last_active"] or "")),
        reverse=False,
    )
    return out
