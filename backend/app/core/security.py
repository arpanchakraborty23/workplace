from datetime import UTC, datetime, timedelta

from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from jose import JWTError, jwt
from passlib.context import CryptContext
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.db.session import get_db

pwd_ctx = CryptContext(schemes=["pbkdf2_sha256"], deprecated="auto")
bearer = HTTPBearer(auto_error=False)

ALGO = "HS256"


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
    cred: HTTPAuthorizationCredentials | None = Depends(bearer),
    db: AsyncSession = Depends(get_db),
):
    if not cred or not cred.credentials:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Not authenticated")
    payload = decode_token(cred.credentials)
    if not payload or "sub" not in payload:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid token")
    user_id: str = payload["sub"]

    # Lazy import to avoid circular
    from sqlalchemy import select

    from app.models.user import Profile, UserRole

    res = await db.execute(select(Profile).where(Profile.user_id == user_id))
    profile = res.scalars().first()
    if not profile:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Profile not found")
    r = await db.execute(select(UserRole.role).where(UserRole.user_id == user_id))
    roles = [row[0] for row in r.all()]
    # Primary role by hierarchy: admin > manager > team_lead > employee
    primary = next(
        (rl for rl in ("admin", "manager", "team_lead", "employee") if rl in roles), "user"
    )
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
