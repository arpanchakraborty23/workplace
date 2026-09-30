import contextlib
import json
import secrets
import string
import uuid
from datetime import date

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.roles import ROLES, normalize_role
from app.core.security import create_access_token, get_current_user, hash_password, verify_password
from app.db.session import get_db
from app.models.audit import AuditLog
from app.models.user import Profile, UserAccount, UserRole
from app.schemas.auth import (
    AuthResponse,
    AuthUser,
    BlockUserRequest,
    InviteRequest,
    ResetRequest,
    SignInRequest,
    SignUpRequest,
)
from app.services.cache import CacheKeys, cache
from app.services.cache import cache as _c
from app.services.cache import cache as _c2
from app.utils.auth import _generate_emp_no, _send_email

router = APIRouter(prefix="/api/auth", tags=["auth"])


# Dict-driven email templates — no if/else chains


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
    with contextlib.suppress(Exception):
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
    return AuthResponse(
        user=AuthUser(id=user_id, email=payload.email, full_name=profile.full_name),
        access_token=token,
        roles=[role.role],
    )


@router.post("/signin", response_model=AuthResponse)
async def signin(payload: SignInRequest, request: Request, db: AsyncSession = Depends(get_db)):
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

    # Login audit with device + IP (location attaches later via /api/devices).
    try:
        fwd = request.headers.get("x-forwarded-for")
        ip = (
            fwd.split(",")[0].strip()[:64]
            if fwd
            else (request.client.host if request.client else None)
        )
        ua = (request.headers.get("user-agent") or "")[:255] or None
        db.add(
            AuditLog(
                user_id=account.user_id,
                user_email=account.email,
                user_name=profile.full_name if profile else None,
                action="signin",
                entity_type="auth",
                entity_id=None,
                details=json.dumps({"device_id": request.headers.get("x-device-id")}),
                ip_address=ip,
                device=ua,
                location=None,
            )
        )
        await db.commit()
    except Exception:
        await db.rollback()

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

        _c2.clear_l1()
    except Exception:
        pass
    action = "blocked" if payload.blocked else "unblocked"
    return {"ok": True, "user_id": payload.user_id, "action": action}
