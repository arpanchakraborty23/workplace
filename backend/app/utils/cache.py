"""Two-layer cache service: L1 (in-memory TTLCache) + L2 (Redis).

Usage:
    from app.utils.cache import cache
    data = await cache.get("some:key")
    await cache.set("some:key", data, ttl=300)
    await cache.delete("some:key")

Falls back to L1-only if Redis is unavailable.
"""

import json
import logging

from cachetools import TTLCache

from app.utils.redis import get_redis

logger = logging.getLogger(__name__)


class CacheService:
    """L1 (in-memory) + L2 (Redis) cache with graceful degradation."""

    def __init__(self, l1_maxsize: int = 500, l1_ttl: int = 60):
        self._l1: TTLCache = TTLCache(maxsize=l1_maxsize, ttl=l1_ttl)

    # ── Read ──────────────────────────────────────────────────────
    async def get(self, key: str) -> dict | list | None:
        """Return cached value or None. Checks L1 first, then L2."""
        # L1 — instant, in-process
        if key in self._l1:
            return self._l1[key]

        # L2 — Redis
        client = get_redis()
        if client is None:
            return None
        try:
            raw = await client.get(key)
            if raw:
                data = json.loads(raw)
                self._l1[key] = data  # promote to L1
                return data
        except Exception as e:
            logger.warning("cache GET failed for %s: %s", key, e)

        return None

    # ── Write ─────────────────────────────────────────────────────
    async def set(self, key: str, value, ttl: int = 300) -> None:
        """Store value in both L1 and L2."""
        # Serialize for Redis (handles datetime, UUID, etc.)
        try:
            serialized = json.dumps(value, default=str)
        except (TypeError, ValueError):
            logger.warning("cache SET skipped — cannot serialize %s", key)
            return

        self._l1[key] = value

        client = get_redis()
        if client is None:
            return
        try:
            await client.set(key, serialized, ex=ttl)
        except Exception as e:
            logger.warning("cache SET failed for %s: %s", key, e)

    # ── Delete ────────────────────────────────────────────────────
    async def delete(self, key: str) -> None:
        """Remove from both L1 and L2."""
        self._l1.pop(key, None)

        client = get_redis()
        if client is None:
            return
        try:
            await client.delete(key)
        except Exception as e:
            logger.warning("cache DEL failed for %s: %s", key, e)

    # ── Pattern delete ────────────────────────────────────────────
    async def delete_pattern(self, pattern: str) -> None:
        """Delete all keys matching a glob pattern (L1 cleared entirely)."""
        # TTLCache doesn't support pattern match — clear all L1
        self._l1.clear()

        client = get_redis()
        if client is None:
            return
        try:
            cursor = 0
            while True:
                cursor, keys = await client.scan(cursor=cursor, match=pattern, count=100)
                if keys:
                    await client.delete(*keys)
                if cursor == 0:
                    break
        except Exception as e:
            logger.warning("cache DEL pattern %s failed: %s", pattern, e)

    # ── Helpers ───────────────────────────────────────────────────
    async def exists(self, key: str) -> bool:
        if key in self._l1:
            return True
        client = get_redis()
        if client is None:
            return False
        try:
            return bool(await client.exists(key))
        except Exception:
            return False

    def clear_l1(self) -> None:
        """Clear the in-memory cache only."""
        self._l1.clear()


# Singleton — import and use directly
cache = CacheService()
