from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from pydantic import BaseModel

from app.db.session import get_db
from app.core.security import get_current_user, require_roles
from app.core.roles import ROLES
from app.models.user import Profile, UserRole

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
UPDATABLE_FIELDS = {"full_name","department","designation","job_title","employment_type","join_date","phone","avatar_url","manager_id"}

@router.get("/profiles")
async def list_profiles(db: AsyncSession = Depends(get_db), user=Depends(get_current_user)):
    rows = (await db.execute(select(Profile).order_by(Profile.full_name))).scalars().all()
    return rows

@router.get("/profiles/{user_id}")
async def get_profile(user_id: str, db: AsyncSession = Depends(get_db), cur=Depends(get_current_user)):
    p = (await db.execute(select(Profile).where(Profile.user_id == user_id))).scalars().first()
    if not p:
        raise HTTPException(status_code=404, detail="Profile not found")
    return p

@router.patch("/profiles/{user_id}")
async def update_profile(user_id: str, payload: ProfileUpdate, db: AsyncSession = Depends(get_db), cur=Depends(get_current_user)):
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
    return p

@router.get("/user_roles")
async def list_roles(db: AsyncSession = Depends(get_db), user=Depends(get_current_user)):
    rows = (await db.execute(select(UserRole))).scalars().all()
    return [{"user_id": r.user_id, "role": r.role} for r in rows]

class RoleUpdate(BaseModel):
    role: str

ROLE_TONE: dict[str, str] = {r: r for r in ROLES}  # admin/manager/team_lead/employee all valid

@router.patch("/user_roles/{user_id}")
async def update_role(user_id: str, payload: RoleUpdate, db: AsyncSession = Depends(get_db), cur=Depends(require_roles("admin"))):
    if payload.role not in ROLE_TONE:
        raise HTTPException(status_code=400, detail="Invalid role")
    r = (await db.execute(select(UserRole).where(UserRole.user_id == user_id))).scalars().first()
    if not r:
        r = UserRole(user_id=user_id, role=payload.role)
        db.add(r)
    else:
        r.role = payload.role
    await db.commit()
    return {"user_id": user_id, "role": r.role}
