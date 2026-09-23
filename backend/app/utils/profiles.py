from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.roles import (
    ROLES,
    resolve_permissions,
)
from app.models.user import RolePermission, UserPermission


async def _load_permission_rows(db: AsyncSession):
    """Load all role_permissions + user_permissions rows once."""
    rp = (await db.execute(select(RolePermission))).scalars().all()
    up = (await db.execute(select(UserPermission))).scalars().all()
    role_rows = [(r.role, r.page_key, r.granted) for r in rp]
    user_rows = [(u.user_id, u.page_key, u.granted) for u in up]
    return role_rows, user_rows


def _role_effective_matrix(role_rows: list[tuple[str, str, bool]]) -> dict[str, dict[str, bool]]:
    """Effective per-role matrix (defaults merged with stored role overrides)."""
    matrix: dict[str, dict[str, bool]] = {}
    for role in ROLES:
        matrix[role] = resolve_permissions([role], role_rows, [], "")
    return matrix


def _group_user_overrides(user_rows: list[tuple[str, str, bool]]) -> dict[str, dict[str, bool]]:
    out: dict[str, dict[str, bool]] = {}
    for uid, pk, g in user_rows:
        out.setdefault(uid, {})[pk] = g
    return out
