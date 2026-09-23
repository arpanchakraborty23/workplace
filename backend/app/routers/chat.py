import logging
import uuid

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import delete as sa_delete
from sqlalchemy import desc, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.events import event_bus
from app.core.ist import now_ist
from app.core.security import get_current_user
from app.db.session import get_db
from app.models.project import Project, ProjectMember
from app.models.workplace import Channel, ChannelMember, ChannelRead, Message, WorkplaceFile
from app.services.cache import CacheKeys, cache
from app.utils.chat import _is_member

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


@router.get("/overview")
async def chat_overview(db: AsyncSession = Depends(get_db), user=Depends(get_current_user)):
    """Messenger-style inbox overview: one row per visible channel with the
    latest message preview + accurate unread count for the current user.

    Unread = messages in channel with created_at > last_read_at
    (or all messages if never opened) and sender_id != me.
    """
    uid = user["user_id"]

    member_res = await db.execute(
        select(ChannelMember.channel_id).where(ChannelMember.user_id == uid)
    )
    member_ids = set(member_res.scalars().all())
    all_channels = (await db.execute(select(Channel))).scalars().all()
    visible = [
        c
        for c in all_channels
        if VISIBILITY.get(c.type, "member_only") == "all_authenticated" or c.id in member_ids
    ]
    if not visible:
        return []

    read_res = await db.execute(select(ChannelRead).where(ChannelRead.user_id == uid))
    reads: dict[str, object] = {r.channel_id: r.last_read_at for r in read_res.scalars().all()}

    overview: list[dict] = []
    for ch in visible:
        last_read = reads.get(ch.id)
        # Latest message for preview
        last_msg = (
            (
                await db.execute(
                    select(Message)
                    .where(Message.channel_id == ch.id)
                    .order_by(desc(Message.created_at))
                    .limit(1)
                )
            )
            .scalars()
            .first()
        )
        # Unread count (exclude own messages)
        count_stmt = (
            select(func.count())
            .select_from(Message)
            .where(Message.channel_id == ch.id, Message.sender_id != uid)
        )
        if last_read is not None:
            count_stmt = count_stmt.where(Message.created_at > last_read)
        unread = (await db.execute(count_stmt)).scalar() or 0
        overview.append(
            {
                "channel_id": ch.id,
                "unread_count": int(unread),
                "last_message_at": last_msg.created_at.isoformat()
                if last_msg and last_msg.created_at
                else None,
                "last_message_preview": (last_msg.content or "")[:160] if last_msg else "",
                "last_sender_id": last_msg.sender_id if last_msg else None,
            }
        )
    # Most recent activity first (channels without messages sink to bottom)
    overview.sort(key=lambda r: r["last_message_at"] or "", reverse=True)
    return overview


@router.post("/channels/{channel_id}/read")
async def mark_channel_read(
    channel_id: str, db: AsyncSession = Depends(get_db), user=Depends(get_current_user)
):
    """Mark a channel as read up to now (clears its unread badge)."""
    uid = user["user_id"]
    if not await _is_member(db, channel_id, uid):
        ch = (await db.execute(select(Channel).where(Channel.id == channel_id))).scalars().first()
        if not ch or VISIBILITY.get(ch.type) != "all_authenticated":
            raise HTTPException(status_code=403, detail="Not a member of this channel")
    existing = (
        (
            await db.execute(
                select(ChannelRead).where(
                    ChannelRead.channel_id == channel_id, ChannelRead.user_id == uid
                )
            )
        )
        .scalars()
        .first()
    )
    now = now_ist()
    if existing:
        existing.last_read_at = now
    else:
        db.add(ChannelRead(channel_id=channel_id, user_id=uid, last_read_at=now))
    await db.commit()
    await event_bus.broadcast("chat_overview", "update", channel_id, {"channel_id": channel_id})
    return {"ok": True, "channel_id": channel_id}


@router.post("/read-all")
async def mark_all_read(db: AsyncSession = Depends(get_db), user=Depends(get_current_user)):
    """Mark every visible channel as read (clears all badges)."""
    uid = user["user_id"]
    member_res = await db.execute(
        select(ChannelMember.channel_id).where(ChannelMember.user_id == uid)
    )
    member_ids = set(member_res.scalars().all())
    all_channels = (await db.execute(select(Channel))).scalars().all()
    visible_ids = [
        c.id
        for c in all_channels
        if VISIBILITY.get(c.type, "member_only") == "all_authenticated" or c.id in member_ids
    ]
    now = now_ist()
    for cid in visible_ids:
        existing = (
            (
                await db.execute(
                    select(ChannelRead).where(
                        ChannelRead.channel_id == cid, ChannelRead.user_id == uid
                    )
                )
            )
            .scalars()
            .first()
        )
        if existing:
            existing.last_read_at = now
        else:
            db.add(ChannelRead(channel_id=cid, user_id=uid, last_read_at=now))
    await db.commit()
    await event_bus.broadcast("chat_overview", "update", "all")
    return {"ok": True, "marked": len(visible_ids)}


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
    return (
        (
            await db.execute(
                select(Message).where(Message.channel_id == channel_id).order_by(Message.created_at)
            )
        )
        .scalars()
        .all()
    )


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
    # Sender has seen their own message — keep their badge at 0 for this channel
    try:
        existing_read = (
            (
                await db.execute(
                    select(ChannelRead).where(
                        ChannelRead.channel_id == payload.channel_id,
                        ChannelRead.user_id == user["user_id"],
                    )
                )
            )
            .scalars()
            .first()
        )
        if existing_read:
            existing_read.last_read_at = now_ist()
        else:
            db.add(
                ChannelRead(
                    channel_id=payload.channel_id, user_id=user["user_id"], last_read_at=now_ist()
                )
            )
        await db.commit()
    except Exception:
        pass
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
    return (
        (await db.execute(select(ChannelMember).where(ChannelMember.channel_id == channel_id)))
        .scalars()
        .all()
    )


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
