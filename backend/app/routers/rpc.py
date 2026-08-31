from collections.abc import Callable

from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import get_current_user
from app.db.session import get_db
from app.models.user import Profile, UserRole

router = APIRouter(prefix="/api/rpc", tags=["rpc"])


# Dict-driven RPC dispatch — no if/else chain
async def _get_team_members(db: AsyncSession):
    profiles = (await db.execute(select(Profile))).scalars().all()
    roles = {r.user_id: r.role for r in (await db.execute(select(UserRole))).scalars().all()}
    # Filter out blocked users — nobody should see them
    return [
        {
            "user_id": p.user_id,
            "full_name": p.full_name,
            "avatar_url": p.avatar_url or "",
            "job_title": p.job_title or p.designation or "",
            "role": roles.get(p.user_id, "user"),
            "blocked": bool(p.is_blocked),
        }
        for p in profiles
        if not p.is_blocked
    ]


async def _has_role(db: AsyncSession, payload: dict):
    uid = payload.get("_user_id") or payload.get("user_id")
    role = payload.get("_role") or payload.get("role")
    rows = (
        (await db.execute(select(UserRole).where(UserRole.user_id == uid, UserRole.role == role)))
        .scalars()
        .first()
    )
    return bool(rows)


RPC_MAP: dict[str, Callable] = {
    "get_team_members": _get_team_members,
    "has_role": _has_role,
}


@router.post("/{name}")
async def call_rpc(
    name: str,
    payload: dict | None = None,
    db: AsyncSession = Depends(get_db),
    user=Depends(get_current_user),
):
    fn = RPC_MAP.get(name)
    if not fn:
        return {"data": None, "error": f"Unknown RPC {name}"}
    # Dispatch via dict arity: inspect fn
    if name == "get_team_members":
        data = await fn(db)
    else:
        data = await fn(db, payload or {})
    return {"data": data, "error": None}
