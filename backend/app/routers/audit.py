"""Audit log read API — admin/manager only."""

from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy import desc, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import get_current_user, require_roles
from app.db.session import get_db
from app.models.audit import AuditLog

router = APIRouter(prefix="/api", tags=["audit"])


@router.get("/admin/activity-logs")
async def admin_activity_logs(
    limit: int = Query(200, ge=1, le=500),
    offset: int = Query(0, ge=0),
    action: str | None = Query(None),
    entity_type: str | None = Query(None),
    db: AsyncSession = Depends(get_db),
    cur=Depends(require_roles("admin")),
):
    """Admin-only feed of corporate activity (incl. policy publish/update) for Settings."""
    stmt = select(AuditLog).order_by(desc(AuditLog.created_at)).offset(offset).limit(limit)
    if action:
        stmt = stmt.where(AuditLog.action == action)
    if entity_type:
        stmt = stmt.where(AuditLog.entity_type == entity_type)
    res = await db.execute(stmt)
    return res.scalars().all()


@router.get("/audit-logs")
async def list_audit_logs(
    request: Request,
    entity_type: str | None = Query(None),
    user_id: str | None = Query(None),
    action: str | None = Query(None),
    limit: int = Query(100, ge=1, le=500),
    offset: int = Query(0, ge=0),
    db: AsyncSession = Depends(get_db),
    user=Depends(get_current_user),
):
    # only admin/manager can view all logs; users can view own
    is_privileged = any(r in ("admin", "manager") for r in user.get("roles", []))
    stmt = select(AuditLog).order_by(desc(AuditLog.created_at)).offset(offset).limit(limit)
    if entity_type:
        stmt = stmt.where(AuditLog.entity_type == entity_type)
    if action:
        stmt = stmt.where(AuditLog.action == action)
    if user_id:
        if not is_privileged and user_id != user["user_id"]:
            user_id = user["user_id"]
        stmt = stmt.where(AuditLog.user_id == user_id)
    elif not is_privileged:
        stmt = stmt.where(AuditLog.user_id == user["user_id"])
    res = await db.execute(stmt)
    return res.scalars().all()


@router.get("/audit-logs/me")
async def my_audit_logs(
    limit: int = Query(50, ge=1, le=200),
    db: AsyncSession = Depends(get_db),
    user=Depends(get_current_user),
):
    stmt = (
        select(AuditLog)
        .where(AuditLog.user_id == user["user_id"])
        .order_by(desc(AuditLog.created_at))
        .limit(limit)
    )
    res = await db.execute(stmt)
    return res.scalars().all()
