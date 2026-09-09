from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.events import event_bus
from app.core.roles import ROLES, normalize_role
from app.core.security import get_current_user
from app.db.session import get_db
from app.models.user import Profile, UserRole
from app.routers.auth import _generate_emp_no
from app.services.cache import CacheKeys, cache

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
    # Dict dispatch: admin and hr get full fields, self gets self set, else minimal
    if "admin" in requester_roles or "hr" in requester_roles:
        return FIELD_POLICY["admin"]
    if is_self:
        return FIELD_POLICY["self"]
    return set()  # non-admin/hr editing others = forbidden


@router.get("")
async def list_employees(db: AsyncSession = Depends(get_db), user=Depends(get_current_user)):
    # Single JOIN query: Profile + UserRole
    res = await db.execute(
        select(Profile, UserRole.role)
        .outerjoin(UserRole, Profile.user_id == UserRole.user_id)
        .order_by(Profile.full_name)
    )
    rows = res.all()
    is_admin_or_hr = "admin" in user["roles"] or "hr" in user["roles"]

    # Cache employee list
    cache_key = CacheKeys.employees()
    await cache.set(cache_key, [{"user_id": r[0].user_id, "role": r[1]} for r in rows], ttl=120)

    # Backfill emp_no for existing users who don't have one
    backfilled = False
    for row in rows:
        p = row[0]
        if not p.emp_no:
            p.emp_no = await _generate_emp_no(db)
            backfilled = True
    if backfilled:
        await db.commit()

    # Build response via dict comprehension
    return [
        {
            "user_id": row[0].user_id,
            "full_name": row[0].full_name,
            "email": row[0].email if is_admin_or_hr else None,
            "avatar_url": row[0].avatar_url,
            "emp_no": row[0].emp_no,
            "department": row[0].department,
            "designation": row[0].designation,
            "job_title": row[0].job_title,
            "employment_type": row[0].employment_type if is_admin_or_hr else None,
            "join_date": row[0].join_date if is_admin_or_hr else None,
            "manager_id": row[0].manager_id,
            "phone": row[0].phone if is_admin_or_hr else None,
            "role": normalize_role(row[1]),
            "created_at": row[0].created_at.isoformat() if row[0].created_at else None,
        }
        for row in rows
    ]


@router.get("/{user_id}")
async def get_employee(
    user_id: str, db: AsyncSession = Depends(get_db), cur=Depends(get_current_user)
):
    # Single JOIN query
    res = await db.execute(
        select(Profile, UserRole.role)
        .outerjoin(UserRole, Profile.user_id == UserRole.user_id)
        .where(Profile.user_id == user_id)
    )
    row = res.first()
    if not row:
        raise HTTPException(status_code=404, detail="Employee not found")

    p, role = row[0], row[1]
    is_self = cur["user_id"] == user_id
    is_admin_or_hr = "admin" in cur["roles"] or "hr" in cur["roles"]
    show_sensitive = is_admin_or_hr or is_self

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
        "role": normalize_role(role),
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
        raise HTTPException(status_code=403, detail="Forbidden: admin/hr only for editing others")
    # Dict-driven: only keep allowed fields that are not None
    updates = {k: v for k, v in payload.model_dump(exclude_none=True).items() if k in allowed}
    if not updates:
        raise HTTPException(status_code=400, detail="No permitted fields to update")

    # Validate role via dict
    if "role" in updates and updates["role"] not in ALLOWED_ROLES:
        raise HTTPException(status_code=400, detail="Invalid role")
    can_change_admin_fields = "admin" in cur["roles"] or "hr" in cur["roles"]
    if "role" in updates and not can_change_admin_fields:
        raise HTTPException(status_code=403, detail="Only admin or HR can change role")
    if "manager_id" in updates and not can_change_admin_fields:
        raise HTTPException(status_code=403, detail="Only admin or HR can change reporting manager")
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
    # Single JOIN query
    res = await db.execute(
        select(Profile, UserRole.role).outerjoin(UserRole, Profile.user_id == UserRole.user_id)
    )
    rows = res.all()

    return [
        {
            "user_id": row[0].user_id,
            "full_name": row[0].full_name,
            "manager_id": row[0].manager_id,
            "role": normalize_role(row[1]),
        }
        for row in rows
    ]
