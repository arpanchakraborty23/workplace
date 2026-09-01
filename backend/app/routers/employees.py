from typing import Any

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.events import event_bus
from app.core.roles import ROLES, normalize_role
from app.core.security import get_current_user
from app.db.session import get_db
from app.models.user import Profile, UserRole

router = APIRouter(prefix="/api/employees", tags=["employees"])


# Pydantic schemas — dict-driven, no if/else
class EmployeeUpdate(BaseModel):
    full_name: str | None = None
    designation: str | None = None
    department: str | None = None
    employment_type: str | None = None
    join_date: str | None = None
    phone: str | None = None
    email: str | None = None
    manager_id: str | None = None
    role: str | None = None  # admin/manager/team_lead/employee
    avatar_url: str | None = None
    job_title: str | None = None


# Dict-driven field policies — which roles can touch which fields
FIELD_POLICY: dict[str, set[str]] = {
    "self": {
        "full_name",
        "designation",
        "department",
        "employment_type",
        "join_date",
        "phone",
        "email",
        "avatar_url",
        "job_title",
    },
    "admin": {
        "full_name",
        "designation",
        "department",
        "employment_type",
        "join_date",
        "phone",
        "email",
        "manager_id",
        "role",
        "avatar_url",
        "job_title",
    },
    "manager": {
        "full_name",
        "designation",
        "department",
        "phone",
        "avatar_url",
        "job_title",
    },  # managers cannot change role/manager_id except via admin
}

ALLOWED_ROLES = set(ROLES)


def _allowed_fields(requester_roles: list[str], is_self: bool) -> set[str]:
    # Dict dispatch: admin gets all, self gets self set, else minimal
    if "admin" in requester_roles:
        return FIELD_POLICY["admin"]
    if is_self:
        return FIELD_POLICY["self"]
    return set()  # non-admin editing others = forbidden


@router.get("")
async def list_employees(db: AsyncSession = Depends(get_db), user=Depends(get_current_user)):
    # All authenticated can list — but sensitive fields hidden for non-admins
    profiles = (await db.execute(select(Profile).order_by(Profile.full_name))).scalars().all()
    roles = {r.user_id: r.role for r in (await db.execute(select(UserRole))).scalars().all()}
    is_admin = "admin" in user["roles"]
    # Backfill emp_no for existing users who don't have one
    from app.routers.auth import _generate_emp_no

    backfilled = False
    for p in profiles:
        if not p.emp_no:
            p.emp_no = await _generate_emp_no(db)
            backfilled = True
    if backfilled:
        await db.commit()
    # Build response via dict comprehension — sensitive fields only for admins
    return [
        {
            "user_id": p.user_id,
            "full_name": p.full_name,
            "email": p.email if is_admin else None,
            "avatar_url": p.avatar_url,
            "emp_no": p.emp_no,
            "department": p.department,
            "designation": p.designation,
            "job_title": p.job_title,
            "employment_type": p.employment_type if is_admin else None,
            "join_date": p.join_date if is_admin else None,
            "manager_id": p.manager_id,
            "phone": p.phone if is_admin else None,
            "role": normalize_role(roles.get(p.user_id)),
            "created_at": p.created_at.isoformat() if p.created_at else None,
        }
        for p in profiles
    ]


@router.get("/{user_id}")
async def get_employee(
    user_id: str, db: AsyncSession = Depends(get_db), cur=Depends(get_current_user)
):
    p = (await db.execute(select(Profile).where(Profile.user_id == user_id))).scalars().first()
    if not p:
        raise HTTPException(status_code=404, detail="Employee not found")
    r = (await db.execute(select(UserRole).where(UserRole.user_id == user_id))).scalars().first()
    is_self = cur["user_id"] == user_id
    is_admin = "admin" in cur["roles"]
    show_sensitive = is_admin or is_self
    return {
        "user_id": p.user_id,
        "full_name": p.full_name,
        "email": p.email if show_sensitive else None,
        "avatar_url": p.avatar_url,
        "emp_no": p.emp_no,
        "department": p.department,
        "designation": p.designation,
        "job_title": p.job_title,
        "employment_type": p.employment_type if show_sensitive else None,
        "join_date": p.join_date if show_sensitive else None,
        "manager_id": p.manager_id,
        "phone": p.phone if show_sensitive else None,
        "role": normalize_role(r.role if r else None),
    }


@router.patch("/{user_id}")
async def update_employee(
    user_id: str,
    payload: EmployeeUpdate,
    db: AsyncSession = Depends(get_db),
    cur=Depends(get_current_user),
):
    is_self = cur["user_id"] == user_id
    allowed = _allowed_fields(cur["roles"], is_self)
    if not allowed:
        raise HTTPException(status_code=403, detail="Forbidden: admin only for editing others")
    # Dict-driven: only keep allowed fields that are not None
    updates = {k: v for k, v in payload.model_dump(exclude_none=True).items() if k in allowed}
    if not updates:
        raise HTTPException(status_code=400, detail="No permitted fields to update")

    # Validate role via dict
    if "role" in updates and updates["role"] not in ALLOWED_ROLES:
        raise HTTPException(status_code=400, detail="Invalid role")
    if "role" in updates and "admin" not in cur["roles"]:
        raise HTTPException(status_code=403, detail="Only admin can change role")
    if "manager_id" in updates and "admin" not in cur["roles"]:
        raise HTTPException(status_code=403, detail="Only admin can change reporting manager")
    # Prevent self-reporting loop via dict check
    if updates.get("manager_id") == user_id:
        raise HTTPException(status_code=400, detail="Cannot report to self")

    p = (await db.execute(select(Profile).where(Profile.user_id == user_id))).scalars().first()
    if not p:
        raise HTTPException(status_code=404, detail="Employee not found")

    # Apply profile fields via dict setattr loop — no if/else
    profile_fields = {k: v for k, v in updates.items() if k != "role"}
    for k, v in profile_fields.items():
        setattr(p, k, v)

    # Role update via dict
    if "role" in updates:
        r = (
            (await db.execute(select(UserRole).where(UserRole.user_id == user_id)))
            .scalars()
            .first()
        )
        if r:
            r.role = updates["role"]
        else:
            db.add(UserRole(user_id=user_id, role=updates["role"]))

    await db.commit()
    await db.refresh(p)
    await event_bus.broadcast("profiles", "update", str(user_id) or "")
    r_final = (
        (await db.execute(select(UserRole).where(UserRole.user_id == user_id))).scalars().first()
    )
    return {
        "user_id": p.user_id,
        "full_name": p.full_name,
        "role": normalize_role(r_final.role if r_final else None),
        "manager_id": p.manager_id,
    }


@router.get("/hierarchy/org")
async def org_hierarchy(db: AsyncSession = Depends(get_db), cur=Depends(get_current_user)):
    profiles = (await db.execute(select(Profile))).scalars().all()
    # Dict-driven tree: map manager_id -> [children]
    by_manager: dict[str | None, list[Any]] = {}
    for p in profiles:
        by_manager.setdefault(p.manager_id, []).append(p)
    # Return flat with manager info — frontend builds tree
    roles = {r.user_id: r.role for r in (await db.execute(select(UserRole))).scalars().all()}
    return [
        {
            "user_id": p.user_id,
            "full_name": p.full_name,
            "manager_id": p.manager_id,
            "role": normalize_role(roles.get(p.user_id)),
        }
        for p in profiles
    ]
