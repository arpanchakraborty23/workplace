"""
User Settings API — service-isolated CRUD for per-user preferences.

Prefix: /api/settings  (also mounted as /api/me for convenience via alias)
Designed for future extraction: no imports from meetings/livekit/projects,
only `get_current_user` + `UserSettings` model.

Endpoints:
  GET  /api/settings/me       -> current user's settings (creates default if missing)
  PATCH /api/settings/me       -> upsert data_saver / preferences
  GET  /api/settings/{user_id} (admin only) -> inspect any user's settings
"""

import json
from datetime import datetime

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import get_current_user, require_roles
from app.db.session import get_db
from app.models.user_settings import UserSettings

router = APIRouter(prefix="/api/settings", tags=["user-settings"])


class SettingsResponse(BaseModel):
    user_id: str
    data_saver: bool
    preferences: dict | None = None
    updated_at: datetime | None = None


class SettingsPatch(BaseModel):
    data_saver: bool | None = None
    preferences: dict | None = None


def _row_to_resp(row: UserSettings) -> dict:
    prefs = None
    if row.preferences:
        try:
            prefs = json.loads(row.preferences)
        except Exception:
            prefs = None
    return {
        "user_id": row.user_id,
        "data_saver": bool(row.data_saver),
        "preferences": prefs,
        "updated_at": row.updated_at,
    }


@router.get("/me", response_model=SettingsResponse)
async def get_my_settings(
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
        # Return default without persisting — do not spam DB on reads
        return {"user_id": uid, "data_saver": False, "preferences": None, "updated_at": None}
    return _row_to_resp(row)


@router.patch("/me", response_model=SettingsResponse)
async def patch_my_settings(
    payload: SettingsPatch,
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

    if payload.data_saver is not None:
        row.data_saver = bool(payload.data_saver)
    if payload.preferences is not None:
        # Merge with existing preferences (shallow)
        existing = {}
        if row.preferences:
            try:
                existing = json.loads(row.preferences)
            except Exception:
                existing = {}
        # If payload preferences is empty dict, means clear
        if payload.preferences == {}:
            row.preferences = None
        else:
            merged = {**existing, **payload.preferences}
            # Remove None values to keep payload lean
            merged = {k: v for k, v in merged.items() if v is not None}
            row.preferences = json.dumps(merged) if merged else None

    await db.commit()
    await db.refresh(row)
    return _row_to_resp(row)


@router.get("/{user_id}", response_model=SettingsResponse)
async def get_user_settings(
    user_id: str,
    db: AsyncSession = Depends(get_db),
    cur=Depends(require_roles("admin")),
):
    row = (
        (await db.execute(select(UserSettings).where(UserSettings.user_id == user_id)))
        .scalars()
        .first()
    )
    if not row:
        return {"user_id": user_id, "data_saver": False, "preferences": None, "updated_at": None}
    return _row_to_resp(row)
