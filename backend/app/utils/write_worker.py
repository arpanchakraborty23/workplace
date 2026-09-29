import contextlib
import json
import logging
import re
import sys
from datetime import datetime as _dt
from typing import Any

from sqlalchemy import select

from app.core.events import event_bus
from app.core.exceptions import CustomException
from app.db.session import async_session
from app.models.hr import Attendance, CompanyHoliday
from app.models.workplace import Message as WorkplaceMessage
from app.routers.generic import TABLE_MAP, _audit
from app.services.ai_studio import AIStudioService
from app.services.cache import invalidate_table
from app.services.chat_stream import remove_pending_message
from app.services.policy_ai import process_policy_channel_message
from app.services.write_queue import enqueue_dlq

logger = logging.getLogger(__name__)


async def _guard_attendance(db, clean: dict) -> bool:
    """Return True if insertion should proceed, False if it should be skipped."""
    uid = clean.get("user_id")
    wdate = clean.get("work_date")
    if not wdate:
        return True

    with contextlib.suppress(Exception):
        d_val = _dt.strptime(str(wdate), "%Y-%m-%d").date()
        if d_val.weekday() in (5, 6):
            logger.info("write_worker: reject weekend attendance %s %s", uid, wdate)
            return False

    hol = (
        (await db.execute(select(CompanyHoliday).where(CompanyHoliday.date == str(wdate))))
        .scalars()
        .first()
    )
    if hol:
        logger.info("write_worker: reject holiday attendance %s %s (%s)", uid, wdate, hol.name)
        return False

    if uid:
        existing = (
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
        if existing:
            logger.info("write_worker: skip dup attendance %s %s", uid, wdate)
            return False

    return True


async def _post_insert_messages(obj: Any) -> None:
    channel_id = str(getattr(obj, "channel_id", "") or "")
    rid = str(getattr(obj, "id", "") or "")

    with contextlib.suppress(Exception):
        await remove_pending_message(channel_id, rid)
        await event_bus.broadcast(
            "messages",
            "db_committed",
            rid,
            {"channel_id": channel_id, "id": rid, "status": "db"},
        )

    sender_id = str(getattr(obj, "sender_id", "") or "")
    content = str(getattr(obj, "content", "") or "").strip()

    if not sender_id.startswith("agent:") and (
        channel_id.startswith("policy:") or content.lower().startswith("@ai")
    ):
        with contextlib.suppress(Exception):
            async with async_session() as s2:
                if channel_id.startswith("policy:"):
                    await process_policy_channel_message(s2, channel_id, content)
                elif content.lower().startswith("@ai"):
                    qtxt = re.sub(r"^@ai\s*", "", content, flags=re.IGNORECASE).strip()
                    ai_res = await AIStudioService.execute_ai_request(s2, qtxt, model_mode="chat")
                    ans = ai_res.get("text", "")
                    reply = WorkplaceMessage(
                        channel_id=channel_id, sender_id="agent:policy-ai", content=ans
                    )
                    s2.add(reply)
                    await s2.commit()
                    await event_bus.broadcast(
                        "messages", "insert", str(reply.id), {"channel_id": channel_id}
                    )


_PRE_INSERT_HOOKS = {"attendance": _guard_attendance}

_POST_INSERT_HOOKS = {"messages": _post_insert_messages}


async def _process_entry(entry_id: str, fields: dict) -> None:
    table = str(fields.get("table", ""))
    op = str(fields.get("op", "insert"))
    raw_data = fields.get("data", "{}")
    raw_user = fields.get("user", "{}")
    ip = str(fields.get("ip", ""))

    try:
        clean = json.loads(raw_data) if isinstance(raw_data, str) else raw_data
        user = json.loads(raw_user) if isinstance(raw_user, str) else raw_user
    except Exception as e:
        logger.error("write_worker: bad payload %s: %s", entry_id, e)
        await enqueue_dlq(entry_id, fields, f"bad_payload: {e}")
        return

    if op != "insert":
        logger.warning("write_worker: unsupported op %s for %s", op, table)
        return

    model = TABLE_MAP.get(table)
    if not model:
        await enqueue_dlq(entry_id, fields, f"unknown_table {table}")
        return

    cols = {c.name for c in model.__table__.columns}
    clean = {k: v for k, v in clean.items() if k in cols}
    clean.pop("created_at", None)

    async with async_session() as db:
        try:
            if table in _PRE_INSERT_HOOKS and not await _PRE_INSERT_HOOKS[table](db, clean):
                return

            obj = model(**clean)
            db.add(obj)
            await db.flush()

            with contextlib.suppress(Exception):

                class _Req:
                    client = type("c", (), {"host": ip})()

                user_for_audit = {
                    "user_id": user.get("user_id", "unknown"),
                    "profile": None,
                    "roles": user.get("roles", []),
                }
                db.add(
                    _audit(
                        _Req(),  # type: ignore
                        user_for_audit,
                        "create",
                        table,
                        str(getattr(obj, "id", "")),
                        {"payload": clean, "queued": True},
                    )
                )

            await db.commit()
            await db.refresh(obj)
            rid = str(getattr(obj, "id", "") or "")
            logger.info("[WORKER] %s insert id=%s", table, rid)
            await event_bus.broadcast(table, "insert", rid)
            await invalidate_table(table, user.get("user_id", ""), rid)

            if table in _POST_INSERT_HOOKS:
                await _POST_INSERT_HOOKS[table](obj)

        except Exception as e:
            await db.rollback()
            logger.error("write_worker: failed %s %s: %s", table, entry_id, CustomException(e, sys))
            await enqueue_dlq(entry_id, fields, str(e)[:500])
