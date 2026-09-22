"""Background worker that drains Redis Stream and writes to PG.
Started in lifespan; checks Redis connection first.
"""

import asyncio
import json
import logging
import sys

from redis.exceptions import RedisError
from redis.exceptions import TimeoutError as RedisTimeout
from sqlalchemy import select

from app.core.events import event_bus
from app.core.exceptions import CustomException
from app.db.session import async_session
from app.services.cache import invalidate_table
from app.services.redis import get_redis
from app.services.write_queue import GROUP, STREAM, enqueue_dlq, ensure_group

logger = logging.getLogger("markom.write_worker")

# reuse TABLE_MAP from generic
import uuid

from app.routers.generic import TABLE_MAP

CONSUMER = f"worker-{uuid.uuid4().hex[:8]}"
BATCH = 20
BLOCK_MS = 2000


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
    clean.pop("created_at", None)  # server default

    async with async_session() as db:
        try:
            # minimal guards already done before enqueue; re-check attendance dup for safety
            if table == "attendance":
                from datetime import datetime as _dt
                from app.models.hr import Attendance, CompanyHoliday

                uid = clean.get("user_id")
                wdate = clean.get("work_date")
                if wdate:
                    try:
                        d_val = _dt.strptime(str(wdate), "%Y-%m-%d").date()
                        if d_val.weekday() in (5, 6):
                            logger.info("write_worker: reject weekend attendance %s %s", uid, wdate)
                            return
                    except Exception:
                        pass
                    hol = (
                        (
                            await db.execute(
                                select(CompanyHoliday).where(CompanyHoliday.date == str(wdate))
                            )
                        )
                        .scalars()
                        .first()
                    )
                    if hol:
                        logger.info(
                            "write_worker: reject holiday attendance %s %s (%s)",
                            uid,
                            wdate,
                            hol.name,
                        )
                        return

                if uid and wdate:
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
                        return

            obj = model(**clean)
            db.add(obj)
            await db.flush()
            # audit
            try:
                from app.routers.generic import _audit

                # fake request-like for audit ip
                class _Req:
                    client = type("c", (), {"host": ip})()

                user_for_audit = {
                    "user_id": user.get("user_id", "unknown"),
                    "profile": None,
                    "roles": user.get("roles", []),
                }
                db.add(
                    _audit(
                        _Req(),  # type: ignore[arg-type]
                        user_for_audit,
                        "create",
                        table,
                        str(getattr(obj, "id", "")),
                        {"payload": clean, "queued": True},
                    )
                )
            except Exception as ae:
                logger.debug("audit in worker failed: %s", ae)
            await db.commit()
            await db.refresh(obj)
            rid = str(getattr(obj, "id", "") or "")
            logger.info("[WORKER] %s insert id=%s", table, rid)
            await event_bus.broadcast(table, "insert", rid)
            await invalidate_table(table, user.get("user_id", ""), rid)

            # also handle @ai / policy messages if needed (messages table)
            if table == "messages":
                channel_id = str(getattr(obj, "channel_id", "") or "")
                # Remove from Redis pending chat buffer now that it's committed to DB
                try:
                    from app.services.chat_stream import remove_pending_message

                    await remove_pending_message(channel_id, rid)
                    await event_bus.broadcast(
                        "messages",
                        "db_committed",
                        rid,
                        {"channel_id": channel_id, "id": rid, "status": "db"},
                    )
                except Exception as cse:
                    logger.debug("chat_stream remove_pending failed: %s", cse)

                sender_id = str(getattr(obj, "sender_id", "") or "")
                content = str(getattr(obj, "content", "") or "").strip()
                if not sender_id.startswith("agent:") and (
                    channel_id.startswith("policy:") or content.lower().startswith("@ai")
                ):
                    try:
                        import re

                        from app.models.workplace import Message as WorkplaceMessage
                        from app.services.ai_studio import execute_ai_request
                        from app.services.policy_ai import process_policy_channel_message

                        async with async_session() as s2:
                            if channel_id.startswith("policy:"):
                                await process_policy_channel_message(s2, channel_id, content)
                            elif content.lower().startswith("@ai"):
                                qtxt = re.sub(r"^@ai\s*", "", content, flags=re.IGNORECASE).strip()
                                ai_res = await execute_ai_request(s2, qtxt, model_mode="chat")
                                ans = ai_res.get("text", "")
                                reply = WorkplaceMessage(
                                    channel_id=channel_id, sender_id="agent:policy-ai", content=ans
                                )
                                s2.add(reply)
                                await s2.commit()
                                await event_bus.broadcast(
                                    "messages", "insert", str(reply.id), {"channel_id": channel_id}
                                )
                    except Exception as ai_e:
                        logger.warning("worker AI reply failed: %s", ai_e)

        except Exception as e:
            await db.rollback()
            logger.error("write_worker: failed %s %s: %s", table, entry_id, CustomException(e, sys))
            await enqueue_dlq(entry_id, fields, str(e)[:500])


async def write_worker_loop() -> None:
    # check redis first
    client = get_redis()
    if client is None:
        logger.warning("write_worker: no redis, sleeping 5s and retry")
        await asyncio.sleep(5)
        return
    try:
        await client.ping()
    except Exception as e:
        logger.warning("write_worker: redis ping failed %s", e)
        await asyncio.sleep(5)
        return

    await ensure_group()
    logger.info("write_worker: started consumer %s group %s stream %s", CONSUMER, GROUP, STREAM)
    while True:
        try:
            # XREADGROUP with block — timeout is normal (no new messages)
            res = await client.xreadgroup(
                GROUP, CONSUMER, {STREAM: ">"}, count=BATCH, block=BLOCK_MS
            )
            if not res:
                continue
            for _stream, entries in res:  # type: ignore[str-unpack]
                for entry_id, fields in entries:  # type: ignore[str-unpack, union-attr]
                    try:
                        await _process_entry(str(entry_id), fields)  # type: ignore[arg-type]
                        await client.xack(STREAM, GROUP, entry_id)
                        # optional trim
                    except Exception as e:
                        logger.error("write_worker: process %s failed: %s", entry_id, e)
                        # still ack to avoid loop, move to DLQ already
                        try:
                            await client.xack(STREAM, GROUP, entry_id)
                        except Exception:
                            pass
        except asyncio.CancelledError:
            logger.info("write_worker: cancelled")
            break
        except (RedisTimeout, TimeoutError) as e:
            # Redis read timeout — transient, just continue
            logger.debug("write_worker: redis timeout (transient): %s", e)
            await asyncio.sleep(0.5)
        except RedisError as e:
            # Other redis errors (connection refused, etc.) — back off longer
            logger.warning("write_worker: redis error (will retry): %s", e)
            await asyncio.sleep(3)
        except Exception as e:
            logger.error("write_worker loop error: %s", CustomException(e, sys))
            await asyncio.sleep(2)
