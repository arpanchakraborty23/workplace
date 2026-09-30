"""Device sessions + location tracking API.

Prefix: /api/devices
- POST   /register            upsert this browser/device (no consent needed)
- PATCH  /current/location    update live location (consent required)
- GET    /me                  my devices, newest first (is_current flagged)
- GET    /consent             my location-tracking opt-in state
- PUT    /consent             opt in/out; opting out clears stored location
- GET    /all                 admin/manager: all employee devices (oversight)
- POST   /{device_id}/revoke  deactivate own device (or any, if admin)
"""

import json

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy import desc, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.ist import now_ist
from app.core.security import get_current_user, require_roles
from app.db.session import get_db
from app.models.audit import AuditLog
from app.models.device import DeviceSession
from app.models.user_settings import UserSettings
from app.schemas.devices import (
    ConsentResponse,
    ConsentUpdate,
    DeviceRegister,
    DeviceResponse,
    LocationUpdate,
)

router = APIRouter(prefix="/api/devices", tags=["devices"])

CONSENT_KEY = "location_tracking_enabled"


def _client_ip(request: Request) -> str | None:
    try:
        fwd = request.headers.get("x-forwarded-for")
        if fwd:
            return fwd.split(",")[0].strip()[:64]
        if request.client:
            return request.client.host[:64]
    except Exception:
        pass
    return None


def _to_resp(row: DeviceSession, current_device_id: str | None = None) -> dict:
    return {
        "id": row.id,
        "user_id": row.user_id,
        "device_id": row.device_id,
        "device_name": row.device_name,
        "platform": row.platform,
        "user_agent": (row.user_agent[:160] if row.user_agent else None),
        "ip_address": row.ip_address,
        "latitude": row.latitude,
        "longitude": row.longitude,
        "accuracy_m": row.accuracy_m,
        "location_label": row.location_label,
        "location_updated_at": row.location_updated_at,
        "is_active": row.is_active,
        "is_current": bool(current_device_id and row.device_id == current_device_id),
        "last_seen": row.last_seen,
        "created_at": row.created_at,
    }


async def _get_consent(db: AsyncSession, user_id: str) -> bool:
    row = (
        (await db.execute(select(UserSettings).where(UserSettings.user_id == user_id)))
        .scalars()
        .first()
    )
    if not row or not row.preferences:
        return False
    try:
        prefs = json.loads(row.preferences)
        return bool(prefs.get(CONSENT_KEY, False))
    except Exception:
        return False


@router.get("/consent", response_model=ConsentResponse)
async def get_consent(db: AsyncSession = Depends(get_db), user=Depends(get_current_user)):
    return {"enabled": await _get_consent(db, user["user_id"])}


@router.put("/consent", response_model=ConsentResponse)
async def set_consent(
    payload: ConsentUpdate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    user=Depends(get_current_user),
):
    uid = user["user_id"]
    row = (
        (await db.execute(select(UserSettings).where(UserSettings.user_id == uid)))
        .scalars()
        .first()
    )
    if not row:
        row = UserSettings(user_id=uid, data_saver=False, preferences=None)
        db.add(row)
        await db.flush()
    prefs: dict = {}
    if row.preferences:
        try:
            prefs = json.loads(row.preferences)
        except Exception:
            prefs = {}
    prefs[CONSENT_KEY] = bool(payload.enabled)
    row.preferences = json.dumps(prefs)
    row.updated_at = now_ist()

    # Opting out clears stored coordinates on all own devices (privacy).
    if not payload.enabled:
        own = (
            (await db.execute(select(DeviceSession).where(DeviceSession.user_id == uid)))
            .scalars()
            .all()
        )
        for d in own:
            d.latitude = None
            d.longitude = None
            d.accuracy_m = None
            d.location_label = None
            d.location_updated_at = None

    profile = user.get("profile")
    db.add(
        AuditLog(
            user_id=uid,
            user_email=getattr(profile, "email", None),
            user_name=getattr(profile, "full_name", None),
            action="location_consent_opt_in" if payload.enabled else "location_consent_opt_out",
            entity_type="device",
            entity_id=None,
            details=json.dumps({"enabled": bool(payload.enabled)}),
            ip_address=_client_ip(request),
            device=(request.headers.get("user-agent") or "")[:255] or None,
            location=None,
        )
    )
    await db.commit()
    return {"enabled": bool(payload.enabled)}


@router.post("/register", response_model=DeviceResponse)
async def register_device(
    payload: DeviceRegister,
    request: Request,
    db: AsyncSession = Depends(get_db),
    user=Depends(get_current_user),
):
    uid = user["user_id"]
    ip = _client_ip(request)
    ua = (payload.user_agent or request.headers.get("user-agent") or "")[:512] or None
    existing = (
        (
            await db.execute(
                select(DeviceSession).where(
                    DeviceSession.user_id == uid, DeviceSession.device_id == payload.device_id
                )
            )
        )
        .scalars()
        .first()
    )
    now = now_ist()
    if existing:
        existing.device_name = payload.device_name or existing.device_name
        existing.platform = payload.platform or existing.platform
        existing.user_agent = ua or existing.user_agent
        existing.ip_address = ip or existing.ip_address
        existing.is_active = True
        existing.last_seen = now
        await db.commit()
        await db.refresh(existing)
        return _to_resp(existing, payload.device_id)

    row = DeviceSession(
        user_id=uid,
        device_id=payload.device_id,
        device_name=payload.device_name,
        platform=payload.platform,
        user_agent=ua,
        ip_address=ip,
        is_active=True,
        last_seen=now,
    )
    db.add(row)
    profile = user.get("profile")
    db.add(
        AuditLog(
            user_id=uid,
            user_email=getattr(profile, "email", None),
            user_name=getattr(profile, "full_name", None),
            action="signin",
            entity_type="device",
            entity_id=payload.device_id,
            details=json.dumps({"device_name": payload.device_name, "platform": payload.platform}),
            ip_address=ip,
            device=(ua or "")[:255] or None,
            location=None,
        )
    )
    await db.commit()
    await db.refresh(row)
    return _to_resp(row, payload.device_id)


@router.patch("/current/location", response_model=DeviceResponse)
async def update_location(
    payload: LocationUpdate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    user=Depends(get_current_user),
):
    uid = user["user_id"]
    if not await _get_consent(db, uid):
        raise HTTPException(
            status_code=403,
            detail="Location tracking is off. Enable it in Settings > Personalization first.",
        )
    # Prefer explicit header; fall back to most-recent active device.
    device_id = request.headers.get("x-device-id")
    row: DeviceSession | None = None
    if device_id:
        row = (
            (
                await db.execute(
                    select(DeviceSession).where(
                        DeviceSession.user_id == uid, DeviceSession.device_id == device_id
                    )
                )
            )
            .scalars()
            .first()
        )
    if not row:
        row = (
            (
                await db.execute(
                    select(DeviceSession)
                    .where(DeviceSession.user_id == uid, DeviceSession.is_active == True)  # noqa: E712
                    .order_by(desc(DeviceSession.last_seen))
                )
            )
            .scalars()
            .first()
        )
    if not row:
        raise HTTPException(status_code=404, detail="No registered device. Register first.")
    now = now_ist()
    row.latitude = payload.latitude
    row.longitude = payload.longitude
    row.accuracy_m = payload.accuracy_m
    row.location_label = payload.location_label
    row.location_updated_at = now
    row.last_seen = now
    row.ip_address = _client_ip(request) or row.ip_address
    await db.commit()
    await db.refresh(row)
    return _to_resp(row, row.device_id)


@router.get("/me", response_model=list[DeviceResponse])
async def my_devices(
    request: Request,
    include_inactive: bool = Query(False),
    db: AsyncSession = Depends(get_db),
    user=Depends(get_current_user),
):
    uid = user["user_id"]
    stmt = (
        select(DeviceSession)
        .where(DeviceSession.user_id == uid)
        .order_by(desc(DeviceSession.last_seen))
        .limit(50)
    )
    if not include_inactive:
        stmt = stmt.where(DeviceSession.is_active == True)  # noqa: E712
    rows = (await db.execute(stmt)).scalars().all()
    current = request.headers.get("x-device-id")
    return [_to_resp(r, current) for r in rows]


@router.get("/all", response_model=list[DeviceResponse])
async def all_devices(
    user_id: str | None = Query(None),
    limit: int = Query(100, ge=1, le=300),
    db: AsyncSession = Depends(get_db),
    cur=Depends(require_roles("admin", "manager", "hr")),
):
    stmt = select(DeviceSession).order_by(desc(DeviceSession.last_seen)).limit(limit)
    if user_id:
        stmt = stmt.where(DeviceSession.user_id == user_id)
    rows = (await db.execute(stmt)).scalars().all()
    # Attach names for admin oversight (single extra query per batch is fine at this scale).
    from app.models.user import Profile

    profiles = (
        (await db.execute(select(Profile).where(Profile.user_id.in_([r.user_id for r in rows]))))
        .scalars()
        .all()
        if rows
        else []
    )
    by_user = {p.user_id: p for p in profiles}
    out = []
    for r in rows:
        d = _to_resp(r)
        p = by_user.get(r.user_id)
        d["user_email"] = getattr(p, "email", None) if p else None
        d["user_name"] = getattr(p, "full_name", None) if p else None
        out.append(d)
    return out


@router.post("/{device_id}/revoke")
async def revoke_device(
    device_id: str,
    db: AsyncSession = Depends(get_db),
    user=Depends(get_current_user),
):
    uid = user["user_id"]
    is_admin = "admin" in user.get("roles", [])
    stmt = select(DeviceSession).where(DeviceSession.device_id == device_id)
    if not is_admin:
        stmt = stmt.where(DeviceSession.user_id == uid)
    row = (await db.execute(stmt)).scalars().first()
    if not row:
        raise HTTPException(status_code=404, detail="Device not found")
    row.is_active = False
    row.last_seen = now_ist()
    await db.commit()
    return {"ok": True, "device_id": device_id}
