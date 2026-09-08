from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.events import event_bus
from app.core.roles import (
    DEFAULT_PERMISSIONS,
    PAGE_KEYS,
    ROLES,
    normalize_role,
    resolve_permissions,
)
from app.core.security import get_current_user, require_roles
from app.db.session import get_db
from app.models.user import Profile, RolePermission, UserPermission, UserRole
from app.services.cache import invalidate_table

router = APIRouter(prefix="/api", tags=["profiles"])


class ProfileUpdate(BaseModel):
    full_name: str | None = None
    department: str | None = None
    designation: str | None = None
    job_title: str | None = None
    employment_type: str | None = None
    join_date: str | None = None
    phone: str | None = None
    avatar_url: str | None = None
    manager_id: str | None = None


# Dict-driven field mapper instead of if/else
UPDATABLE_FIELDS = {
    "full_name",
    "department",
    "designation",
    "job_title",
    "employment_type",
    "join_date",
    "phone",
    "avatar_url",
    "manager_id",
}


@router.get("/profiles")
async def list_profiles(db: AsyncSession = Depends(get_db), user=Depends(get_current_user)):
    rows = (await db.execute(select(Profile).order_by(Profile.full_name))).scalars().all()
    return rows


@router.get("/profiles/{user_id}")
async def get_profile(
    user_id: str, db: AsyncSession = Depends(get_db), cur=Depends(get_current_user)
):
    p = (await db.execute(select(Profile).where(Profile.user_id == user_id))).scalars().first()
    if not p:
        raise HTTPException(status_code=404, detail="Profile not found")
    return p


@router.patch("/profiles/{user_id}")
async def update_profile(
    user_id: str,
    payload: ProfileUpdate,
    db: AsyncSession = Depends(get_db),
    cur=Depends(get_current_user),
):
    # Privacy: only self or admin can edit
    is_admin = "admin" in cur["roles"]
    if cur["user_id"] != user_id and not is_admin:
        raise HTTPException(status_code=403, detail="Forbidden")
    p = (await db.execute(select(Profile).where(Profile.user_id == user_id))).scalars().first()
    if not p:
        raise HTTPException(status_code=404, detail="Profile not found")
    updates = payload.model_dump(exclude_none=True)
    # dict-driven update: only allowed fields
    for k, v in {k: v for k, v in updates.items() if k in UPDATABLE_FIELDS}.items():
        setattr(p, k, v)
    await db.commit()
    await db.refresh(p)
    await event_bus.broadcast("profiles", "update", str(user_id) or "")
    await invalidate_table("profiles", str(user_id))
    try:
        from app.services.cache import CacheKeys, cache

        await cache.delete(CacheKeys.user(user_id))
        cache.clear_l1()
    except Exception:
        pass
    return p


@router.get("/user_roles")
async def list_roles(db: AsyncSession = Depends(get_db), user=Depends(get_current_user)):
    rows = (await db.execute(select(UserRole))).scalars().all()
    return [{"user_id": r.user_id, "role": r.role} for r in rows]


class RoleUpdate(BaseModel):
    role: str


ROLE_TONE: dict[str, str] = {r: r for r in ROLES}  # admin/manager/team_lead/employee all valid


@router.patch("/user_roles/{user_id}")
async def update_role(
    user_id: str,
    payload: RoleUpdate,
    db: AsyncSession = Depends(get_db),
    cur=Depends(require_roles("admin")),
):
    if payload.role not in ROLE_TONE:
        raise HTTPException(status_code=400, detail="Invalid role")
    r = (await db.execute(select(UserRole).where(UserRole.user_id == user_id))).scalars().first()
    if not r:
        r = UserRole(user_id=user_id, role=payload.role)
        db.add(r)
    else:
        r.role = payload.role
    await db.commit()
    await event_bus.broadcast("profiles", "update", str(user_id) or "")
    await invalidate_table("user_roles", str(user_id))
    # Session cache: force re-read from DB on next request (Option 3 — session ends -> DB)
    try:
        from app.services.cache import CacheKeys, cache

        await cache.delete(CacheKeys.user(user_id))
        cache.clear_l1()
    except Exception:
        pass
    return {"user_id": user_id, "role": r.role}


# ---------------------------------------------------------------------------
# Dynamic page-level permissions
# ---------------------------------------------------------------------------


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


@router.get("/permissions")
async def get_my_permissions(db: AsyncSession = Depends(get_db), cur=Depends(get_current_user)):
    """Effective page permissions for the current user (used by the sidebar)."""
    role_rows, user_rows = await _load_permission_rows(db)
    effective = resolve_permissions(cur["roles"], role_rows, user_rows, cur["user_id"])
    overrides = {pk: g for uid, pk, g in user_rows if uid == cur["user_id"]}
    return {
        "role": cur["role"],
        "effective": effective,
        "user_overrides": overrides,
    }


class RolePermissionsPayload(BaseModel):
    role: str
    permissions: dict[str, bool]  # full page -> granted map for that role


@router.get("/admin/permissions/matrix")
async def get_permission_matrix(
    db: AsyncSession = Depends(get_db), cur=Depends(require_roles("admin"))
):
    """Full role matrix + all per-user overrides (admin settings UI)."""
    role_rows, user_rows = await _load_permission_rows(db)
    return {
        "roles": list(ROLES),
        "page_keys": list(PAGE_KEYS),
        "role_matrix": _role_effective_matrix(role_rows),
        "user_overrides": _group_user_overrides(user_rows),
    }


@router.put("/admin/permissions/role")
async def update_role_permissions(
    payload: RolePermissionsPayload,
    db: AsyncSession = Depends(get_db),
    cur=Depends(require_roles("admin")),
):
    """Reconcile role_permissions for one role. Only deviations from the built-in
    defaults are stored, so 'reset to default' = remove all rows for the role."""
    if payload.role not in ROLES:
        raise HTTPException(status_code=400, detail="Invalid role")
    for pk in payload.permissions:
        if pk not in PAGE_KEYS:
            raise HTTPException(status_code=400, detail=f"Invalid page key: {pk}")

    await db.execute(delete(RolePermission).where(RolePermission.role == payload.role))
    defaults = DEFAULT_PERMISSIONS[payload.role]
    for pk, granted in payload.permissions.items():
        if granted != defaults.get(pk, False):
            db.add(RolePermission(role=payload.role, page_key=pk, granted=granted))
    await db.commit()

    role_rows, user_rows = await _load_permission_rows(db)
    return {
        "role": payload.role,
        "role_matrix": _role_effective_matrix(role_rows),
        "user_overrides": _group_user_overrides(user_rows),
    }


@router.get("/admin/permissions/user/{user_id}")
async def get_user_permissions(
    user_id: str, db: AsyncSession = Depends(get_db), cur=Depends(require_roles("admin"))
):
    """Effective permissions + explicit overrides for one user."""
    role_rows, user_rows = await _load_permission_rows(db)
    roles_res = await db.execute(select(UserRole.role).where(UserRole.user_id == user_id))
    user_roles = [r[0] for r in roles_res.all()] or ["employee"]
    effective = resolve_permissions(user_roles, role_rows, user_rows, user_id)
    overrides = {pk: g for uid, pk, g in user_rows if uid == user_id}
    return {
        "user_id": user_id,
        "role": max(
            user_roles,
            key=lambda r: {"employee": 1, "team_lead": 2, "manager": 3, "admin": 4}.get(
                normalize_role(r), 0
            ),
        ),
        "effective": effective,
        "user_overrides": overrides,
    }


class UserPermissionsPayload(BaseModel):
    permissions: dict[str, bool]  # page -> granted (subset = the overrides the admin wants)


@router.put("/admin/permissions/user/{user_id}")
async def update_user_permissions(
    user_id: str,
    payload: UserPermissionsPayload,
    db: AsyncSession = Depends(get_db),
    cur=Depends(require_roles("admin")),
):
    """Replace the explicit overrides for a user. Sending empty {} clears all."""
    for pk in payload.permissions:
        if pk not in PAGE_KEYS:
            raise HTTPException(status_code=400, detail=f"Invalid page key: {pk}")

    await db.execute(delete(UserPermission).where(UserPermission.user_id == user_id))
    for pk, granted in payload.permissions.items():
        db.add(UserPermission(user_id=user_id, page_key=pk, granted=granted))
    await db.commit()

    role_rows, user_rows = await _load_permission_rows(db)
    return {
        "user_id": user_id,
        "role_matrix": _role_effective_matrix(role_rows),
        "user_overrides": _group_user_overrides(user_rows),
    }
