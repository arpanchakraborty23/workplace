"""Generic CRUD router using dict-driven dispatch — no if/else chains.
Provides PostgREST-like query params for the frontend adapter.
"""

import asyncio
import json
import logging
import sys
from datetime import datetime
from typing import Any, cast

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy import asc, desc, or_, select
from sqlalchemy import delete as sa_delete
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.events import event_bus
from app.core.exceptions import CustomException
from app.core.roles import (
    ADMIN_ONLY_WRITE_TABLES,
    EMPLOYEE_BLOCKED_TABLES,
    HR_BLOCKED_TABLES,
    TEAM_LEAD_BLOCKED_TABLES,
    normalize_role,
)
from app.core.security import get_current_user
from app.db.session import get_db
from app.services.cache import CacheKeys, cache, invalidate_table
from app.services.write_queue import enqueue_write, is_redis_available

logger = logging.getLogger("markom")

router = APIRouter(prefix="/api", tags=["generic"])

# Dict maps table name -> model class
from app.models.audit import AuditLog
from app.models.hr import (
    Attendance,
    CompanyHoliday,
    CompanySettings,
    LeaveBalance,
    LeaveRequest,
    LeaveType,
    Notification,
    NotificationPreference,
)
from app.models.project import Client, Project, ProjectMember
from app.models.task import (
    Task,
    TaskAssignee,
    TaskChecklist,
    TaskCodeSnippet,
    TaskComment,
    TaskFile,
    TaskUpdate,
)
from app.models.user import Profile, UserRole
from app.models.workplace import (
    Channel,
    ChannelMember,
    DailyLog,
    Issue,
    LogEntry,
    Meeting,
    Message,
    WorkplaceFile,
)


def _audit(
    request: Request,
    user: dict,
    action: str,
    entity_type: str,
    entity_id: str | None,
    details: dict | None = None,
):
    try:
        ip = request.client.host if request.client else None
    except Exception:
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
    "company_holidays": CompanyHoliday,
    "profiles": Profile,
    "user_roles": UserRole,
    "audit_logs": AuditLog,
}


def _serialize_row(obj: Any, model: Any) -> dict[str, Any]:
    return {column.name: getattr(obj, column.name) for column in model.__table__.columns}


# Operator map — dict dispatch
OP_MAP: dict[str, Any] = {}


def _coerce(colattr, v):
    """Best-effort coercion of a query-string value to the column's Python type
    so numeric/boolean comparisons work (URL params arrive as strings)."""
    pytype = getattr(getattr(colattr, "type", None), "python_type", None)
    if pytype is bool:
        return v in (True, "true", "True", "1", 1)
    if pytype in (int, float):
        try:
            return pytype(v)
        except (TypeError, ValueError):
            return v
    return v


def _apply_filters(stmt, model, params: dict):
    # Canonical forms: `col=val` (eq) or `op__col=val` where op in
    # eq/neq/gt/gte/lt/lte/in/ilike. `in` values are comma-separated.
    # `ilike` does case-insensitive pattern match (%val%).
    for k, v in params.items():
        if k in ("order", "limit", "offset", "single", "select"):
            continue
        if "__" in k:
            op, col = k.split("__", 1)
        else:
            op, col = "eq", k
        if not hasattr(model, col):
            continue
        colattr = getattr(model, col)
        if op == "in":
            vals = v.split(",") if isinstance(v, str) else (v if isinstance(v, list) else [v])
            vals = [_coerce(colattr, x) for x in vals]
            stmt = stmt.where(colattr.in_(vals))
        elif op == "eq":
            stmt = stmt.where(colattr == _coerce(colattr, v))
        elif op == "neq":
            stmt = stmt.where(colattr != _coerce(colattr, v))
        elif op == "gt":
            stmt = stmt.where(colattr > _coerce(colattr, v))
        elif op == "gte":
            stmt = stmt.where(colattr >= _coerce(colattr, v))
        elif op == "lt":
            stmt = stmt.where(colattr < _coerce(colattr, v))
        elif op == "lte":
            stmt = stmt.where(colattr <= _coerce(colattr, v))
        elif op == "ilike":
            stmt = stmt.where(colattr.ilike(f"%{v}%"))
    return stmt


@router.get("/g/{table}")
async def generic_list(
    table: str, request: Request, db: AsyncSession = Depends(get_db), user=Depends(get_current_user)
):
    try:
        model = TABLE_MAP.get(table)
        if not model:
            raise HTTPException(status_code=404, detail=f"Unknown table {table}")
        # Lazy auto-checkout: if anyone forgot to check out, close at 21:00 IST.
        # Runs on every attendance read so the sheet always shows 9 PM for missed outs,
        # even if the background scheduler was down at 21:00.
        if table == "attendance":
            try:
                from app.services.attendance import run_auto_checkout

                await run_auto_checkout(db)
            except Exception as ae:
                logger.warning(f"lazy auto-checkout skipped: {ae}")

        # Parse the query before caching so pagination and filters are scoped.
        q = dict(request.query_params)
        user_scope = f"user={user.get('user_id')}&roles={','.join(sorted(user.get('roles', [])))}"
        cache_key = CacheKeys.table_list(table, f"{user_scope}&query={sorted(q.items())}")

        stmt = select(model)
        # Backend enforcement: role-gated table access
        is_manager = any(r in ("admin", "manager") for r in user.get("roles", []))
        employee = normalize_role(user.get("role")) == "employee"
        team_lead = normalize_role(user.get("role")) == "team_lead"
        is_hr = normalize_role(user.get("role")) == "hr" or "hr" in user.get("roles", [])

        # Employees cannot read blocked tables
        if table in EMPLOYEE_BLOCKED_TABLES and employee:
            raise HTTPException(
                status_code=403, detail="Forbidden: employees cannot access this resource"
            )

        # Team leads cannot read blocked tables
        if table in TEAM_LEAD_BLOCKED_TABLES and team_lead:
            raise HTTPException(
                status_code=403, detail="Forbidden: team leads cannot access this resource"
            )

        # HR cannot read blocked tables (unless explicitly granted admin or manager)
        if table in HR_BLOCKED_TABLES and is_hr and not is_manager:
            raise HTTPException(status_code=403, detail="Forbidden: HR cannot access this resource")

        # Non-managers (team leads and employees) only see projects they are
        # connected to: lead, creator, project member, or assigned via task_assignees.
        if table == "projects" and not is_manager:
            uid = user.get("user_id")
            proj_ids = (
                (
                    await db.execute(
                        select(Project.id)
                        .where(or_(Project.lead_id == uid, Project.created_by == uid))
                        .union_all(
                            select(ProjectMember.project_id).where(ProjectMember.user_id == uid)
                        )
                    )
                )
                .scalars()
                .all()
            )
            assignee_task_ids: list[str] = []
            try:
                assignee_task_ids = list(
                    (
                        await db.execute(
                            select(TaskAssignee.task_id).where(TaskAssignee.user_id == uid)
                        )
                    )
                    .scalars()
                    .all()
                )
            except Exception:
                assignee_task_ids = []
            task_proj_ids: list[str | None] = []
            if assignee_task_ids:
                try:
                    task_proj_ids = list(
                        (
                            await db.execute(
                                select(Task.project_id).where(Task.id.in_(assignee_task_ids))
                            )
                        )
                        .scalars()
                        .all()
                    )
                except Exception:
                    task_proj_ids = []
            allowed_set: set[str] = set(proj_ids) | {
                pid for pid in task_proj_ids if pid is not None
            }
            if allowed_set:
                stmt = stmt.where(model.id.in_(allowed_set))
            else:
                stmt = stmt.where(model.id == None)
        elif table == "clients" and not is_manager:
            # Non-managers only see clients for projects they deal with
            uid = user.get("user_id")
            proj_client_ids = (
                (
                    await db.execute(
                        select(Project.client_id)
                        .where(
                            Project.client_id.isnot(None),
                            or_(Project.lead_id == uid, Project.created_by == uid),
                        )
                        .union_all(
                            select(Project.client_id)
                            .join(ProjectMember, ProjectMember.project_id == Project.id)
                            .where(ProjectMember.user_id == uid, Project.client_id.isnot(None))
                        )
                    )
                )
                .scalars()
                .all()
            )
            assignee_task_ids: list[str] = []
            try:
                assignee_task_ids = list(
                    (
                        await db.execute(
                            select(TaskAssignee.task_id).where(TaskAssignee.user_id == uid)
                        )
                    )
                    .scalars()
                    .all()
                )
            except Exception:
                assignee_task_ids = []
            task_client_ids: list[str | None] = []
            if assignee_task_ids:
                try:
                    task_proj_ids = list(
                        (
                            await db.execute(
                                select(Task.project_id).where(Task.id.in_(assignee_task_ids))
                            )
                        )
                        .scalars()
                        .all()
                    )
                    if task_proj_ids:
                        task_client_ids = list(
                            (
                                await db.execute(
                                    select(Project.client_id).where(
                                        Project.id.in_([p for p in task_proj_ids if p is not None]),
                                        Project.client_id.isnot(None),
                                    )
                                )
                            )
                            .scalars()
                            .all()
                        )
                except Exception:
                    task_client_ids = []
            allowed_client_set = {c for c in (list(proj_client_ids) + task_client_ids) if c}
            if allowed_client_set:
                stmt = stmt.where(model.id.in_(allowed_client_set))
            else:
                stmt = stmt.where(model.id == None)
        elif table == "task_assignees" and not is_manager:
            stmt = stmt.where(model.user_id == user.get("user_id"))

        # Channels privacy: strictly member-only for dm/project/private — even admin cannot see if not member
        # company/policy are visible to all authenticated
        if table == "channels":
            uid = user.get("user_id")
            # fetch member channel ids for this user (single query)
            try:
                member_ids = set(
                    (
                        await db.execute(
                            select(ChannelMember.channel_id).where(ChannelMember.user_id == uid)
                        )
                    )
                    .scalars()
                    .all()
                )
            except Exception:
                member_ids = set()
            # allow company/policy to all; others only if member
            # Use or_ to keep SQL filtering efficient; empty member_ids handled with impossible id
            allowed_ids = list(member_ids) if member_ids else ["__no_access__"]
            stmt = stmt.where(
                or_(
                    model.type.in_(["company", "policy"]),
                    model.id.in_(allowed_ids),
                    model.id.like(f"dm:{uid}:%"),
                    model.id.like(f"dm:%:{uid}"),
                )
            )
        elif table == "channel_members":
            # Users can only see memberships of channels they belong to, plus company/policy (open) channels.
            # For private groups: strictly hide from non-members (even admins).
            uid = user.get("user_id")
            try:
                member_channel_ids = set(
                    (
                        await db.execute(
                            select(ChannelMember.channel_id).where(ChannelMember.user_id == uid)
                        )
                    )
                    .scalars()
                    .all()
                )
            except Exception:
                member_channel_ids = set()
            try:
                open_cids = set(
                    (
                        await db.execute(
                            select(Channel.id).where(Channel.type.in_(["company", "policy"]))
                        )
                    )
                    .scalars()
                    .all()
                )
            except Exception:
                open_cids = set()
            allowed_cm: list[str] = (
                list(member_channel_ids | open_cids)
                if (member_channel_ids | open_cids)
                else ["__no_access__"]
            )
            stmt = stmt.where(model.channel_id.in_(allowed_cm))

        # Messages privacy: private/dm/project messages only if member of channel (even admin blocked if not member)
        if table == "messages":
            uid = user.get("user_id")
            try:
                member_cids = set(
                    (
                        await db.execute(
                            select(ChannelMember.channel_id).where(ChannelMember.user_id == uid)
                        )
                    )
                    .scalars()
                    .all()
                )
            except Exception:
                member_cids = set()
            try:
                open_cids = set(
                    (
                        await db.execute(
                            select(Channel.id).where(Channel.type.in_(["company", "policy"]))
                        )
                    )
                    .scalars()
                    .all()
                )
            except Exception:
                open_cids = set()
            allowed_cids = (
                list(member_cids | open_cids) if (member_cids | open_cids) else ["__no_access__"]
            )
            stmt = stmt.where(model.channel_id.in_(allowed_cids))

        single = q.pop("single", None)
        order = q.pop("order", None)
        requested_limit = q.pop("limit", None)
        offset = q.pop("offset", None)
        try:
            limit = min(max(int(requested_limit or 100), 1), 200)
        except (TypeError, ValueError):
            limit = 100
        stmt = _apply_filters(stmt, model, q)
        if order:
            for part in order.split(","):
                col_name = part.split(".")[0]
                direction = part.split(".")[1] if "." in part else "asc"
                if hasattr(model, col_name):
                    col = getattr(model, col_name)
                    stmt = stmt.order_by(asc(col) if direction == "asc" else desc(col))
        stmt = stmt.limit(limit)
        if offset:
            try:
                stmt = stmt.offset(max(int(offset), 0))
            except (TypeError, ValueError):
                pass

        if table == "messages":
            res = await db.execute(stmt)
            rows = res.scalars().all()
            db_msgs: list[dict[str, Any]] = []
            seen_ids: set[str] = set()
            for row in rows:
                serialized = _serialize_row(row, model)
                serialized["_source"] = "db"
                serialized["_status"] = "committed"
                db_msgs.append(serialized)
                seen_ids.add(str(serialized.get("id", "")))

            # Fetch pending in-flight messages from Redis Stream buffer
            cid = q.get("eq__channel_id") or q.get("channel_id")
            if cid:
                from app.services.chat_stream import get_pending_messages

                pending = await get_pending_messages(str(cid))
                for pmsg in pending:
                    pid = str(pmsg.get("id", ""))
                    if pid and pid not in seen_ids:
                        db_msgs.append(pmsg)
                        seen_ids.add(pid)

            return db_msgs

        cached = await cache.get(cache_key)
        if cached is not None:
            return cached

        res = await db.execute(stmt)
        rows = res.scalars().all()

        result: dict[str, Any] | list[dict[str, Any]] | None = (
            _serialize_row(rows[0], model) if single == "true" and rows else None
        )
        if single != "true":
            result = [_serialize_row(row, model) for row in rows]
        await cache.set(cache_key, result, ttl=120)
        return result
    except HTTPException:
        raise
    except Exception as e:
        logger.error(CustomException(e, sys))
        raise HTTPException(status_code=500, detail=str(CustomException(e, sys)))


@router.post("/g/{table}")
async def generic_insert(
    table: str,
    payload: dict,
    request: Request,
    db: AsyncSession = Depends(get_db),
    user=Depends(get_current_user),
):
    try:
        model = TABLE_MAP.get(table)
        if not model:
            raise HTTPException(status_code=404, detail=f"Unknown table {table}")
        if table == "audit_logs":
            raise HTTPException(status_code=403, detail="Cannot write audit_logs directly")
        cols = {c.name for c in model.__table__.columns}
        clean = {k: v for k, v in payload.items() if k in cols}
        # Always let the server set created_at (model default) — avoid string→datetime mismatch
        clean.pop("created_at", None)
        # Backend enforcement: role-gated table access
        is_manager = any(r in ("admin", "manager") for r in user.get("roles", []))
        employee = normalize_role(user.get("role")) == "employee"
        team_lead = normalize_role(user.get("role")) == "team_lead"

        # Admin/HR write tables (leave_types, company_holidays, company_settings): everyone reads, admin/hr writes
        if table in ADMIN_ONLY_WRITE_TABLES and not any(
            r in ("admin", "hr") for r in user.get("roles", [])
        ):
            raise HTTPException(
                status_code=403, detail="Forbidden: only admin or HR can modify this"
            )

        # Employees cannot create projects/clients
        if table in EMPLOYEE_BLOCKED_TABLES and employee:
            raise HTTPException(
                status_code=403, detail="Forbidden: employees cannot create projects or clients"
            )

        # Team leads cannot create clients
        if table in TEAM_LEAD_BLOCKED_TABLES and team_lead:
            raise HTTPException(
                status_code=403, detail="Forbidden: team leads cannot create clients"
            )

        # HR cannot create clients
        is_hr = normalize_role(user.get("role")) == "hr" or "hr" in user.get("roles", [])
        if table in HR_BLOCKED_TABLES and is_hr and not is_manager:
            raise HTTPException(status_code=403, detail="Forbidden: HR cannot create clients")

        # Only managers and admins can create projects (team leads/employees may still view/update their own)
        if table == "projects" and not is_manager:
            raise HTTPException(
                status_code=403, detail="Forbidden: only managers and admins can create projects"
            )

        auto_fields: dict[str, dict[str, str]] = {
            "tasks": {"created_by": user["user_id"]},
            "daily_logs": {"user_id": user["user_id"]},
            "attendance": {"user_id": user["user_id"]},
            "company_settings": {"user_id": user["user_id"]},
        }
        for k, v in auto_fields.get(table, {}).items():
            if k not in clean or not clean[k]:
                clean[k] = v
        # Backend enforcement: employees can only create tasks for themselves and assign to self
        is_manager = any(r in ("admin", "manager") for r in user.get("roles", []))
        if table == "tasks" and not is_manager:
            clean["assigned_to"] = user.get("user_id")
        if table == "task_assignees" and not is_manager:
            if clean.get("user_id") and clean.get("user_id") != user.get("user_id"):
                raise HTTPException(
                    status_code=403, detail="Employees can only assign tasks to themselves"
                )
            clean["user_id"] = user.get("user_id")

        # Attendance guard: reject check-in on weekends (Sat/Sun), holidays, and reject duplicates
        if table == "attendance":
            uid = clean.get("user_id") or user.get("user_id")
            wdate = clean.get("work_date")
            if not wdate and clean.get("check_in"):
                wdate = str(clean["check_in"])[:10]

            if wdate:
                # 1. Reject weekends (Saturday = 5, Sunday = 6)
                try:
                    d_obj = datetime.strptime(wdate, "%Y-%m-%d").date()
                    if d_obj.weekday() in (5, 6):
                        day_name = "Saturday" if d_obj.weekday() == 5 else "Sunday"
                        raise HTTPException(
                            status_code=400,
                            detail=f"Attendance check-in rejected: {day_name} ({wdate}) is an office off day (Weekend). Check-ins are not permitted on weekends.",
                        )
                except ValueError:
                    pass

                # 2. Reject company holidays
                hol = (
                    await db.execute(
                        select(CompanyHoliday).where(CompanyHoliday.date == wdate)
                    )
                ).scalars().first()
                if hol:
                    raise HTTPException(
                        status_code=400,
                        detail=f"Attendance check-in rejected: {wdate} is an official office holiday ({hol.name}). Check-ins are not permitted on holidays.",
                    )

            if uid and wdate:
                existing_att = (
                    (
                        await db.execute(
                            select(Attendance).where(
                                Attendance.user_id == uid, Attendance.work_date == wdate
                            )
                        )
                    )
                    .scalars()
                    .first()
                )
                if existing_att:
                    raise HTTPException(
                        status_code=400,
                        detail="You have already checked in for today. Multiple check-ins are not allowed.",
                    )

        # Idempotent Channel Creation: if channel already exists, don't crash with unique violation!
        if table == "channels" and clean.get("id"):
            existing_ch = (
                await db.execute(select(Channel).where(Channel.id == clean["id"]))
            ).scalar_one_or_none()
            if existing_ch:
                # If it's a DM, ensure both users are in channel_members
                if existing_ch.type == "dm" and clean["id"].startswith("dm:"):
                    parts = clean["id"].replace("dm:", "").split(":")
                    for part_uid in parts:
                        if part_uid:
                            m_exists = await db.scalar(
                                select(ChannelMember.id).where(
                                    ChannelMember.channel_id == existing_ch.id,
                                    ChannelMember.user_id == part_uid,
                                )
                            )
                            if not m_exists:
                                import uuid as _m_uuid

                                db.add(
                                    ChannelMember(
                                        id=str(_m_uuid.uuid4()),
                                        channel_id=existing_ch.id,
                                        user_id=part_uid,
                                    )
                                )
                    await db.commit()
                return {"data": _serialize_row(existing_ch, Channel), "existing": True}

        # ── Redis Stream write-behind: check connection first, enqueue if available ──
        # Gives <30ms 202 for bursty inserts; worker does DB + broadcast + invalidate.
        # Falls back to direct DB if Redis unavailable or table not queued.
        try:
            if await is_redis_available():
                # generate id now so frontend gets real id even while queued (worker reuses it)
                cols = {c.name for c in model.__table__.columns}
                if "id" in cols and not clean.get("id"):
                    import uuid as _uuid

                    clean["id"] = str(_uuid.uuid4())
                # quick local cache for instant GET before worker commits (handles multiple hits)
                try:
                    # pre-warm cache with queued row so next GET hits cache even before DB
                    # store as would-be row (best-effort, worker will overwrite)
                    queued_row = {**clean}
                    # ensure audit fields for preview
                    if "created_at" not in queued_row:
                        from app.core.ist import now_ist

                        queued_row["created_at"] = now_ist().isoformat()
                    # we don't block on cache set
                    import asyncio as _aio

                    # fire-and-forget cache warm
                    _aio.create_task(cache.set(f"queued:{clean.get('id')}", queued_row, ttl=10))
                except Exception:
                    pass

                # Chat real-time buffer: store in Redis with 120s TTL and broadcast immediately (<15ms)
                if table == "messages" and clean.get("channel_id"):
                    from app.core.ist import now_ist
                    from app.services.chat_stream import add_pending_message

                    msg_preview = {**clean}
                    if "created_at" not in msg_preview:
                        msg_preview["created_at"] = now_ist().isoformat()
                    await add_pending_message(clean["channel_id"], msg_preview, ttl=120)
                    await event_bus.broadcast(
                        "messages",
                        "pending",
                        clean["id"],
                        {
                            "channel_id": clean["channel_id"],
                            "message": msg_preview,
                            "status": "stream",
                        },
                    )

                ok, entry_id = await enqueue_write(
                    table,
                    "insert",
                    clean,
                    user,
                    dict(request.query_params),
                    request.client.host if request.client else "",
                )
                if ok:
                    logger.info(
                        f"[QUEUE] {user.get('user_id')} queued {table} id={clean.get('id')} entry={entry_id}"
                    )
                    # return 202 immediately — worker will commit + broadcast + invalidate
                    # frontend optimistic already shows 0ms update; this reconciles with queued id
                    return {
                        "data": clean,
                        "queued": True,
                        "entry_id": entry_id,
                        "id": clean.get("id"),
                    }
        except Exception as qe:
            logger.warning(f"queue attempt failed, falling back to direct DB for {table}: {qe}")

        obj = model(**clean)
        db.add(obj)
        await db.flush()
        try:
            audit_action = (
                "check_in"
                if table == "attendance" and clean.get("check_in") and not clean.get("check_out")
                else "check_out"
                if table == "attendance" and clean.get("check_out")
                else "create"
            )
            db.add(
                _audit(
                    request, user, audit_action, table, getattr(obj, "id", None), {"payload": clean}
                )
            )
        except Exception as ae:
            logger.warning(CustomException(ae, sys))
        await db.commit()
        await db.refresh(obj)
        logger.info(
            f"[AUDIT] {user.get('user_id')} {audit_action} {table} id={getattr(obj, 'id', None)}"
        )
        if table != "audit_logs":
            await event_bus.broadcast(table, "insert", str(getattr(obj, "id", "")) or "")
            # Invalidate cache for this table
            await invalidate_table(table, user.get("user_id", ""), str(getattr(obj, "id", "")))

        # Trigger Policy AI / @ai Assistant reply in Chat
        if table == "messages":
            channel_id = str(getattr(obj, "channel_id", "") or "")
            sender_id = str(getattr(obj, "sender_id", "") or "")
            msg_content = str(getattr(obj, "content", "") or "").strip()

            if not sender_id.startswith("agent:") and (
                channel_id.startswith("policy:") or msg_content.lower().startswith("@ai")
            ):

                async def _reply_ai_task():
                    try:
                        import re

                        from app.db.session import async_session
                        from app.models.workplace import Message as WorkplaceMessage
                        from app.services.ai_studio import execute_ai_request
                        from app.services.policy_ai import process_policy_channel_message

                        async with async_session() as s:
                            if channel_id.startswith("policy:"):
                                await process_policy_channel_message(s, channel_id, msg_content)
                            elif msg_content.lower().startswith("@ai"):
                                query_text = re.sub(
                                    r"^@ai\s*", "", msg_content, flags=re.IGNORECASE
                                ).strip()
                                ai_res = await execute_ai_request(s, query_text, model_mode="chat")
                                answer_text = ai_res.get("text", "")
                                reply = WorkplaceMessage(
                                    channel_id=channel_id,
                                    sender_id="agent:policy-ai",
                                    content=answer_text,
                                )
                                s.add(reply)
                                await s.commit()
                                await event_bus.broadcast(
                                    "messages", "insert", str(reply.id), {"channel_id": channel_id}
                                )
                    except Exception as ai_err:
                        logger.warning(f"Background AI chat reply failed: {ai_err}")

                asyncio.create_task(_reply_ai_task())

        return _serialize_row(obj, model)
    except HTTPException:
        raise
    except Exception as e:
        await db.rollback()
        logger.error(CustomException(e, sys))
        raise HTTPException(status_code=500, detail=str(CustomException(e, sys)))


@router.patch("/g/{table}")
async def generic_update(
    table: str,
    payload: dict,
    request: Request,
    db: AsyncSession = Depends(get_db),
    user=Depends(get_current_user),
):
    try:
        model = TABLE_MAP.get(table)
        if not model:
            raise HTTPException(status_code=404, detail=f"Unknown table {table}")
        if table == "audit_logs":
            raise HTTPException(status_code=403, detail="Cannot modify audit_logs")
        if table == "tasks":
            is_manager = False
            if user.get("roles"):
                is_manager = "manager" in user["roles"] or "admin" in user["roles"]
            if not is_manager:
                protected_fields = {"priority", "assigned_to", "description", "task_type"}
                payload = {k: v for k, v in payload.items() if k not in protected_fields}
        # Backend enforcement: role-gated table access
        is_manager = any(r in ("admin", "manager") for r in user.get("roles", []))
        if table in ADMIN_ONLY_WRITE_TABLES and not any(
            r in ("admin", "hr") for r in user.get("roles", [])
        ):
            raise HTTPException(
                status_code=403, detail="Forbidden: only admin or HR can modify this"
            )
        if table in ("projects", "clients") and not is_manager:
            raise HTTPException(
                status_code=403,
                detail="Forbidden: only managers and admins can modify projects or clients",
            )

        q = dict(request.query_params)
        q.pop("single", None)
        q.pop("order", None)
        q.pop("limit", None)
        stmt = select(model)
        stmt = _apply_filters(stmt, model, q)
        res = await db.execute(stmt)
        rows = res.scalars().all()
        if not rows:
            raise HTTPException(status_code=404, detail="Not found")
        cols = {c.name for c in model.__table__.columns}
        clean = {k: v for k, v in payload.items() if k in cols}
        # Don't let client override server-managed timestamps
        clean.pop("created_at", None)
        clean.pop("updated_at", None)

        # Attendance guards: prevent unauthorized modifications and detect early leave
        if table == "attendance":
            for obj in rows:
                if not is_manager:
                    # Non-managers can only update their own record
                    if getattr(obj, "user_id", None) != user.get("user_id"):
                        raise HTTPException(
                            status_code=403,
                            detail="Forbidden: cannot modify another employee's attendance",
                        )
                    # Disallow modifying check_in, work_date, or user_id once recorded
                    clean.pop("check_in", None)
                    clean.pop("work_date", None)
                    clean.pop("user_id", None)
                    # If check_out is already recorded, disallow second check-out / modification
                    if obj.check_out and "check_out" in clean:
                        raise HTTPException(
                            status_code=400,
                            detail="Check-out has already been recorded for today. Second check-out or modification is not allowed.",
                        )

                # Reject check-in on weekend or holiday even if updating
                wd = clean.get("work_date") or getattr(obj, "work_date", None)
                if wd and ("check_in" in clean or not getattr(obj, "check_in", None)):
                    try:
                        d_obj = datetime.strptime(str(wd), "%Y-%m-%d").date()
                        if d_obj.weekday() in (5, 6):
                            day_name = "Saturday" if d_obj.weekday() == 5 else "Sunday"
                            raise HTTPException(
                                status_code=400,
                                detail=f"Attendance rejected: {day_name} ({wd}) is an office off day (Weekend). Check-ins are not permitted on weekends.",
                            )
                    except ValueError:
                        pass
                    hol = (
                        await db.execute(
                            select(CompanyHoliday).where(CompanyHoliday.date == str(wd))
                        )
                    ).scalars().first()
                    if hol:
                        raise HTTPException(
                            status_code=400,
                            detail=f"Attendance rejected: {wd} is an official office holiday ({hol.name}). Check-ins are not permitted on holidays.",
                        )

                # Early leave evaluation when check_out is being recorded
                if "check_out" in clean and clean["check_out"]:
                    co_val = str(clean["check_out"])
                    try:
                        cs_row = (
                            (await db.execute(select(CompanySettings).limit(1))).scalars().first()
                        )
                        end_cutoff = (
                            getattr(cs_row, "work_end_time", "18:30") if cs_row else "18:30"
                        )
                        req_hrs = getattr(cs_row, "required_hours", 8.0) if cs_row else 8.0

                        time_part = co_val.split("T")[1][:5] if "T" in co_val else ""
                        ci_time = getattr(obj, "check_in", None)
                        total_hrs = 0.0
                        if ci_time:
                            ci_dt = datetime.fromisoformat(
                                str(ci_time).replace("+05:30", "").replace("Z", "")
                            )
                            co_dt = datetime.fromisoformat(
                                co_val.replace("+05:30", "").replace("Z", "")
                            )
                            total_hrs = (co_dt - ci_dt).total_seconds() / 3600.0

                        is_early = False
                        if (
                            time_part
                            and time_part < end_cutoff
                            or total_hrs > 0
                            and total_hrs < req_hrs
                        ):
                            is_early = True

                        if is_early and getattr(obj, "status", "") != "half-day":
                            clean["status"] = "early_leave"
                            note_text = f"Early leave (checked out at {time_part})"
                            cur_notes = getattr(obj, "notes", "") or ""
                            if not cur_notes.strip():
                                clean["notes"] = note_text
                            elif "Early leave" not in cur_notes:
                                clean["notes"] = f"{cur_notes} • {note_text}"
                    except Exception as ele:
                        logger.warning(f"early leave check error: {ele}")

        for obj in rows:
            for k, v in clean.items():
                setattr(obj, k, v)
        try:
            audit_action = (
                "check_out" if table == "attendance" and "check_out" in clean else "update"
            )
            for obj in rows:
                db.add(
                    _audit(
                        request,
                        user,
                        audit_action,
                        table,
                        getattr(obj, "id", None),
                        {"payload": clean, "filter": q},
                    )
                )
        except Exception as ae:
            logger.warning(CustomException(ae, sys))
        await db.commit()
        logger.info(f"[AUDIT] {user.get('user_id')} update {table} count={len(rows)} filter={q}")
        if table != "audit_logs":
            for obj in rows:
                await event_bus.broadcast(table, "update", str(getattr(obj, "id", "")) or "")
            # Invalidate cache for this table
            await invalidate_table(table, user.get("user_id", ""), str(getattr(rows[0], "id", "")))
        return (
            _serialize_row(rows[0], model)
            if len(rows) == 1
            else [_serialize_row(row, model) for row in rows]
        )
    except HTTPException:
        raise
    except Exception as e:
        await db.rollback()
        logger.error(CustomException(e, sys))
        raise HTTPException(status_code=500, detail=str(CustomException(e, sys)))


@router.delete("/g/{table}")
async def generic_delete(
    table: str, request: Request, db: AsyncSession = Depends(get_db), user=Depends(get_current_user)
):
    try:
        model = TABLE_MAP.get(table)
        if not model:
            raise HTTPException(status_code=404, detail=f"Unknown table {table}")
        if table == "audit_logs":
            raise HTTPException(status_code=403, detail="Cannot delete audit_logs")
        # Backend enforcement: role-gated table access
        is_manager = any(r in ("admin", "manager") for r in user.get("roles", []))
        if table in ADMIN_ONLY_WRITE_TABLES and not any(
            r in ("admin", "hr") for r in user.get("roles", [])
        ):
            raise HTTPException(
                status_code=403, detail="Forbidden: only admin or HR can modify this"
            )
        if table in ("projects", "clients") and not is_manager:
            raise HTTPException(
                status_code=403,
                detail="Forbidden: only managers and admins can delete projects or clients",
            )

        q = dict(request.query_params)
        stmt = select(model)
        stmt = _apply_filters(stmt, model, q)
        res = await db.execute(stmt)
        rows = res.scalars().all()

        # Channels privacy: enforce member-only for delete — private groups only deletable by members (every member is admin)
        if table == "channels" and rows:
            uid = user.get("user_id")
            # filter rows to only those where user is member or channel is not private
            # For private channels, require membership; for others allow but still check membership for private/dm
            filtered: list[Any] = []
            for ch in rows:
                ctype = getattr(ch, "type", "")
                if ctype in ("private", "group", "private_group", "dm", "project"):
                    # must be member — check DB
                    is_member = (
                        (
                            await db.execute(
                                select(ChannelMember).where(
                                    ChannelMember.channel_id == ch.id, ChannelMember.user_id == uid
                                )
                            )
                        )
                        .scalars()
                        .first()
                    )
                    if not is_member:
                        continue
                filtered.append(ch)
            if not filtered:
                raise HTTPException(
                    status_code=403, detail="Not a member of this channel — cannot delete"
                )
            rows = filtered  # only delete allowed ones
            # cascade delete members + messages for channels being removed
            for ch in rows:
                cid = getattr(ch, "id", None)
                if cid:
                    try:
                        await db.execute(
                            sa_delete(ChannelMember).where(ChannelMember.channel_id == cid)
                        )
                    except Exception:
                        pass
                    try:
                        await db.execute(sa_delete(Message).where(Message.channel_id == cid))
                    except Exception:
                        pass

        # Cascade delete for projects
        if table == "projects":
            for obj in rows:
                pid = getattr(obj, "id", None)
                if pid:
                    for child_model in (
                        ProjectMember,
                        Task,
                        TaskChecklist,
                        TaskComment,
                        TaskFile,
                        TaskAssignee,
                        TaskUpdate,
                        WorkplaceFile,
                        Meeting,
                        Issue,
                    ):
                        try:
                            project_col = cast(Any, child_model).project_id
                            await db.execute(sa_delete(child_model).where(project_col == pid))
                        except Exception:
                            pass

        # Cascade delete for clients
        if table == "clients":
            for obj in rows:
                cid = getattr(obj, "id", None)
                if cid:
                    # Delete projects under this client first
                    proj_rows = (
                        (await db.execute(select(Project).where(Project.client_id == cid)))
                        .scalars()
                        .all()
                    )
                    for proj in proj_rows:
                        pid = proj.id
                        for child_model in (
                            ProjectMember,
                            Task,
                            TaskChecklist,
                            TaskComment,
                            TaskFile,
                            TaskAssignee,
                            TaskUpdate,
                            WorkplaceFile,
                            Meeting,
                            Issue,
                        ):
                            try:
                                project_col = cast(Any, child_model).project_id
                                await db.execute(sa_delete(child_model).where(project_col == pid))
                            except Exception:
                                pass
                        await db.delete(proj)
                    # Delete client-level files
                    try:
                        await db.execute(
                            sa_delete(WorkplaceFile).where(WorkplaceFile.client_id == cid)
                        )
                    except Exception:
                        pass

        for obj in rows:
            try:
                db.add(
                    _audit(request, user, "delete", table, getattr(obj, "id", None), {"filter": q})
                )
            except Exception as ae:
                logger.warning(CustomException(ae, sys))
            await db.delete(obj)
        await db.commit()
        logger.info(f"[AUDIT] {user.get('user_id')} delete {table} count={len(rows)}")
        if table != "audit_logs":
            await event_bus.broadcast(table, "delete", "")
            # Invalidate cache for this table
            await invalidate_table(table, user.get("user_id", ""), "")
        return {"deleted": len(rows)}
    except HTTPException:
        raise
    except Exception as e:
        await db.rollback()
        logger.error(CustomException(e, sys))
        raise HTTPException(status_code=500, detail=str(CustomException(e, sys)))
