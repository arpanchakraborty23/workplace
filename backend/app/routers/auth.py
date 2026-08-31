import uuid

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, EmailStr
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.roles import ROLES
from app.core.security import create_access_token, get_current_user, hash_password, verify_password
from app.db.session import get_db
from app.models.user import Profile, UserAccount, UserRole
from app.schemas.auth import AuthResponse, AuthUser, SignInRequest, SignUpRequest

router = APIRouter(prefix="/api/auth", tags=["auth"])

# Dict-driven email templates — no if/else chains
EMAIL_TEMPLATES: dict[str, dict[str, str]] = {
    "invite": {
        "subject": "You're invited to Markom Workplace",
        "html": '<p>Hi {name},</p><p>You\'ve been invited to join <strong>Markom Workplace</strong>. Your temporary password is <code>{password}</code>.</p><p><a href="{app_url}/auth">Sign in here</a></p><p>Role: {role}</p>',
    },
    "reset": {
        "subject": "Reset your Markom Workplace password",
        "html": '<p>Hi {name},</p><p>Your password has been reset to <code>{password}</code>. Please sign in and change it.</p><p><a href="{app_url}/auth">Sign in</a></p>',
    },
}


def _send_email(to: str, kind: str, vars: dict[str, str]) -> dict:
    """Dict-driven Resend sender — graceful fallback if no API key (dev mode)."""
    tpl = EMAIL_TEMPLATES.get(kind, EMAIL_TEMPLATES["invite"])
    subject = tpl["subject"]
    html = tpl["html"].format(**{"app_url": settings.app_url, **vars})
    if not settings.resend_api_key:
        # Dev fallback: log and return mock
        print(f"[dev email] to={to} subject={subject} html={html[:120]}")
        return {"id": "dev-mock", "to": to, "subject": subject}
    try:
        import resend

        resend.api_key = settings.resend_api_key
        resp = resend.Emails.send(
            {"from": settings.resend_from_email, "to": [to], "subject": subject, "html": html}
        )
        return {"id": getattr(resp, "id", None), "to": to, "subject": subject}
    except Exception as e:
        print(f"[email error] {e}")
        return {"error": str(e), "to": to}


class InviteRequest(BaseModel):
    email: EmailStr
    full_name: str
    password: str
    role: str = "employee"
    department: str | None = None
    designation: str | None = None
    manager_id: str | None = None


class ResetRequest(BaseModel):
    email: EmailStr
    new_password: str | None = None


# Dict-driven role assignment instead of if/else
DEFAULT_ROLE: dict[str, str] = {"new_user": "employee"}


@router.post("/signup", response_model=AuthResponse)
async def signup(payload: SignUpRequest, db: AsyncSession = Depends(get_db)):
    existing = await db.execute(select(UserAccount).where(UserAccount.email == payload.email))
    if existing.scalars().first():
        raise HTTPException(status_code=400, detail="Email already registered")
    user_id = str(uuid.uuid4())
    account = UserAccount(
        email=payload.email, password_hash=hash_password(payload.password), user_id=user_id
    )
    profile = Profile(
        user_id=user_id,
        full_name=payload.full_name or payload.email.split("@")[0],
        email=payload.email,
    )
    role = UserRole(user_id=user_id, role=DEFAULT_ROLE["new_user"])
    # First user becomes admin (bootstrap)
    count = await db.execute(select(Profile))
    is_first = len(count.scalars().all()) == 0
    if is_first:
        role.role = "admin"
    db.add_all([account, profile, role])
    await db.commit()
    token = create_access_token(user_id, role.role)
    return AuthResponse(
        user=AuthUser(id=user_id, email=payload.email, full_name=profile.full_name),
        access_token=token,
        roles=[role.role],
    )


@router.post("/signin", response_model=AuthResponse)
async def signin(payload: SignInRequest, db: AsyncSession = Depends(get_db)):
    res = await db.execute(select(UserAccount).where(UserAccount.email == payload.email))
    account = res.scalars().first()
    if not account or not verify_password(payload.password, account.password_hash):
        raise HTTPException(status_code=401, detail="Invalid credentials")
    # Check if user is blocked
    prof_check = (
        (await db.execute(select(Profile).where(Profile.user_id == account.user_id)))
        .scalars()
        .first()
    )
    if prof_check and prof_check.is_blocked:
        raise HTTPException(
            status_code=403, detail="Account has been blocked. Contact your administrator."
        )
    r = await db.execute(select(UserRole.role).where(UserRole.user_id == account.user_id))
    roles = [row[0] for row in r.all()] or ["user"]
    p = await db.execute(select(Profile).where(Profile.user_id == account.user_id))
    profile = p.scalars().first()
    token = create_access_token(account.user_id, roles[0])
    return AuthResponse(
        user=AuthUser(
            id=account.user_id,
            email=account.email,
            full_name=profile.full_name if profile else None,
        ),
        access_token=token,
        roles=roles,
    )


@router.get("/me")
async def me(user=Depends(get_current_user)):
    p = user["profile"]
    return {
        "user": {"id": user["user_id"], "email": p.email, "full_name": p.full_name},
        "roles": user["roles"],
    }


@router.post("/signout")
async def signout():
    return {"ok": True}


@router.post("/invite")
async def invite(
    payload: InviteRequest, db: AsyncSession = Depends(get_db), cur=Depends(get_current_user)
):
    # RBAC via dict check — no if/else chain
    allowed = {"admin": True, "manager": True}
    if not any(allowed.get(r) for r in cur["roles"]):
        raise HTTPException(status_code=403, detail="Only admin/manager can invite")
    if payload.role not in ROLES:
        raise HTTPException(status_code=400, detail="Invalid role")
    exists = await db.execute(select(UserAccount).where(UserAccount.email == payload.email))
    if exists.scalars().first():
        raise HTTPException(status_code=400, detail="Email already exists")
    user_id = str(uuid.uuid4())
    account = UserAccount(
        email=payload.email, password_hash=hash_password(payload.password), user_id=user_id
    )
    profile = Profile(
        user_id=user_id,
        full_name=payload.full_name,
        email=payload.email,
        department=payload.department,
        designation=payload.designation,
        manager_id=payload.manager_id,
    )
    role = UserRole(user_id=user_id, role=payload.role)
    db.add_all([account, profile, role])
    await db.commit()
    email_res = _send_email(
        payload.email,
        "invite",
        {"name": payload.full_name, "password": payload.password, "role": payload.role},
    )
    return {"user_id": user_id, "email": payload.email, "email_status": email_res}


@router.post("/reset-password")
async def reset_password(
    payload: ResetRequest, db: AsyncSession = Depends(get_db), cur=Depends(get_current_user)
):
    # Allow self or admin
    target_email = payload.email
    is_self = False
    try:
        self_email = cur["profile"].email
        is_self = self_email == target_email
    except Exception:
        pass
    is_admin = "admin" in cur["roles"]
    if not (is_self or is_admin):
        raise HTTPException(status_code=403, detail="Forbidden")
    acc = (
        (await db.execute(select(UserAccount).where(UserAccount.email == target_email)))
        .scalars()
        .first()
    )
    if not acc:
        raise HTTPException(status_code=404, detail="User not found")
    import secrets
    import string

    new_pw = payload.new_password or "".join(
        secrets.choice(string.ascii_letters + string.digits) for _ in range(10)
    )
    acc.password_hash = hash_password(new_pw)
    prof = (
        (await db.execute(select(Profile).where(Profile.user_id == acc.user_id))).scalars().first()
    )
    await db.commit()
    email_res = _send_email(
        target_email,
        "reset",
        {"name": prof.full_name if prof else target_email, "password": new_pw},
    )
    return {
        "email": target_email,
        "email_status": email_res,
        "generated": not bool(payload.new_password),
    }


class BlockUserRequest(BaseModel):
    user_id: str
    blocked: bool = True


@router.post("/block-user")
async def block_user(
    payload: BlockUserRequest, db: AsyncSession = Depends(get_db), cur=Depends(get_current_user)
):
    if "admin" not in cur["roles"]:
        raise HTTPException(status_code=403, detail="Only admin can block/unblock users")
    if payload.user_id == cur["user_id"]:
        raise HTTPException(status_code=400, detail="Cannot block yourself")
    prof = (
        (await db.execute(select(Profile).where(Profile.user_id == payload.user_id)))
        .scalars()
        .first()
    )
    if not prof:
        raise HTTPException(status_code=404, detail="User not found")
    prof.is_blocked = payload.blocked
    await db.commit()
    action = "blocked" if payload.blocked else "unblocked"
    return {"ok": True, "user_id": payload.user_id, "action": action}
