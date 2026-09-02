"""Centralized cache key manager.

All cache keys MUST go through this module to ensure consistent naming
and safe tenant/user scoping.  Never hardcode key strings in routers.
"""


class CacheKeys:
    # ── Auth / User ──────────────────────────────────────────────
    @staticmethod
    def user(user_id: str) -> str:
        return f"user:{user_id}"

    @staticmethod
    def user_roles(user_id: str) -> str:
        return f"user_roles:{user_id}"

    @staticmethod
    def permissions(user_id: str) -> str:
        return f"permissions:{user_id}"

    # ── Clients ──────────────────────────────────────────────────
    @staticmethod
    def clients(user_id: str) -> str:
        return f"clients:user:{user_id}"

    @staticmethod
    def client(client_id: str) -> str:
        return f"client:{client_id}"

    # ── Projects ─────────────────────────────────────────────────
    @staticmethod
    def projects(user_id: str) -> str:
        return f"projects:user:{user_id}"

    @staticmethod
    def project(project_id: str) -> str:
        return f"project:{project_id}"

    # ── Employees ────────────────────────────────────────────────
    @staticmethod
    def employees() -> str:
        return "employees:all"

    @staticmethod
    def employee(user_id: str) -> str:
        return f"employee:{user_id}"

    # ── Chat / Channels ──────────────────────────────────────────
    @staticmethod
    def channels(user_id: str) -> str:
        return f"channels:user:{user_id}"

    @staticmethod
    def channel_members(channel_id: str) -> str:
        return f"channel_members:{channel_id}"

    # ── Roles & Permissions ──────────────────────────────────────
    @staticmethod
    def roles() -> str:
        return "roles:all"

    @staticmethod
    def role_permissions(role: str) -> str:
        return f"role_permissions:{role}"

    # ── Departments ──────────────────────────────────────────────
    @staticmethod
    def departments() -> str:
        return "departments:all"

    # ── Generic table cache (for generic.py) ────────────────────
    @staticmethod
    def table_list(table: str, filters: str = "") -> str:
        return f"table:{table}:{filters}" if filters else f"table:{table}:all"

    # ── Analytics / Dashboard ────────────────────────────────────
    @staticmethod
    def projects_analytics(user_id: str) -> str:
        return f"analytics:projects:{user_id}"

    # ── Notifications ────────────────────────────────────────────
    @staticmethod
    def notification_prefs(user_id: str) -> str:
        return f"notif_prefs:{user_id}"
