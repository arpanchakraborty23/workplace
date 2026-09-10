from datetime import UTC, datetime, timedelta
from types import SimpleNamespace

from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from jose import JWTError, jwt
from passlib.context import CryptContext
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.roles import normalize_role
from app.models.user import Profile, UserRole
from app.services.cache import CacheKeys, cache
from app.services.db import get_db

pwd_ctx = CryptContext(schemes=["pbkdf2_sha256"], deprecated="auto")
bearer = HTTPBearer(auto_error=False)

ALGO = "HS256"
PROFILE_CACHE_FIELDS = (
    "user_id",
    "email",
    "full_name",
    "emp_no",
    "job_title",
    "department",
    "designation",
    "employment_type",
    "join_date",
    "phone",
    "avatar_url",
    "manager_id",
    "is_blocked",
)


def hash_password(pw: str) -> str:
    return pwd_ctx.hash(pw)


def verify_password(plain: str, hashed: str) -> bool:
    return pwd_ctx.verify(plain, hashed)


def create_access_token(sub: str, role: str = "user") -> str:
    exp = datetime.now(UTC) + timedelta(seconds=settings.jwt_expiry)
    return jwt.encode({"sub": sub, "role": role, "exp": exp}, settings.jwt_secret, algorithm=ALGO)


def decode_token(token: str) -> dict | None:
    try:
        return jwt.decode(token, settings.jwt_secret, algorithms=[ALGO])
    except JWTError:
        return None


async def get_current_user(
    request: Request,
    cred: HTTPAuthorizationCredentials | None = Depends(bearer),
    db: AsyncSession = Depends(get_db),
):
    token = cred.credentials if (cred and cred.credentials) else request.query_params.get("token")
    if not token:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Not authenticated")
    payload = decode_token(token)
    if not payload or "sub" not in payload:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid token")
    user_id: str = payload["sub"]

    # Cache-aside: check cache first
    cache_key = CacheKeys.user(user_id)
    cached = await cache.get(cache_key)
    if cached and isinstance(cached, dict):
        cached_profile = cached.get("profile")
        if isinstance(cached_profile, dict):
            cached_profile_obj = SimpleNamespace(**cached_profile)
            return {
                "user_id": user_id,
                "profile": cached_profile_obj,
                "roles": [normalize_role(role) for role in cached.get("roles", [])],
                "role": normalize_role(cached.get("role")),
                "payload": payload,
            }

    # Cache miss — fetch profile + all roles separately (correctly handles multi-role)
    prof_res = await db.execute(select(Profile).where(Profile.user_id == user_id))
    profile = prof_res.scalars().first()
    if not profile:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Profile not found")

    role_res = await db.execute(select(UserRole.role).where(UserRole.user_id == user_id))
    role_vals = role_res.scalars().all()
    roles = [normalize_role(r) for r in role_vals if r]
    primary = next(
        (rl for rl in ("admin", "manager", "team_lead", "employee") if rl in roles), "employee"
    )

    # Cache for 5 minutes
    await cache.set(
        cache_key,
        {
            "roles": roles or ["employee"],
            "role": primary,
            "profile": {field: getattr(profile, field, None) for field in PROFILE_CACHE_FIELDS},
        },
        ttl=300,
    )
    roles = roles or ["employee"]

    return {
        "user_id": user_id,
        "profile": profile,
        "roles": roles,
        "role": primary,
        "payload": payload,
    }


def require_roles(*allowed: str):
    async def _checker(user=Depends(get_current_user)):
        if not any(r in allowed for r in user["roles"]):
            raise HTTPException(status_code=403, detail="Forbidden: insufficient role")
        return user

    return _checker
