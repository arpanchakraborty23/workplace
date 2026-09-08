"""Corporate policy channels (HR, Attendance, ...) — admin-authored announcement content.

Admins create/publish policy content + optionally attach a PDF from Settings. All
authenticated users can read published policies; they render as read-only
announcement channels in the Chat section. Every admin write is audited to
audit_logs so it surfaces in the Settings "Corporate Logs" tab.

Reads: any authenticated user (published only).
Writes: admin only.
"""

import json
import logging
import re

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.events import event_bus
from app.core.ist import now_ist
from app.core.security import get_current_user, require_roles
from app.db.session import get_db
from app.models.audit import AuditLog
from app.models.workplace import Channel, Message, Policy
from app.services.policy_ai import ensure_policy_channel, generate_policy_answer

logger = logging.getLogger("markom")

router = APIRouter(prefix="/api/policies", tags=["policies"])


class PolicyPayload(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    body: str = ""
    file_name: str | None = None
    file_path: str | None = None
    file_size: int = 0
    published: bool = False


def _slugify(name: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")
    return slug or "policy"


def _audit(db: AsyncSession, user: dict, action: str, entity_id: str, details: dict | None = None):
    db.add(
        AuditLog(
            user_id=user.get("user_id", "unknown"),
            user_email=getattr(user.get("profile"), "email", None) if user.get("profile") else None,
            user_name=getattr(user.get("profile"), "full_name", None)
            if user.get("profile")
            else None,
            action=action,
            entity_type="policy",
            entity_id=entity_id,
            details=json.dumps(details, default=str) if details else None,
        )
    )


class PolicyAskPayload(BaseModel):
    question: str


@router.get("")
async def list_policies(db: AsyncSession = Depends(get_db), user=Depends(get_current_user)):
    """Published policies visible to all authenticated users (drives Chat)."""
    res = await db.execute(select(Policy).where(Policy.published == 1).order_by(Policy.title.asc()))
    rows = res.scalars().all()
    # Ensure policy channels exist for all published policies
    for p in rows:
        try:
            await ensure_policy_channel(db, p)
        except Exception as e:
            logger.warning("Failed to ensure channel for policy %s: %s", p.id, e)

    return [
        {
            "id": p.id,
            "slug": p.slug,
            "title": p.title,
            "body": p.body,
            "file_name": p.file_name,
            "file_path": p.file_path,
            "file_size": p.file_size,
            "published": bool(p.published),
            "published_at": p.published_at,
            "updated_by": p.updated_by,
            "created_at": p.created_at,
            "updated_at": p.updated_at,
            "channel_id": f"policy:{p.id}",
        }
        for p in rows
    ]


@router.get("/admin")
async def list_admin_policies(
    db: AsyncSession = Depends(get_db), cur=Depends(require_roles("admin"))
):
    """All policies (incl. drafts) for the Settings admin UI."""
    res = await db.execute(select(Policy).order_by(Policy.created_at.desc()))
    rows = res.scalars().all()
    return [
        {
            "id": p.id,
            "slug": p.slug,
            "title": p.title,
            "body": p.body,
            "file_name": p.file_name,
            "file_path": p.file_path,
            "file_size": p.file_size,
            "published": bool(p.published),
            "published_at": p.published_at,
            "updated_by": p.updated_by,
            "created_at": p.created_at,
            "updated_at": p.updated_at,
            "channel_id": f"policy:{p.id}",
        }
        for p in rows
    ]


@router.post("/admin", status_code=201)
async def create_policy(
    payload: PolicyPayload, db: AsyncSession = Depends(get_db), cur=Depends(require_roles("admin"))
):
    slug = _slugify(payload.title)
    base, n = slug, 1
    while (await db.execute(select(Policy).where(Policy.slug == base))).scalars().first():
        base, n = f"{slug}-{n}", n + 1
    p = Policy(
        slug=base,
        title=payload.title,
        body=payload.body or "",
        file_name=payload.file_name,
        file_path=payload.file_path,
        file_size=payload.file_size or 0,
        published=1 if payload.published else 0,
        published_at=now_ist() if payload.published else None,
        updated_by=cur["user_id"],
    )
    db.add(p)
    await db.flush()
    _audit(db, cur, "create", p.id, {"title": p.title, "published": bool(p.published)})
    await db.commit()
    await db.refresh(p)

    # Automatically create dedicated AI channel for the policy
    try:
        await ensure_policy_channel(db, p)
    except Exception as e:
        logger.warning("Failed to create AI channel for policy %s: %s", p.id, e)

    await event_bus.broadcast("policies", "insert", str(p.id) or "")
    return {
        "id": p.id,
        "slug": p.slug,
        "title": p.title,
        "body": p.body,
        "file_name": p.file_name,
        "file_path": p.file_path,
        "file_size": p.file_size,
        "published": bool(p.published),
        "published_at": p.published_at,
        "updated_by": p.updated_by,
        "created_at": p.created_at,
        "updated_at": p.updated_at,
        "channel_id": f"policy:{p.id}",
    }


@router.patch("/admin/{policy_id}")
async def update_policy(
    policy_id: str,
    payload: PolicyPayload,
    db: AsyncSession = Depends(get_db),
    cur=Depends(require_roles("admin")),
):
    p = (await db.execute(select(Policy).where(Policy.id == policy_id))).scalars().first()
    if not p:
        raise HTTPException(status_code=404, detail="Policy not found")
    was_published = bool(p.published)
    p.title = payload.title
    p.body = payload.body or ""
    p.file_name = payload.file_name
    p.file_path = payload.file_path
    p.file_size = payload.file_size or 0
    p.published = payload.published
    if payload.published and not was_published:
        p.published_at = now_ist()
    p.updated_by = cur["user_id"]
    _audit(db, cur, "update", p.id, {"title": p.title, "published": bool(p.published)})
    await db.commit()
    await db.refresh(p)

    # Sync AI channel name / welcome status
    try:
        await ensure_policy_channel(db, p)
    except Exception as e:
        logger.warning("Failed to sync AI channel for policy %s: %s", p.id, e)

    await event_bus.broadcast("policies", "update", str(p.id) or "")
    return {
        "id": p.id,
        "slug": p.slug,
        "title": p.title,
        "body": p.body,
        "file_name": p.file_name,
        "file_path": p.file_path,
        "file_size": p.file_size,
        "published": bool(p.published),
        "published_at": p.published_at,
        "updated_by": p.updated_by,
        "created_at": p.created_at,
        "updated_at": p.updated_at,
        "channel_id": f"policy:{p.id}",
    }


@router.delete("/admin/{policy_id}")
async def delete_policy(
    policy_id: str, db: AsyncSession = Depends(get_db), cur=Depends(require_roles("admin"))
):
    p = (await db.execute(select(Policy).where(Policy.id == policy_id))).scalars().first()
    if not p:
        raise HTTPException(status_code=404, detail="Policy not found")
    _audit(db, cur, "delete", p.id, {"title": p.title})

    # Delete policy channel & messages
    channel_id = f"policy:{policy_id}"
    ch = (await db.execute(select(Channel).where(Channel.id == channel_id))).scalars().first()
    if ch:
        msgs = (
            (await db.execute(select(Message).where(Message.channel_id == channel_id)))
            .scalars()
            .all()
        )
        for m in msgs:
            await db.delete(m)
        await db.delete(ch)

    await db.delete(p)
    await db.commit()
    await event_bus.broadcast("policies", "delete", str(policy_id) or "")
    await event_bus.broadcast("channels", "delete", channel_id)
    return {"ok": True}


@router.post("/{policy_id}/ask")
async def ask_policy(
    policy_id: str,
    payload: PolicyAskPayload,
    db: AsyncSession = Depends(get_db),
    user=Depends(get_current_user),
):
    """Query the Policy AI Agent directly for answers based on policy documentation."""
    p = (await db.execute(select(Policy).where(Policy.id == policy_id))).scalars().first()
    if not p:
        p = (await db.execute(select(Policy).where(Policy.slug == policy_id))).scalars().first()
    if not p:
        raise HTTPException(status_code=404, detail="Policy not found")

    answer = await generate_policy_answer(p, payload.question)
    return {
        "policy_id": p.id,
        "policy_title": p.title,
        "question": payload.question,
        "answer": answer,
    }
