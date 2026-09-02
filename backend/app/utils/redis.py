"""Redis client — centralized async connection for the application.

Usage:
    from app.utils.redis import redis_client, init_redis, close_redis

The client is created once during app lifespan and reused across all requests.
Falls back gracefully if Redis is unavailable (returns None).
"""

import logging

import redis.asyncio as aioredis

from app.core.config import settings

logger = logging.getLogger(__name__)

_client: aioredis.Redis | None = None


async def init_redis() -> aioredis.Redis | None:
    """Create the Redis connection pool. Called once at app startup."""
    global _client
    try:
        _client = aioredis.from_url(
            settings.redis_url,
            encoding="utf-8",
            decode_responses=True,
            max_connections=20,
            socket_connect_timeout=3,
            socket_timeout=3,
        )
        # Verify connectivity
        await _client.ping()
        logger.info("redis: connected to %s", settings.redis_url)
        return _client
    except Exception:
        logger.warning("redis: connection failed — running without cache", exc_info=True)
        _client = None
        return None


async def close_redis() -> None:
    """Gracefully close the Redis connection. Called at app shutdown."""
    global _client
    if _client is not None:
        try:
            await _client.aclose()
        except Exception:
            pass
        _client = None
        logger.info("redis: connection closed")


def get_redis() -> aioredis.Redis | None:
    """Return the current Redis client (or None if unavailable)."""
    return _client
