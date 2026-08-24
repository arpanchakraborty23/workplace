import uuid
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import get_db
from app.models.user import Profile, UserRole, UserAccount
from app.schemas.auth import SignUpRequest, SignInRequest, AuthResponse, AuthUser
from app.core.security import hash_password, verify_password, create_access_token, get_current_user

router = APIRouter(prefix="/api/auth", tags=["auth"])

# Dict-driven role assignment instead of if/else
DEFAULT_ROLE: dict[str, str] = {"new_user": "user"}

@router.post("/signup", response_model=AuthResponse)
async def signup(payload: SignUpRequest, db: AsyncSession = Depends(get_db)):
    existing = await db.execute(select(UserAccount).where(UserAccount.email == payload.email))
    if existing.scalars().first():
        raise HTTPException(status_code=400, detail="Email already registered")
    user_id = str(uuid.uuid4())
    account = UserAccount(email=payload.email, password_hash=hash_password(payload.password), user_id=user_id)
    profile = Profile(user_id=user_id, full_name=payload.full_name or payload.email.split("@")[0], email=payload.email)
    role = UserRole(user_id=user_id, role=DEFAULT_ROLE["new_user"])
    # First user becomes admin (bootstrap)
    count = await db.execute(select(Profile))
    is_first = len(count.scalars().all()) == 0
    if is_first:
        role.role = "admin"
    db.add_all([account, profile, role])
    await db.commit()
    token = create_access_token(user_id, role.role)
    return AuthResponse(user=AuthUser(id=user_id, email=payload.email, full_name=profile.full_name), access_token=token, roles=[role.role])

@router.post("/signin", response_model=AuthResponse)
async def signin(payload: SignInRequest, db: AsyncSession = Depends(get_db)):
    res = await db.execute(select(UserAccount).where(UserAccount.email == payload.email))
    account = res.scalars().first()
    if not account or not verify_password(payload.password, account.password_hash):
        raise HTTPException(status_code=401, detail="Invalid credentials")
    r = await db.execute(select(UserRole.role).where(UserRole.user_id == account.user_id))
    roles = [row[0] for row in r.all()] or ["user"]
    p = await db.execute(select(Profile).where(Profile.user_id == account.user_id))
    profile = p.scalars().first()
    token = create_access_token(account.user_id, roles[0])
    return AuthResponse(user=AuthUser(id=account.user_id, email=account.email, full_name=profile.full_name if profile else None), access_token=token, roles=roles)

@router.get("/me")
async def me(user=Depends(get_current_user)):
    p = user["profile"]
    return {"user": {"id": user["user_id"], "email": p.email, "full_name": p.full_name}, "roles": user["roles"]}

@router.post("/signout")
async def signout():
    return {"ok": True}
