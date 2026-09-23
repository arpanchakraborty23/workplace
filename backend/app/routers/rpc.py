from collections.abc import Callable

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import get_current_user
from app.db.session import get_db
from app.utils.rpc import _get_team_members, _has_role

router = APIRouter(prefix="/api/rpc", tags=["rpc"])


# Dict-driven RPC dispatch — no if/else chain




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
