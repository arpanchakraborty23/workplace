import logging

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel
from sqlalchemy import delete as sa_delete
from sqlalchemy import desc, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.events import event_bus
from app.core.security import get_current_user
from app.db.session import get_db
from app.models.project import Project, ProjectMember
from app.models.workplace import Channel, ChannelMember, Message, WorkplaceFile
from app.services.cache import CacheKeys, cache

logger = logging.getLogger("markom.chat")

router = APIRouter(prefix="/api/chat", tags=["chat"])


# Pydantic schemas — dict-driven, no if/else
class CreateChannelRequest(BaseModel):
    name: str | None = None
    type: str = "company"
    project_id: str | None = None
    member_ids: list[str] = []


class SendMessageRequest(BaseModel):
    channel_id: str
    content: str
    file_id: str | None = None


# Privacy map: who can see what — dict instead of if/else
# private/group = temp project group — strictly member-only, invisible to admins not in group
VISIBILITY: dict[str, str] = {
    "dm": "member_only",
    "project": "member_only",
    "private": "member_only",
    "group": "member_only",
    "private_group": "member_only",
    "company": "all_authenticated",
    "policy": "all_authenticated",
}


async def _is_member(db: AsyncSession, channel_id: str, user_id: str) -> bool:
    r = await db.execute(
        select(ChannelMember).where(
            ChannelMember.channel_id == channel_id, ChannelMember.user_id == user_id
        )
    )
    return r.scalars().first() is not None


@router.get("/channels")
async def list_channels(db: AsyncSession = Depends(get_db), user=Depends(get_current_user)):
    uid = user["user_id"]

    # Batch query: get all channel IDs where user is a member (single query)
    member_res = await db.execute(
        select(ChannelMember.channel_id).where(ChannelMember.user_id == uid)
    )
    member_ids = set(member_res.scalars().all())

    # Cache membership for future requests
    cache_key = CacheKeys.channels(uid)
    await cache.set(cache_key, list(member_ids), ttl=120)

    # Get all channels
    all_channels = (await db.execute(select(Channel))).scalars().all()

    # Filter: company channels visible to all, others only if member
    visible: list[Channel] = []
    for ch in all_channels:
        policy = VISIBILITY.get(ch.type, "member_only")
        if policy == "all_authenticated" or ch.id in member_ids:
            visible.append(ch)

    return visible


@router.post("/channels")
async def create_channel(
    payload: CreateChannelRequest,
    db: AsyncSession = Depends(get_db),
    user=Depends(get_current_user),
):
    uid = user["user_id"]
    # Deterministic DM id handled by frontend dm:<sorted>; if exists return it
    if payload.type == "dm" and payload.member_ids:
        ids = sorted(set(payload.member_ids + [uid]))
        dm_id = "dm:" + ":".join(ids)
        existing = (await db.execute(select(Channel).where(Channel.id == dm_id))).scalars().first()
        if existing:
            return existing
        ch = Channel(id=dm_id, name=payload.name or "DM", type="dm", project_id=None)
        db.add(ch)
        for mid in ids:
            db.add(ChannelMember(channel_id=dm_id, user_id=mid))
        await db.commit()
        await event_bus.broadcast("channels", "insert", str(ch.id) or "")
        return ch
    # Project/company/private channels — creator must be member; admin still must be member
    # Private groups are strictly invite-only: invisible to anyone not added (even admin)
    if payload.type in ("private", "group", "private_group"):
        if not payload.name or not payload.name.strip():
            raise HTTPException(status_code=400, detail="Group name is required")
        # use uuid for private groups to avoid collisions
        import uuid

        ch_id = f"private:{uuid.uuid4()}"
        # normalize type to 'private' for storage
        stored_type = "private"
    else:
        ch_id = (
            f"{payload.type}:{payload.name}:{uid}"
            if payload.type != "company"
            else payload.name or "General"
        )
        stored_type = payload.type

    # prevent duplicate id collision
    existing = (await db.execute(select(Channel).where(Channel.id == ch_id))).scalars().first()
    if existing:
        raise HTTPException(status_code=409, detail="Channel already exists")

    ch = Channel(
        id=ch_id, name=payload.name or "General", type=stored_type, project_id=payload.project_id
    )
    db.add(ch)
    db.add(ChannelMember(channel_id=ch_id, user_id=uid))
    for mid in payload.member_ids:
        if mid != uid:
            db.add(ChannelMember(channel_id=ch_id, user_id=mid))
    await db.commit()
    await db.refresh(ch)
    await event_bus.broadcast("channels", "insert", str(ch.id) or "")
    return ch


@router.get("/channels/{channel_id}/messages")
async def list_messages(
    channel_id: str, db: AsyncSession = Depends(get_db), user=Depends(get_current_user)
):
    if not await _is_member(db, channel_id, user["user_id"]):
        # company channels are open to all authenticated — allow if company type
        ch = (await db.execute(select(Channel).where(Channel.id == channel_id))).scalars().first()
        if not ch or VISIBILITY.get(ch.type) != "all_authenticated":
            raise HTTPException(status_code=403, detail="Not a member of this channel")
    msgs = (
        (
            await db.execute(
                select(Message).where(Message.channel_id == channel_id).order_by(Message.created_at)
            )
        )
        .scalars()
        .all()
    )
    return msgs


@router.post("/messages")
async def send_message(
    payload: SendMessageRequest, db: AsyncSession = Depends(get_db), user=Depends(get_current_user)
):
    if not await _is_member(db, payload.channel_id, user["user_id"]):
        ch = (
            (await db.execute(select(Channel).where(Channel.id == payload.channel_id)))
            .scalars()
            .first()
        )
        if not ch or VISIBILITY.get(ch.type) != "all_authenticated":
            raise HTTPException(status_code=403, detail="Not a member of this channel")
    msg = Message(
        channel_id=payload.channel_id,
        sender_id=user["user_id"],
        content=payload.content,
        file_id=payload.file_id,
    )
    db.add(msg)
    await db.commit()
    await db.refresh(msg)
    logger.info(
        f"[CHAT] Message sent: channel={payload.channel_id} sender={user['user_id']} id={msg.id} has_file={bool(payload.file_id)} file_id={payload.file_id}"
    )
    await event_bus.broadcast(
        "messages", "insert", str(msg.id) or "", {"channel_id": payload.channel_id}
    )
    return msg


@router.post("/channels/{channel_id}/members")
async def add_member(
    channel_id: str, user_id: str, db: AsyncSession = Depends(get_db), cur=Depends(get_current_user)
):
    if not await _is_member(db, channel_id, cur["user_id"]):
        raise HTTPException(status_code=403, detail="Only members can add")
    if await _is_member(db, channel_id, user_id):
        return {"ok": True}
    db.add(ChannelMember(channel_id=channel_id, user_id=user_id))
    await db.commit()
    await event_bus.broadcast("channels", "insert", channel_id)
    return {"ok": True}


@router.delete("/channels/{channel_id}")
async def delete_channel(
    channel_id: str, db: AsyncSession = Depends(get_db), cur=Depends(get_current_user)
):
    """Delete a private/temp group channel. Only members can delete (everyone in group is admin).
    Company/policy/dm/project channels cannot be deleted via this endpoint — use generic delete with admin check if needed.
    Private groups are fully removed including members + messages."""
    ch = (await db.execute(select(Channel).where(Channel.id == channel_id))).scalars().first()
    if not ch:
        raise HTTPException(status_code=404, detail="Channel not found")
    # Only private-type groups are deletable via this path (temp groups for projects)
    if ch.type not in ("private", "group", "private_group"):
        raise HTTPException(
            status_code=403, detail="Only private/temp groups can be deleted this way"
        )
    if not await _is_member(db, channel_id, cur["user_id"]):
        raise HTTPException(status_code=403, detail="Only members can delete this group")
    # Cascade delete members + messages
    await db.execute(sa_delete(ChannelMember).where(ChannelMember.channel_id == channel_id))
    await db.execute(sa_delete(Message).where(Message.channel_id == channel_id))
    await db.delete(ch)
    await db.commit()
    await event_bus.broadcast("channels", "delete", channel_id)
    await event_bus.broadcast("messages", "delete", channel_id)
    return {"deleted": True, "channel_id": channel_id}


@router.get("/channels/{channel_id}/members")
async def list_channel_members(
    channel_id: str, db: AsyncSession = Depends(get_db), cur=Depends(get_current_user)
):
    if not await _is_member(db, channel_id, cur["user_id"]):
        ch = (await db.execute(select(Channel).where(Channel.id == channel_id))).scalars().first()
        if not ch or VISIBILITY.get(ch.type, "member_only") != "all_authenticated":
            raise HTTPException(status_code=403, detail="Not a member of this channel")
    rows = (
        (await db.execute(select(ChannelMember).where(ChannelMember.channel_id == channel_id)))
        .scalars()
        .all()
    )
    return rows


@router.get("/files")
async def list_chat_files(
    q: str | None = None,
    channel_id: str | None = None,
    limit: int = 50,
    db: AsyncSession = Depends(get_db),
    user=Depends(get_current_user),
):
    """Search and list workplace files accessible to the current user.
    Used by the chat file picker ('file from app').
    Supports fuzzy/case-insensitive substring search on file_name and mime_type.
    """
    uid = user["user_id"]
    roles = user.get("roles", [])
    is_admin_or_manager = any(r in ("admin", "manager") for r in roles)

    stmt = select(WorkplaceFile)

    # Permission check: admins/managers can see all files;
    # regular users see files uploaded by themselves, public files, or files attached to their projects.
    if not is_admin_or_manager:
        proj_stmt = (
            select(Project.id)
            .where(or_(Project.lead_id == uid, Project.created_by == uid))
            .union(select(ProjectMember.project_id).where(ProjectMember.user_id == uid))
        )
        user_proj_ids = set((await db.execute(proj_stmt)).scalars().all())

        conditions = [
            WorkplaceFile.uploaded_by == uid,
            WorkplaceFile.visibility.in_(["public", "company", "shared"]),
        ]
        if user_proj_ids:
            conditions.append(WorkplaceFile.project_id.in_(list(user_proj_ids)))
        stmt = stmt.where(or_(*conditions))

    # Search filter: case-insensitive match on file_name or mime_type
    if q and q.strip():
        search_pattern = f"%{q.strip().lower()}%"
        stmt = stmt.where(
            or_(
                func.lower(WorkplaceFile.file_name).like(search_pattern),
                func.lower(WorkplaceFile.mime_type).like(search_pattern),
            )
        )

    stmt = stmt.order_by(desc(WorkplaceFile.created_at)).limit(limit)
    rows = (await db.execute(stmt)).scalars().all()
    logger.info(
        f"[CHAT] Files searched: user={uid} query='{q or ''}' channel_id={channel_id} found={len(rows)}"
    )

    return [
        {
            "id": f.id,
            "file_name": f.file_name,
            "file_path": f.file_path,
            "file_size": f.file_size,
            "mime_type": f.mime_type,
            "uploaded_by": f.uploaded_by,
            "project_id": f.project_id,
            "created_at": f.created_at.isoformat() if f.created_at else None,
        }
        for f in rows
    ]
