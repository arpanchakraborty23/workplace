"""Chat stream pending buffer service using Redis with TTL.
Buffers in-flight chat messages before PostgreSQL commit so messages appear
instantly across all clients with real-time status. Once written to DB,
entries are removed and served directly from PostgreSQL.
"""

import json
import logging
from typing import Any

from app.services.redis import get_redis

logger = logging.getLogger("markom.chat_stream")

PENDING_PREFIX = "chat:pending"
DEFAULT_TTL = 120  # 2 minutes safety TTL


async def add_pending_message(
    channel_id: str, message: dict[str, Any], ttl: int = DEFAULT_TTL
) -> None:
    """Store in-flight message in channel pending hash with TTL."""
    client = get_redis()
    if not client:
        return
    try:
        key = f"{PENDING_PREFIX}:{channel_id}"
        msg_id = str(message.get("id", ""))
        if not msg_id:
            return
        payload = {
            **message,
            "_source": "stream",
            "_status": "pending",
        }
        await client.hset(key, msg_id, json.dumps(payload, default=str))
        await client.expire(key, ttl)
        logger.debug("chat_stream: added pending msg %s to %s", msg_id, key)
    except Exception as e:
        logger.warning("chat_stream: add_pending_message failed for %s: %s", channel_id, e)


async def get_pending_messages(channel_id: str) -> list[dict[str, Any]]:
    """Retrieve all pending messages in flight from Redis for this channel."""
    client = get_redis()
    if not client:
        return []
    try:
        key = f"{PENDING_PREFIX}:{channel_id}"
        raw = await client.hgetall(key)
        if not raw:
            return []
        items = []
        for val in raw.values():
            try:
                items.append(json.loads(val))
            except Exception:
                continue
        # Sort by created_at ascending
        items.sort(key=lambda x: str(x.get("created_at", "")))
        return items
    except Exception as e:
        logger.warning("chat_stream: get_pending_messages failed for %s: %s", channel_id, e)
        return []


async def remove_pending_message(channel_id: str, message_id: str) -> None:
    """Remove pending message once committed to PostgreSQL DB."""
    client = get_redis()
    if not client:
        return
    try:
        key = f"{PENDING_PREFIX}:{channel_id}"
        await client.hdel(key, message_id)
        logger.debug("chat_stream: removed committed msg %s from %s", message_id, key)
    except Exception as e:
        logger.debug("chat_stream: remove_pending_message skipped for %s: %s", message_id, e)
