import random
import string
import uuid
from datetime import date

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, EmailStr
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.roles import ROLES, normalize_role
from app.core.security import create_access_token, get_current_user, hash_password, verify_password
from app.db.session import get_db
from app.models.user import Profile, UserAccount, UserRole
from app.schemas.auth import AuthResponse, AuthUser, SignInRequest, SignUpRequest
from app.services.cache import CacheKeys, cache

router = APIRouter(prefix="/api/auth", tags=["auth"])


async def _generate_emp_no(db: AsyncSession) -> str:
    """Generate a unique employee number like EMP-A1B2."""
    while True:
        suffix = "".join(random.choices(string.ascii_uppercase + string.digits, k=4))
        emp_no = f"EMP-{suffix}"
        exists = await db.execute(select(Profile).where(Profile.emp_no == emp_no))
        if not exists.scalars().first():
            return emp_no


# Dict-driven email templates — no if/else chains
EMAIL_TEMPLATES: dict[str, dict[str, str]] = {
    "invite": {
        "subject": "You're invited to join Markom Workplace",
        "html": """<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"></head>
<body style="margin:0;padding:0;background-color:#0f172a;font-family:Arial,Helvetica,sans-serif;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#0f172a;">
<tr><td align="center" style="padding:40px 16px;">
<table role="presentation" width="480" cellpadding="0" cellspacing="0" border="0" style="max-width:480px;width:100%;background-color:#1e293b;border-radius:12px;border:1px solid #334155;overflow:hidden;">
<tr><td style="padding:32px 32px 24px;text-align:center;border-bottom:1px solid #334155;">
<img src="https://markom.co.in/logo.png" alt="Markom" width="48" height="48" style="display:inline-block;border-radius:10px;margin-bottom:16px;border:0;" />
<h1 style="margin:0;font-size:22px;font-weight:700;color:#f8fafc;">Welcome to Markom Workplace</h1>
<p style="margin:8px 0 0;font-size:14px;color:#94a3b8;">Your team workspace awaits</p>
</td></tr>
<tr><td style="padding:32px;">
<p style="margin:0 0 16px;font-size:14px;color:#cbd5e1;line-height:1.6;">Hi {name},</p>
<p style="margin:0 0 20px;font-size:14px;color:#cbd5e1;line-height:1.6;">You've been invited to join <strong style="color:#f8fafc;">Markom Workplace</strong> — your team's central hub for tasks, meetings, attendance, and collaboration.</p>
<p style="margin:0 0 8px;font-size:13px;color:#64748b;">Your temporary password:</p>
<p style="margin:0 0 20px;font-size:16px;color:#f8fafc;font-family:monospace;background:#0f172a;padding:10px 16px;border-radius:6px;display:inline-block;border:1px solid #334155;">{password}</p>
<p style="margin:0 0 8px;font-size:13px;color:#64748b;">Role: <span style="color:#3b82f6;font-weight:600;">{role}</span></p>
<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="width:100%;margin:24px 0;"><tr><td align="center">
<a href="{app_url}/auth" target="_blank" style="display:inline-block;background-color:#3b82f6;color:#ffffff;font-size:14px;font-weight:600;text-decoration:none;padding:12px 32px;border-radius:8px;">Sign In to Workplace</a>
</td></tr></table>
<p style="margin:0;font-size:13px;color:#64748b;">Or visit: <a href="{app_url}/auth" style="color:#3b82f6;text-decoration:none;">{app_url}/auth</a></p>
</td></tr>
<tr><td style="padding:24px 32px;border-top:1px solid #334155;text-align:center;">
<p style="margin:0;font-size:12px;color:#64748b;">Markom Workplace — Plan. Track. Deliver.</p>
</td></tr>
</table></td></tr></table>
</body></html>""",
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
    emp_no: str | None = None
    join_date: str | None = None
    employment_type: str | None = None
    job_title: str | None = None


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
    emp_no = await _generate_emp_no(db)
    account = UserAccount(
        email=payload.email, password_hash=hash_password(payload.password), user_id=user_id
    )
    profile = Profile(
        user_id=user_id,
        full_name=payload.full_name or payload.email.split("@")[0],
        email=payload.email,
        emp_no=emp_no,
        join_date=date.today().isoformat(),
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
    # Prime cache for new session (same as signin) — ensures first /me hits cache with correct role
    try:
        await cache.set(
            CacheKeys.user(user_id),
            {
                "roles": [role.role],
                "role": role.role,
                "profile": {
                    field: getattr(profile, field, None)
                    for field in (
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
                },
            },
            ttl=300,
        )
    except Exception:
        pass
    return AuthResponse(
        user=AuthUser(id=user_id, email=payload.email, full_name=profile.full_name),
        access_token=token,
        roles=[role.role],
    )


@router.post("/signin", response_model=AuthResponse)
async def signin(payload: SignInRequest, db: AsyncSession = Depends(get_db)):
    # Fetch account + profile first, then roles separately (avoids r[0] slicing bug on string)
    acc_res = await db.execute(select(UserAccount).where(UserAccount.email == payload.email))
    account = acc_res.scalars().first()
    if not account:
        raise HTTPException(status_code=401, detail="Invalid credentials")
    if not verify_password(payload.password, account.password_hash):
        raise HTTPException(status_code=401, detail="Invalid credentials")

    prof_res = await db.execute(select(Profile).where(Profile.user_id == account.user_id))
    profile = prof_res.scalars().first()

    # Check if user is blocked
    if profile and profile.is_blocked:
        raise HTTPException(
            status_code=403, detail="Account has been blocked. Contact your administrator."
        )

    role_res = await db.execute(select(UserRole.role).where(UserRole.user_id == account.user_id))
    role_vals = role_res.scalars().all()
    roles = [normalize_role(r) for r in role_vals if r] or ["employee"]
    token = create_access_token(account.user_id, roles[0])

    # Cache user for future requests
    await cache.set(
        CacheKeys.user(account.user_id),
        {
            "roles": roles,
            "role": roles[0],
            "profile": {
                field: getattr(profile, field, None)
                for field in (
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
            },
        },
        ttl=300,
    )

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
        "user": {
            "id": user["user_id"],
            "email": p.email,
            "full_name": p.full_name,
            "emp_no": p.emp_no,
            "job_title": p.job_title,
            "department": p.department,
            "designation": p.designation,
            "employment_type": p.employment_type,
            "join_date": p.join_date,
            "phone": p.phone,
            "avatar_url": p.avatar_url,
            "manager_id": p.manager_id,
        },
        "roles": user["roles"],
    }


@router.post("/signout")
async def signout(cur=Depends(get_current_user)):
    # Session end: delete server-side user cache so next login re-reads from DB (Option 3)
    try:
        await cache.delete(CacheKeys.user(cur["user_id"]))
        # Also clear L1
        from app.services.cache import cache as _c

        _c.clear_l1()
    except Exception:
        pass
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
    emp_no = payload.emp_no or await _generate_emp_no(db)
    account = UserAccount(
        email=payload.email, password_hash=hash_password(payload.password), user_id=user_id
    )
    profile = Profile(
        user_id=user_id,
        full_name=payload.full_name,
        email=payload.email,
        emp_no=emp_no,
        join_date=payload.join_date or date.today().isoformat(),
        employment_type=payload.employment_type,
        job_title=payload.job_title,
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
    # Session end for this user: clear cached profile/roles so next request re-reads is_blocked from DB
    try:
        await cache.delete(CacheKeys.user(payload.user_id))
        from app.services.cache import cache as _c2

        _c2.clear_l1()
    except Exception:
        pass
    action = "blocked" if payload.blocked else "unblocked"
    return {"ok": True, "user_id": payload.user_id, "action": action}
