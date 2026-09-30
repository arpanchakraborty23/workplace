"""Redis client — centralized async connection for the application.

Usage:
    from app.services.redis import init_redis, close_redis, get_redis
"""

import contextlib
import logging

import redis.asyncio as aioredis

from app.core.config import settings

logger = logging.getLogger(__name__)

_client: aioredis.Redis | None = None


async def init_redis() -> aioredis.Redis | None:
    global _client
    try:
        _client = aioredis.from_url(
            settings.redis_url,
            encoding="utf-8",
            decode_responses=True,
            max_connections=20,
            socket_connect_timeout=5,
            socket_timeout=10,
        )
        await _client.ping()
        logger.info("redis: connected to %s", settings.redis_url)
        return _client
    except Exception:
        logger.warning("redis: connection failed — running without cache", exc_info=True)
        _client = None
        return None


async def close_redis() -> None:
    global _client
    if _client is not None:
        with contextlib.suppress(Exception):
            await _client.aclose()
        _client = None
        logger.info("redis: connection closed")


def get_redis() -> aioredis.Redis | None:
    return _client
