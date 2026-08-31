"""Leave application endpoint — validates, auto-provisions yearly balance, creates request.

Approval routing stays reporting-based: requests are approved by the requester's
direct manager_id (team_lead/manager) with admin fallback for top-of-org.
"""

from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import and_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.events import event_bus
from app.core.security import get_current_user
from app.db.session import get_db
from app.models.hr import LeaveBalance, LeaveRequest, LeaveType

router = APIRouter(prefix="/api/leaves", tags=["leaves"])


class ApplyPayload(BaseModel):
    leave_type_id: str | None = None  # required unless is_wfh
    is_wfh: bool = False
    from_date: str  # YYYY-MM-DD
    to_date: str  # YYYY-MM-DD
    reason: str = ""


def _days(a: str, b: str) -> int:
    try:
        d1 = datetime.strptime(a, "%Y-%m-%d")
        d2 = datetime.strptime(b, "%Y-%m-%d")
        return max(1, (d2 - d1).days + 1)
    except Exception:
        return 1


@router.post("/apply", status_code=201)
async def apply_leave(
    payload: ApplyPayload, db: AsyncSession = Depends(get_db), user=Depends(get_current_user)
):
    uid = user["user_id"]
    if payload.to_date < payload.from_date:
        raise HTTPException(status_code=400, detail="To date can't be before from date")

    if payload.is_wfh:
        req = LeaveRequest(
            user_id=uid,
            leave_type_id=None,
            from_date=payload.from_date,
            to_date=payload.to_date,
            reason=payload.reason[:500],
            is_wfh=True,
            status="pending",
        )
        db.add(req)
        await db.commit()
        await db.refresh(req)
        await event_bus.broadcast("leave_requests", "insert", str(req.id) or "")
        return req

    if not payload.leave_type_id:
        raise HTTPException(status_code=400, detail="Pick a leave type")
    lt = (
        (await db.execute(select(LeaveType).where(LeaveType.id == payload.leave_type_id)))
        .scalars()
        .first()
    )
    if not lt:
        raise HTTPException(status_code=404, detail="Unknown leave type")

    year = int(payload.from_date[:4])
    days = _days(payload.from_date, payload.to_date)

    # Auto-provision this year's balance from the type quota (fresh each year)
    bal = (
        (
            await db.execute(
                select(LeaveBalance).where(
                    and_(
                        LeaveBalance.user_id == uid,
                        LeaveBalance.leave_type_id == lt.id,
                        LeaveBalance.year == year,
                    )
                )
            )
        )
        .scalars()
        .first()
    )
    if not bal:
        bal = LeaveBalance(
            user_id=uid,
            leave_type_id=lt.id,
            total=int(lt.default_annual_quota or 12),
            used=0,
            year=year,
        )
        db.add(bal)
        await db.flush()

    available = int(bal.total) - int(bal.used or 0)
    if days > available:
        raise HTTPException(
            status_code=400, detail=f"Only {available} day(s) available for {lt.name}"
        )

    overlap = (
        (
            await db.execute(
                select(LeaveRequest).where(
                    and_(
                        LeaveRequest.user_id == uid,
                        LeaveRequest.status.in_(("pending", "approved")),
                        LeaveRequest.from_date <= payload.to_date,
                        LeaveRequest.to_date >= payload.from_date,
                    )
                )
            )
        )
        .scalars()
        .first()
    )
    if overlap:
        raise HTTPException(
            status_code=409, detail="You already have a request overlapping these dates"
        )

    req = LeaveRequest(
        user_id=uid,
        leave_type_id=lt.id,
        from_date=payload.from_date,
        to_date=payload.to_date,
        reason=payload.reason[:500],
        is_wfh=False,
        status="pending",
    )
    db.add(req)
    await db.commit()
    await db.refresh(req)
    await event_bus.broadcast("leave_requests", "insert", str(req.id) or "")

    # Notify the reporting person so they see it in approvals
    try:
        from sqlalchemy import select as sa_select

        from app.models.user import Profile
        from app.utils.notifications import create_notification

        me_prof = (
            (await db.execute(sa_select(Profile).where(Profile.user_id == uid))).scalars().first()
        )
        my_name = me_prof.full_name if me_prof else "An employee"
        boss = (
            (await db.execute(sa_select(Profile).where(Profile.user_id == me_prof.manager_id)))
            .scalars()
            .first()
            if me_prof and me_prof.manager_id
            else None
        )
        if boss:
            kind_txt = "WFH" if payload.is_wfh else lt.name
            await create_notification(
                db,
                user_id=boss.user_id,
                title=f"Leave request from {my_name}",
                body=f"{kind_txt} · {payload.from_date} → {payload.to_date} ({days}d)",
                kind="leave",
                link="/leaves",
                email_kind="leave_request",
                email_vars={
                    "leave_type": kind_txt,
                    "from_date": payload.from_date,
                    "to_date": payload.to_date,
                    "days": str(days),
                },
                email_actor=my_name,
            )
            await db.commit()
    except Exception:
        await db.rollback()
    return req
