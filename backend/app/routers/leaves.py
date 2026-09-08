"""Leave & WFH application endpoint — validates, auto-provisions yearly balance, creates request.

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
from app.services.cache import invalidate_table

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

    # ── WFH path ────────────────────────────────────────────────────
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

        # Notify the reporting person so they see it in approvals
        try:
            from sqlalchemy import select as sa_select

            from app.models.user import Profile
            from app.utils.notifications import create_notification

            me_prof = (
                (await db.execute(sa_select(Profile).where(Profile.user_id == uid)))
                .scalars()
                .first()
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
                days = _days(payload.from_date, payload.to_date)
                await create_notification(
                    db,
                    user_id=boss.user_id,
                    title=f"WFH request from {my_name}",
                    body=f"WFH · {payload.from_date} → {payload.to_date} ({days}d)",
                    kind="leave",
                    link="/leaves",
                    email_kind="leave_request",
                    email_vars={
                        "leave_type": "WFH",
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

    # ── Real leave path ─────────────────────────────────────────────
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
    # Invalidate cache
    await invalidate_table("leave_requests", uid, str(req.id))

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
            kind_txt = lt.name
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


# ── Decide (approve / reject) ──────────────────────────────────────


class DecidePayload(BaseModel):
    status: str  # "approved" | "rejected"
    reason: str = ""


@router.post("/{request_id}/decide")
async def decide_leave(
    request_id: str,
    payload: DecidePayload,
    db: AsyncSession = Depends(get_db),
    user=Depends(get_current_user),
):
    if payload.status not in ("approved", "rejected"):
        raise HTTPException(status_code=400, detail="Status must be 'approved' or 'rejected'")

    from sqlalchemy import select as sa_select

    from app.models.hr import LeaveType
    from app.models.user import Profile
    from app.utils.notifications import create_notification

    uid = user["user_id"]
    req = (
        (await db.execute(select(LeaveRequest).where(LeaveRequest.id == request_id)))
        .scalars()
        .first()
    )
    if not req:
        raise HTTPException(status_code=404, detail="Request not found")
    if req.status not in ("pending", "approved"):
        raise HTTPException(
            status_code=400, detail="Only pending or approved requests can be decided"
        )

    # Permission: only the direct manager or an admin can decide
    requester_prof = (
        (await db.execute(sa_select(Profile).where(Profile.user_id == req.user_id)))
        .scalars()
        .first()
    )
    boss_id = requester_prof.manager_id if requester_prof else None
    is_admin = user.get("is_admin", False) if isinstance(user, dict) else False
    if uid != boss_id and not is_admin:
        raise HTTPException(status_code=403, detail="Not authorised to decide this request")

    # Save previous status before overwriting
    prev_status = req.status

    # Update status
    req.status = payload.status
    req.approver_id = uid
    req.approver_comment = payload.reason[:500] if payload.status == "rejected" else ""
    req.decided_at = datetime.utcnow().isoformat()
    await db.flush()

    # If approved, deduct from leave balance (real leaves only, not WFH)
    if payload.status == "approved" and req.leave_type_id and not req.is_wfh:
        days = _days(req.from_date, req.to_date)
        bal = (
            (
                await db.execute(
                    select(LeaveBalance).where(
                        and_(
                            LeaveBalance.user_id == req.user_id,
                            LeaveBalance.leave_type_id == req.leave_type_id,
                            LeaveBalance.year == int(req.from_date[:4]),
                        )
                    )
                )
            )
            .scalars()
            .first()
        )
        if bal:
            bal.used = int(bal.used or 0) + days

    # If rejecting a previously-approved leave, restore the balance
    if (
        payload.status == "rejected"
        and prev_status == "approved"
        and req.leave_type_id
        and not req.is_wfh
    ):
        days = _days(req.from_date, req.to_date)
        bal = (
            (
                await db.execute(
                    select(LeaveBalance).where(
                        and_(
                            LeaveBalance.user_id == req.user_id,
                            LeaveBalance.leave_type_id == req.leave_type_id,
                            LeaveBalance.year == int(req.from_date[:4]),
                        )
                    )
                )
            )
            .scalars()
            .first()
        )
        if bal:
            bal.used = max(0, int(bal.used or 0) - days)

    await db.commit()

    # Invalidate cache
    await invalidate_table("leave_requests", req.user_id, str(req.id))

    # Notify requester via in-app + Resend email
    try:
        me_prof = (
            (await db.execute(sa_select(Profile).where(Profile.user_id == uid))).scalars().first()
        )
        my_name = me_prof.full_name if me_prof else "Your manager"
        lt_name = "WFH" if req.is_wfh else "Leave"
        if req.leave_type_id:
            lt = (
                (await db.execute(sa_select(LeaveType).where(LeaveType.id == req.leave_type_id)))
                .scalars()
                .first()
            )
            if lt:
                lt_name = lt.name
        email_tpl = "leave_approved" if payload.status == "approved" else "leave_rejected"
        notif_body = f"{lt_name} · {req.from_date} → {req.to_date} — {payload.status} by {my_name}"
        if payload.status == "rejected" and payload.reason:
            notif_body += f"\nReason: {payload.reason[:200]}"
        await create_notification(
            db,
            user_id=req.user_id,
            title=f"Your {lt_name.lower()} request has been {payload.status}",
            body=notif_body,
            kind="info",
            link="/leaves",
            email_kind=email_tpl,
            email_vars={
                "leave_type": lt_name,
                "from_date": req.from_date,
                "to_date": req.to_date,
            },
            email_actor=my_name,
        )
        await db.commit()
    except Exception:
        await db.rollback()

    return {"id": req.id, "status": req.status}


# ── Cancel (employee withdraws their own pending request) ───────────


@router.post("/{request_id}/cancel")
async def cancel_leave(
    request_id: str,
    db: AsyncSession = Depends(get_db),
    user=Depends(get_current_user),
):
    uid = user["user_id"]
    req = (
        (await db.execute(select(LeaveRequest).where(LeaveRequest.id == request_id)))
        .scalars()
        .first()
    )
    if not req:
        raise HTTPException(status_code=404, detail="Request not found")
    if req.user_id != uid:
        raise HTTPException(status_code=403, detail="Can only cancel your own requests")
    if req.status not in ("pending", "approved"):
        raise HTTPException(
            status_code=400, detail="Only pending or approved requests can be cancelled"
        )

    # Restore balance if approved real leave (not WFH)
    if req.status == "approved" and not req.is_wfh and req.leave_type_id:
        balance = (
            (
                await db.execute(
                    select(LeaveBalance).where(
                        LeaveBalance.user_id == uid,
                        LeaveBalance.leave_type_id == req.leave_type_id,
                        LeaveBalance.year == str(datetime.utcnow().year),
                    )
                )
            )
            .scalars()
            .first()
        )
        if balance:
            from datetime import date as _date

            days = (_date.fromisoformat(req.to_date) - _date.fromisoformat(req.from_date)).days + 1
            balance.used = max(0, balance.used - days)
            await db.commit()

    req.status = "cancelled"
    req.decided_at = datetime.utcnow().isoformat()
    await db.commit()
    await event_bus.broadcast("leave_requests", "update", str(req.id) or "")
    # Invalidate cache
    await invalidate_table("leave_requests", uid, str(req.id))

    return {"id": req.id, "status": req.status}
