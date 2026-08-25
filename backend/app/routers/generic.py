"""Generic CRUD router using dict-driven dispatch — no if/else chains.
Provides PostgREST-like query params for the frontend adapter.
"""
from typing import Any
from fastapi import APIRouter, Depends, Query, HTTPException
from sqlalchemy import select, asc, desc, delete as sa_delete
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import get_db
from app.core.security import get_current_user, require_roles
from app.db.base import Base

router = APIRouter(prefix="/api", tags=["generic"])

# Dict maps table name -> model class
from app.models.project import Client, Project, ProjectMember
from app.models.task import Task, TaskChecklist, TaskComment, TaskUpdate, TaskCodeSnippet, TaskAssignee, TaskFile
from app.models.workplace import WorkplaceFile, Channel, ChannelMember, Message, DailyLog, LogEntry, Issue, Meeting
from app.models.hr import Attendance, LeaveType, LeaveBalance, LeaveRequest, CompanySettings, Notification, NotificationPreference
from app.models.user import Profile, UserRole
from app.models.audit import AuditLog

def _audit(request: Request, user: dict, action: str, entity_type: str, entity_id: str | None, details: dict | None = None):
    import json
    try:
        ip = request.client.host if request.client else None
    except:
        ip = None
    return AuditLog(
        user_id=user.get("user_id", "unknown"),
        user_email=getattr(user.get("profile"), "email", None) if user.get("profile") else None,
        user_name=getattr(user.get("profile"), "full_name", None) if user.get("profile") else None,
        action=action,
        entity_type=entity_type,
        entity_id=entity_id,
        details=json.dumps(details, default=str) if details else None,
        ip_address=ip,
    )

TABLE_MAP: dict[str, Any] = {
    "clients": Client,
    "projects": Project,
    "project_members": ProjectMember,
    "tasks": Task,
    "task_checklist": TaskChecklist,
    "task_comments": TaskComment,
    "task_updates": TaskUpdate,
    "task_code_snippets": TaskCodeSnippet,
    "task_assignees": TaskAssignee,
    "task_files": TaskFile,
    "workplace_files": WorkplaceFile,
    "channels": Channel,
    "channel_members": ChannelMember,
    "messages": Message,
    "daily_logs": DailyLog,
    "log_entries": LogEntry,
    "issues": Issue,
    "meetings": Meeting,
    "attendance": Attendance,
    "leave_types": LeaveType,
    "leave_balances": LeaveBalance,
    "leave_requests": LeaveRequest,
    "company_settings": CompanySettings,
    "notifications": Notification,
    "notification_preferences": NotificationPreference,
    "profiles": Profile,
    "user_roles": UserRole,
    "audit_logs": AuditLog,
}

# Operator map — dict dispatch
OP_MAP: dict[str, Any] = {}

def _apply_filters(stmt, model, params: dict):
    # eq.<col>=val, neq, gte, lt, in etc encoded as query params like eq[user_id]=xxx
    # Simplified: support ?user_id=xxx&status=yyy and ?order=full_name.asc&limit=60
    # Frontend adapter will send canonical forms.
    for k, v in params.items():
        if k in ("order", "limit", "offset", "single", "select"):
            continue
        if hasattr(model, k) and v is not None:
            col = getattr(model, k)
            # handle comma-separated IN
            if isinstance(v, str) and "," in v:
                vals = v.split(",")
                stmt = stmt.where(col.in_(vals))
            else:
                stmt = stmt.where(col == v)
    return stmt

from fastapi import Request

@router.get("/g/{table}")
async def generic_list(table: str, request: Request, db: AsyncSession = Depends(get_db), user=Depends(get_current_user)):
    model = TABLE_MAP.get(table)
    if not model:
        raise HTTPException(status_code=404, detail=f"Unknown table {table}")
    # Privacy: channel/messages already gated in chat router; generic still needs member check for private tables
    # For workplace_files/files: visibility gated later; allow list but filter via query
    stmt = select(model)
    q = dict(request.query_params)
    single = q.pop("single", None)
    order = q.pop("order", None)
    limit = q.pop("limit", None)
    # Remaining keys are filters dict-driven
    stmt = _apply_filters(stmt, model, q)
    if order:
        # format: col.asc or col.desc or col
        for part in order.split(","):
            col_name = part.split(".")[0]
            direction = part.split(".")[1] if "." in part else "asc"
            if hasattr(model, col_name):
                col = getattr(model, col_name)
                stmt = stmt.order_by(asc(col) if direction == "asc" else desc(col))
    if limit:
        try:
            stmt = stmt.limit(int(limit))
        except: pass
    res = await db.execute(stmt)
    rows = res.scalars().all()
    if single == "true":
        return rows[0] if rows else None
    return rows

@router.post("/g/{table}")
async def generic_insert(table: str, payload: dict, request: Request, db: AsyncSession = Depends(get_db), user=Depends(get_current_user)):
    model = TABLE_MAP.get(table)
    if not model:
        raise HTTPException(status_code=404, detail=f"Unknown table {table}")
    # prevent manual audit injection
    if table == "audit_logs":
        raise HTTPException(status_code=403, detail="Cannot write audit_logs directly")
    # Dict-driven creation: filter payload to model columns
    cols = {c.name for c in model.__table__.columns}
    clean = {k: v for k, v in payload.items() if k in cols}
    # Auto-inject user context for certain tables via dict
    auto_fields: dict[str, dict[str, str]] = {
        "tasks": {"created_by": user["user_id"]},
        "daily_logs": {"user_id": user["user_id"]},
        "attendance": {"user_id": user["user_id"]},
    }
    for k, v in auto_fields.get(table, {}).items():
        if k not in clean or not clean[k]:
            clean[k] = v
    obj = model(**clean)
    db.add(obj)
    await db.flush()
    # audit every create
    try:
        audit_action = "check_in" if table == "attendance" and clean.get("check_in") and not clean.get("check_out") else "check_out" if table == "attendance" and clean.get("check_out") else "create"
        db.add(_audit(request, user, audit_action, table, getattr(obj, "id", None), {"payload": clean}))
    except:
        pass
    await db.commit()
    await db.refresh(obj)
    return obj

@router.patch("/g/{table}")
async def generic_update(table: str, payload: dict, request: Request, db: AsyncSession = Depends(get_db), user=Depends(get_current_user)):
    model = TABLE_MAP.get(table)
    if not model:
        raise HTTPException(status_code=404, detail=f"Unknown table {table}")
    if table == "audit_logs":
        raise HTTPException(status_code=403, detail="Cannot modify audit_logs")
    
    # Permission Enforcement
    if table == "tasks":
        # Check if user has manager/admin role
        is_manager = False
        if user.get("roles"):
            is_manager = "manager" in user["roles"] or "admin" in user["roles"]
        
        if not is_manager:
            protected_fields = {"priority", "assigned_to", "description", "task_type"}
            # Strip protected fields from payload if user is not manager
            payload = {k: v for k, v in payload.items() if k not in protected_fields}

    q = dict(request.query_params)
    q.pop("single", None); q.pop("order", None); q.pop("limit", None)
    stmt = select(model)
    stmt = _apply_filters(stmt, model, q)
    res = await db.execute(stmt)
    rows = res.scalars().all()
    if not rows:
        raise HTTPException(status_code=404, detail="Not found")
    cols = {c.name for c in model.__table__.columns}
    clean = {k: v for k, v in payload.items() if k in cols}
    for obj in rows:
        for k, v in clean.items():
            setattr(obj, k, v)
    # audit
    try:
        audit_action = "check_out" if table == "attendance" and "check_out" in clean else "update"
        for obj in rows:
            db.add(_audit(request, user, audit_action, table, getattr(obj, "id", None), {"payload": clean, "filter": q}))
    except:
        pass
    await db.commit()
    return rows[0] if len(rows)==1 else rows

@router.delete("/g/{table}")
async def generic_delete(table: str, request: Request, db: AsyncSession = Depends(get_db), user=Depends(get_current_user)):
    model = TABLE_MAP.get(table)
    if not model:
        raise HTTPException(status_code=404, detail=f"Unknown table {table}")
    if table == "audit_logs":
        raise HTTPException(status_code=403, detail="Cannot delete audit_logs")
    q = dict(request.query_params)
    stmt = select(model)
    stmt = _apply_filters(stmt, model, q)
    res = await db.execute(stmt)
    rows = res.scalars().all()
    for obj in rows:
        try:
            db.add(_audit(request, user, "delete", table, getattr(obj, "id", None), {"filter": q}))
        except:
            pass
        await db.delete(obj)
    await db.commit()
    return {"deleted": len(rows)}
