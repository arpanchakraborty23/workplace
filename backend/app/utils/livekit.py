import os
import time as _t

from fastapi import HTTPException
from livekit import api as lk_api

from app.core.config import settings


def _lk_creds() -> tuple[str, str, str]:
    return (
        settings.livekit_url or os.getenv("LIVEKIT_URL", ""),
        settings.livekit_api_key or os.getenv("LIVEKIT_API_KEY", ""),
        settings.livekit_api_secret or os.getenv("LIVEKIT_API_SECRET", ""),
    )


async def _lkapi():
    """Create a LiveKitAPI instance (new SDK >=1.2 replaces EgressClient)."""
    try:
        pass
    except ImportError:
        raise HTTPException(status_code=500, detail="livekit-api not installed")
    url, key, secret = _lk_creds()
    if not url or not key or not secret:
        raise HTTPException(status_code=500, detail="LiveKit not configured")
    return lk_api, lk_api.LiveKitAPI(url=url, api_key=key, api_secret=secret)


def _gcp_credentials_json() -> str | None:
    """Return the service-account JSON (string) used for egress GCS uploads, or
    None if no credentials file is configured. Same file the storage layer uses."""
    path = settings.google_application_credentials or os.getenv(
        "GOOGLE_APPLICATION_CREDENTIALS", ""
    )
    if not path:
        return None
    try:
        with open(path, "r", encoding="utf-8") as f:
            content = f.read().strip()
        if not content.startswith("{"):
            return None
        return content
    except Exception:
        return None


def _rate_ok(ip: str, limit: int = 10, window: int = 60) -> bool:

    now = _t.time()
    hits = [t for t in _guest_rate.get(ip, []) if now - t < window]
    if len(hits) >= limit:
        _guest_rate[ip] = hits
        return False
    hits.append(now)
    _guest_rate[ip] = hits
    return True


def _mint_token(room: str, identity: str, name: str) -> str:
    """Issue a participant JWT — shared by member + guest flows."""
    try:
        pass
    except ImportError:
        raise HTTPException(status_code=500, detail="livekit-api not installed")
    _, key, secret = _lk_creds()
    if not key or not secret:
        raise HTTPException(status_code=500, detail="LiveKit not configured")
    return (
        lk_api.AccessToken(key, secret)
        .with_identity(identity)
        .with_name(name)
        .with_grants(
            lk_api.VideoGrants(
                room_join=True,
                room=room,
                can_publish=True,
                can_subscribe=True,
                can_publish_data=True,
            )
        )
        .to_jwt()
    )


_guest_rate: dict[str, list[float]] = {}
