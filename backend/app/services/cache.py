"""L1 (in-memory) + L2 (Redis) cache with cache-aside pattern, keys, and invalidation.

Usage:
    from app.services.cache import cache, CacheKeys, invalidate_table

    data = await cache.get("some:key")
    await cache.set("some:key", data, ttl=300)
    await cache.delete("some:key")
    await invalidate_table("clients", user_id, client_id)
"""

import json
import logging

from cachetools import TTLCache

from app.services.redis import get_redis

logger = logging.getLogger(__name__)


# ──────────────────────────────────────────────────────────────────
# Cache Keys
# ──────────────────────────────────────────────────────────────────


class CacheKeys:
    @staticmethod
    def user(user_id: str) -> str:
        return f"user:{user_id}"

    @staticmethod
    def user_roles(user_id: str) -> str:
        return f"user_roles:{user_id}"

    @staticmethod
    def permissions(user_id: str) -> str:
        return f"permissions:{user_id}"

    @staticmethod
    def clients(user_id: str) -> str:
        return f"clients:user:{user_id}"

    @staticmethod
    def client(client_id: str) -> str:
        return f"client:{client_id}"

    @staticmethod
    def projects(user_id: str) -> str:
        return f"projects:user:{user_id}"

    @staticmethod
    def project(project_id: str) -> str:
        return f"project:{project_id}"

    @staticmethod
    def employees() -> str:
        return "employees:all"

    @staticmethod
    def employee(user_id: str) -> str:
        return f"employee:{user_id}"

    @staticmethod
    def channels(user_id: str) -> str:
        return f"channels:user:{user_id}"

    @staticmethod
    def channel_members(channel_id: str) -> str:
        return f"channel_members:{channel_id}"

    @staticmethod
    def roles() -> str:
        return "roles:all"

    @staticmethod
    def role_permissions(role: str) -> str:
        return f"role_permissions:{role}"

    @staticmethod
    def departments() -> str:
        return "departments:all"

    @staticmethod
    def table_list(table: str, filters: str = "") -> str:
        return f"table:{table}:{filters}" if filters else f"table:{table}:all"

    @staticmethod
    def projects_analytics(user_id: str) -> str:
        return f"analytics:projects:{user_id}"

    @staticmethod
    def notification_prefs(user_id: str) -> str:
        return f"notif_prefs:{user_id}"

    @staticmethod
    def ai_response(mode: str, prompt_hash: str) -> str:
        """Cache key for AI chat responses (TTL 1 h). Keyed by mode + normalized prompt hash."""
        return f"ai:{mode}:{prompt_hash}"


# ──────────────────────────────────────────────────────────────────
# Cache Service
# ──────────────────────────────────────────────────────────────────


class CacheService:
    def __init__(self, l1_maxsize: int = 500, l1_ttl: int = 60):
        self._l1: TTLCache = TTLCache(maxsize=l1_maxsize, ttl=l1_ttl)

    async def get(self, key: str) -> dict | list | None:
        if key in self._l1:
            return self._l1[key]

        client = get_redis()
        if client is None:
            return None
        try:
            raw = await client.get(key)
            if raw:
                data = json.loads(raw)
                self._l1[key] = data
                return data
        except Exception as e:
            logger.warning("cache.get failed for %s: %s — bypassing cache", key, e)
            return None
        return None

    async def set(self, key: str, value, ttl: int = 300) -> None:
        try:
            serialized = json.dumps(value, default=str)
        except (TypeError, ValueError) as e:
            logger.warning("cache serialization failed for %s: %s", key, e)
            return

        self._l1[key] = value
        client = get_redis()
        if client is None:
            return
        try:
            await client.set(key, serialized, ex=ttl)
        except Exception as e:
            logger.warning("cache.set failed for %s: %s", key, e)

    async def delete(self, key: str) -> None:
        self._l1.pop(key, None)
        client = get_redis()
        if client is None:
            return
        try:
            await client.delete(key)
        except Exception as e:
            logger.warning("cache.delete failed for %s: %s", key, e)

    async def delete_pattern(self, pattern: str) -> None:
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
                if int(cursor) == 0:
                    break
        except Exception as e:
            logger.warning("cache.delete_pattern failed for %s: %s", pattern, e)

    async def exists(self, key: str) -> bool:
        if key in self._l1:
            return True
        client = get_redis()
        if client is None:
            return False
        try:
            return bool(await client.exists(key))
        except Exception as e:
            logger.warning("cache.exists failed for %s: %s", key, e)
            return False

    def clear_l1(self) -> None:
        self._l1.clear()


cache = CacheService()


# ──────────────────────────────────────────────────────────────────
# Cache Invalidation
# ──────────────────────────────────────────────────────────────────

INVALIDATION_MAP: dict[str, list] = {
    "clients": [
        lambda uid, *_: CacheKeys.clients(uid),
        lambda _, cid, *__: CacheKeys.client(cid),
    ],
    "projects": [
        lambda uid, *_: CacheKeys.projects(uid),
        lambda _, pid, *__: CacheKeys.project(pid),
        lambda uid, *_: CacheKeys.projects_analytics(uid),
    ],
    "profiles": [
        lambda uid, *_: CacheKeys.user(uid),
        lambda uid, *_: CacheKeys.employee(uid),
        lambda *_: CacheKeys.employees(),
    ],
    "user_roles": [
        lambda uid, *_: CacheKeys.user_roles(uid),
        lambda uid, *_: CacheKeys.permissions(uid),
        lambda *_: CacheKeys.roles(),
    ],
    "role_permissions": [
        lambda role, *_: CacheKeys.role_permissions(role),
        lambda *_: CacheKeys.roles(),
    ],
    "user_permissions": [
        lambda uid, *_: CacheKeys.permissions(uid),
    ],
    "channels": [
        lambda uid, *_: CacheKeys.channels(uid),
    ],
    "channel_members": [
        lambda cid, *_: CacheKeys.channel_members(cid),
    ],
    "attendance": [
        lambda uid, *_: CacheKeys.user(uid),
    ],
    "leave_requests": [
        lambda uid, *_: CacheKeys.user(uid),
    ],
    "notification_preferences": [
        lambda uid, *_: CacheKeys.notification_prefs(uid),
    ],
}


async def invalidate_table(table_name: str, *identifiers: str) -> None:
    builders = INVALIDATION_MAP.get(table_name)
    if not builders:
        await cache.delete_pattern(f"table:{table_name}:*")
        return

    for key_fn in builders:
        try:
            n = key_fn.__code__.co_argcount
            args = identifiers[:n]
            if len(args) < n:
                continue
            key = key_fn(*args)
            await cache.delete(key)
        except Exception:
            logger.debug("invalidation skip for %s.%s", table_name, key_fn, exc_info=True)

    await cache.delete_pattern(f"table:{table_name}:*")
