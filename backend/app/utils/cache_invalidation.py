"""Automatic cache invalidation by table name.

Usage (in route handlers after a write):
    from app.utils.cache_invalidation import invalidate_table
    await invalidate_table("clients", user_id, client_id)

Each table maps to a list of key-builder functions.  When a row in that
table is mutated, all related cache keys are deleted so the next read
repopulates from the database.
"""

import logging

from app.utils.cache import cache
from app.utils.cache_keys import CacheKeys

logger = logging.getLogger(__name__)

# Table name → list of key-builder callables.
# Each callable receives positional args (typically user_id, row_id)
# and returns a cache key string.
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
    """Best-effort invalidation for all cache keys related to a table.

    Identifiers are positional args passed to each key-builder function.
    Extra identifiers beyond what a builder needs are silently ignored.
    """
    builders = INVALIDATION_MAP.get(table_name)
    if not builders:
        # Still invalidate any generic table cache
        await cache.delete_pattern(f"table:{table_name}:*")
        return

    for key_fn in builders:
        try:
            # How many params does this lambda accept?
            n = key_fn.__code__.co_argcount
            args = identifiers[:n]
            if len(args) < n:
                # Not enough identifiers — skip this builder
                continue
            key = key_fn(*args)
            await cache.delete(key)
        except Exception:
            logger.debug("invalidation skip for %s.%s", table_name, key_fn, exc_info=True)

    # Also clear any generic table list cache
    await cache.delete_pattern(f"table:{table_name}:*")
