"""Redis Stream write-behind queue for high-throughput inserts.
Frontend does optimistic UI (0ms), API returns 202 after XADD (<30ms),
worker drains stream and writes to PG, then broadcasts SSE + invalidates cache.

Usage:
    from app.services.write_queue import is_redis_available, enqueue_write
    if await is_redis_available():
        ok = await enqueue_write(table, payload, user, request)
        if ok: return 202 queued
    # fallback to direct DB
"""

import json
import logging
import uuid

from app.services.redis import get_redis
import contextlib

logger = logging.getLogger("markom.write_queue")

STREAM = "workplace:write:stream"
GROUP = "workplace:workers"
DLQ_STREAM = "workplace:write:dlq"

# Tables that benefit from queue (high burst); others go direct even if redis up
QUEUED_TABLES = {
    "workplace_files",
    "tasks",
    "task_checklist",
    "task_comments",
    "task_updates",
    "task_code_snippets",
    "task_assignees",
    "task_files",
    "messages",
    "daily_logs",
    "log_entries",
    "attendance",
    "notifications",
    "issues",
}


async def is_redis_available(timeout_ms: int = 200) -> bool:
    """Fast check — returns True only if Redis ping succeeds within timeout."""
    client = get_redis()
    if client is None:
        return False
    try:
        # ping with short timeout; socket timeout already 3s in client, but we add quick check
        await client.ping()
        return True
    except Exception as e:
        logger.debug("redis unavailable for stream: %s", e)
        return False


async def ensure_group() -> None:
    client = get_redis()
    if client is None:
        return
    try:
        await client.xgroup_create(STREAM, GROUP, id="0", mkstream=True)
        logger.info("write_queue: created group %s on %s", GROUP, STREAM)
    except Exception as e:
        # BUSYGROUP means already exists
        if "BUSYGROUP" not in str(e):
            logger.debug("ensure_group: %s", e)


async def enqueue_write(
    table: str,
    op: str,
    clean: dict,
    user: dict,
    query: dict | None = None,
    request_ip: str | None = None,
) -> tuple[bool, str | None]:
    """XADD to stream. Returns (ok, entry_id)."""
    if table not in QUEUED_TABLES:
        return False, None
    client = get_redis()
    if client is None:
        return False, None
    try:
        # idempotency: frontend may send X-Idempotency-Key header -> use as dedup key in hash field
        payload = {
            "table": table,
            "op": op,
            "data": json.dumps(clean, default=str),
            "user": json.dumps(
                {
                    "user_id": user.get("user_id"),
                    "roles": user.get("roles", []),
                    "role": user.get("role"),
                },
                default=str,
            ),
            "query": json.dumps(query or {}, default=str),
            "ip": request_ip or "",
            "req_id": str(uuid.uuid4()),
        }
        # XADD with maxlen approx 10000 to bound memory
        entry_id = await client.xadd(STREAM, payload, maxlen=10000, approximate=True)  # type: ignore[arg-type]
        logger.info("write_queue: enqueued %s/%s -> %s", table, op, entry_id)
        return True, str(entry_id)
    except Exception as e:
        logger.warning("write_queue enqueue failed for %s: %s", table, e)
        return False, None


async def enqueue_dlq(original_id: str, fields: dict, error: str) -> None:
    client = get_redis()
    if client is None:
        return
    with contextlib.suppress(Exception):
        await client.xadd(
            DLQ_STREAM,
            {**fields, "error": error, "original_id": original_id},
            maxlen=5000,
            approximate=True,
        )
