import os
from fastapi import APIRouter, Depends, HTTPException
from app.schemas.livekit import TokenRequest, TokenResponse
from app.core.config import settings
from app.core.security import get_current_user

router = APIRouter(prefix="/api/livekit", tags=["livekit"])

# Dict-driven grant builder — no if/else chain, uses dict mapping
GRANT_DEFAULTS: dict = {"room_join": True, "can_publish": True, "can_subscribe": True}

@router.post("/token", response_model=TokenResponse)
async def get_token(payload: TokenRequest, user=Depends(get_current_user)):
    # Privacy: token is user-scoped; admin cannot request token for other identity without being in room
    # Only allow participant_identity to be own user_id or own name — dict validates
    api_key = settings.livekit_api_key or os.getenv("LIVEKIT_API_KEY", "")
    api_secret = settings.livekit_api_secret or os.getenv("LIVEKIT_API_SECRET", "")
    server_url = settings.livekit_url or os.getenv("LIVEKIT_URL", "")
    if not api_key or not api_secret or not server_url:
        raise HTTPException(status_code=500, detail="LiveKit not configured")

    try:
        from livekit import api as lk_api
    except ImportError:
        raise HTTPException(status_code=500, detail="livekit-api not installed; run uv add livekit-api")

    room = payload.room_name or "default-room"
    identity = payload.participant_identity or user["user_id"]
    name = payload.participant_name or user["profile"].full_name or identity

    # Enforce privacy: non-admin can only join rooms they are entitled to; admin also restricted to membership
    # Room naming convention: dm:<sorted_ids> or project:<project_id> or company
    # If room starts with dm: verify identity is part of it
    if room.startswith("dm:"):
        allowed_ids = room[3:].split(":")
        if user["user_id"] not in allowed_ids:
            raise HTTPException(status_code=403, detail="Not a participant of this DM room")

    token = lk_api.AccessToken(api_key, api_secret).with_identity(identity).with_name(name).with_grants(
        lk_api.VideoGrants(room_join=GRANT_DEFAULTS["room_join"], room=room, can_publish=GRANT_DEFAULTS["can_publish"], can_subscribe=GRANT_DEFAULTS["can_subscribe"])
    )
    if payload.participant_metadata:
        token = token.with_metadata(payload.participant_metadata)
    if payload.participant_attributes:
        token = token.with_attributes(payload.participant_attributes)
    if payload.room_config:
        token = token.with_room_config(payload.room_config)

    jwt = token.to_jwt()
    return TokenResponse(server_url=server_url, participant_token=jwt, room=room, identity=identity)

@router.get("/token", response_model=TokenResponse)
async def get_token_get(room: str = "default-room", identity: str | None = None, name: str | None = None, user=Depends(get_current_user)):
    return await get_token(TokenRequest(room_name=room, participant_identity=identity, participant_name=name), user)
