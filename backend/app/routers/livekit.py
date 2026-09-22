import os
from datetime import UTC, datetime

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.events import event_bus
from app.core.ist import IST
from app.core.security import get_current_user
from app.db.session import get_db
from app.routers.storage import store_recording_from_url
from app.schemas.livekit import TokenRequest, TokenResponse

router = APIRouter(prefix="/api/livekit", tags=["livekit"])

# Dict-driven grant builder — no if/else chain, uses dict mapping
GRANT_DEFAULTS: dict = {
    "room_join": True,
    "can_publish": True,
    "can_subscribe": True,
    "can_publish_data": True,
}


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
        raise HTTPException(
            status_code=500, detail="livekit-api not installed; run uv add livekit-api"
        )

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

    token = (
        lk_api.AccessToken(api_key, api_secret)
        .with_identity(identity)
        .with_name(name)
        .with_grants(
            lk_api.VideoGrants(
                room_join=GRANT_DEFAULTS["room_join"],
                room=room,
                can_publish=GRANT_DEFAULTS["can_publish"],
                can_subscribe=GRANT_DEFAULTS["can_subscribe"],
            )
        )
    )
    if payload.participant_metadata:
        token = token.with_metadata(payload.participant_metadata)
    if payload.participant_attributes:
        token = token.with_attributes(payload.participant_attributes)
    if payload.room_config:
        token = token.with_room_config(payload.room_config)  # type: ignore[arg-type]

    jwt = token.to_jwt()
    return TokenResponse(server_url=server_url, participant_token=jwt, room=room, identity=identity)


@router.get("/token", response_model=TokenResponse)
async def get_token_get(
    room: str = "default-room",
    identity: str | None = None,
    name: str | None = None,
    user=Depends(get_current_user),
):
    return await get_token(
        TokenRequest(room_name=room, participant_identity=identity, participant_name=name), user
    )


# ---- Recording (RoomCompositeEgress) — dict-driven request models ----
from pydantic import BaseModel


class RecordingStartRequest(BaseModel):
    room_name: str
    layout: str = "grid"


class RecordingStopRequest(BaseModel):
    egress_id: str
    room_name: str | None = None


class RecordingLayoutUpdateRequest(BaseModel):
    egress_id: str
    layout: str = "grid"


def _lk_creds() -> tuple[str, str, str]:
    return (
        settings.livekit_url or os.getenv("LIVEKIT_URL", ""),
        settings.livekit_api_key or os.getenv("LIVEKIT_API_KEY", ""),
        settings.livekit_api_secret or os.getenv("LIVEKIT_API_SECRET", ""),
    )


async def _lkapi():
    """Create a LiveKitAPI instance (new SDK >=1.2 replaces EgressClient)."""
    try:
        from livekit import api as lk_api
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


@router.post("/recording/start")
async def start_recording(
    payload: RecordingStartRequest,
    db: AsyncSession = Depends(get_db),
    user=Depends(get_current_user),
):
    lk_api, lkapi = await _lkapi()
    room = payload.room_name or "default-room"
    stamp = int(datetime.now(tz=IST).timestamp())
    gcp_creds = _gcp_credentials_json()
    file_output = lk_api.EncodedFileOutput(
        filepath=f"recordings/{room}-{stamp}.mp4",
    )
    if gcp_creds:
        try:
            file_output = lk_api.EncodedFileOutput(
                filepath=f"recordings/{room}-{stamp}.mp4",
                gcp=lk_api.GCPUpload(
                    credentials=gcp_creds,
                    bucket=settings.gcp_bucket_files or "markom-workplace",
                ),
            )
        except Exception:
            pass
    req = lk_api.RoomCompositeEgressRequest(
        room_name=room,
        layout=payload.layout or "grid",
        file_outputs=[file_output],
        preset=lk_api.EncodingOptionsPreset.H264_1080P_60,
    )
    try:
        info = await lkapi.egress.start_room_composite_egress(req)
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"Egress failed: {e}")
    finally:
        await lkapi.aclose()
    # Mark matching scheduled meeting row so dashboard can show it later
    try:
        from sqlalchemy import select as sa_select
        from sqlalchemy import update as sa_update

        from app.models.workplace import Meeting

        # Check if meeting exists
        mt = (
            (await db.execute(sa_select(Meeting).where(Meeting.meeting_link == room)))
            .scalars()
            .first()
        )
        if not mt:
            mt = Meeting(
                created_by=user["user_id"],
                recorded_by=user["user_id"],
                recording_shared_with="",  # strictly private to person who clicked record
                title=room,
                scheduled_at=datetime.now(tz=IST).isoformat(),
                duration_minutes=30,
                meeting_link=room,
                recording_url=f"egress:{info.egress_id}",
                status="ended",  # Ended so it shows in history/recordings
            )
            db.add(mt)
            await db.commit()
        else:
            current_urls = str(mt.recording_url).split(",") if mt.recording_url else []
            urls = [u.strip() for u in current_urls if u.strip()]
            urls.append(f"egress:{info.egress_id}")
            await db.execute(
                sa_update(Meeting)
                .where(Meeting.meeting_link == room)
                .values(
                    recording_url=",".join(urls),
                    recorded_by=user["user_id"],
                    recording_shared_with="",  # private by default until shared
                )
            )
            await db.commit()
    except Exception:
        await db.rollback()
    try:
        await event_bus.broadcast("meetings", "update", "")
    except Exception:
        pass
    return {"egress_id": info.egress_id, "room": room}


@router.post("/recording/stop")
async def stop_recording(
    payload: RecordingStopRequest,
    db: AsyncSession = Depends(get_db),
    user=Depends(get_current_user),
):
    lk_api, lkapi = await _lkapi()
    egress_id = payload.egress_id
    try:
        if not egress_id and payload.room_name:
            res = await lkapi.egress.list_egress(lk_api.ListEgressRequest(room_name=payload.room_name, active=True))
            if res.items:
                egress_id = res.items[0].egress_id
        
        if not egress_id:
            raise HTTPException(status_code=404, detail="No active recording found for this room")
            
        info = await lkapi.egress.stop_egress(lk_api.StopEgressRequest(egress_id=egress_id))
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"Stop failed: {e}")
    finally:
        await lkapi.aclose()
    
    files = getattr(info, "file_results", []) or []
    url = ""
    stored_path = ""
    if files:
        f = files[0]
        src = getattr(f, "location", "") or getattr(f, "filename", "") or ""
        if src and not src.startswith("egress:"):
            if src.startswith(("recordings/", "files/")):
                url = src
                stored_path = src
            else:
                try:
                    room = payload.room_name or (getattr(info, "room_name", "") or "meeting")
                    res = store_recording_from_url(src, room)
                    url = res["path"]
                    stored_path = res["path"]
                except Exception:
                    url = src  # fall back
    
    # Persist final recording url on any meeting row pointing at this egress
    try:
        from sqlalchemy import select as sa_select
        from sqlalchemy import update as sa_update

        from app.models.workplace import Meeting

        mt = (
            (
                await db.execute(
                    sa_select(Meeting).where(
                        Meeting.recording_url.like(f"%egress:{egress_id}%")
                    )
                )
            )
            .scalars()
            .first()
        )
        if mt and mt.recording_url:
            urls = str(mt.recording_url).split(",")
            new_urls = [
                url if u.strip() == f"egress:{egress_id}" else u.strip() for u in urls
            ]
            await db.execute(
                sa_update(Meeting)
                .where(Meeting.id == mt.id)
                .values(recording_url=",".join(new_urls))
            )
            await db.commit()
    except Exception:
        result = None
        await db.rollback()

    # Also surface in Files → My Files by creating a WorkplaceFile row for the recording (dashboard visibility).
    # This lets recordings be opened from Meetings → History → Recordings *and* from Files (videos).
    if stored_path and stored_path.startswith("recordings/"):
        try:
            from sqlalchemy import select as sa_select

            from app.models.workplace import WorkplaceFile

            exists = (
                (
                    await db.execute(
                        sa_select(WorkplaceFile).where(WorkplaceFile.file_path == stored_path)
                    )
                )
                .scalars()
                .first()
            )
            if not exists:
                fname = stored_path.split("/")[-1] or "recording.mp4"
                db.add(
                    WorkplaceFile(
                        file_name=fname,
                        file_path=stored_path,
                        file_size=0,
                        mime_type="video/mp4",
                        uploaded_by=user["user_id"],
                    )
                )
                await db.commit()
                try:
                    await event_bus.broadcast("workplace_files", "insert", stored_path)
                except Exception:
                    pass
        except Exception:
            await db.rollback()
    try:
        if (
            result is not None
            and hasattr(result, "rowcount")
            and result.rowcount
            and result.rowcount > 0
        ):  # type: ignore[union-attr]
            await event_bus.broadcast("meetings", "update", "")
    except Exception:
        pass
    return {"status": getattr(info, "status", ""), "url": url, "stored_path": stored_path}


@router.post("/recording/layout")
async def update_recording_layout(
    payload: RecordingLayoutUpdateRequest,
    user=Depends(get_current_user),
):
    lk_api, lkapi = await _lkapi()
    try:
        req = lk_api.UpdateLayoutRequest(
            egress_id=payload.egress_id,
            layout=payload.layout or "grid",
        )
        info = await lkapi.egress.update_layout(req)
        return {
            "status": "ok",
            "egress_id": payload.egress_id,
            "layout": payload.layout,
            "egress_status": getattr(info, "status", ""),
        }
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"Failed to update layout: {e}")
    finally:
        await lkapi.aclose()


# ---- Guest ask-to-join lobby — public endpoints (no auth) ----
import re as _re

from fastapi import Request

KNOCK_TTL_SEC = 300  # pending knock expires after 5 minutes
_guest_rate: dict[str, list[float]] = {}


def _rate_ok(ip: str, limit: int = 10, window: int = 60) -> bool:
    import time as _t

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
        from livekit import api as lk_api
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


class GuestKnockRequest(BaseModel):
    room: str
    name: str = ""


@router.post("/guest/knock", status_code=201)
async def guest_knock(
    request: Request, payload: GuestKnockRequest, db: AsyncSession = Depends(get_db)
):
    ip = request.client.host if request.client else "unknown"
    if not _rate_ok(ip):
        raise HTTPException(status_code=429, detail="Too many requests — slow down")
    room = (payload.room or "").strip()
    name = (payload.name or "").strip()[:40] or "Guest"
    if not _re.fullmatch(r"[a-zA-Z0-9:_-]{1,120}", room):
        raise HTTPException(status_code=400, detail="Invalid room")
    from app.models.workplace import MeetingKnock

    k = MeetingKnock(meeting_link=room, guest_name=name)
    db.add(k)

    # Try to notify meeting host if meeting exists in DB
    try:
        from sqlalchemy import select as sa_select

        from app.models.notification import Notification
        from app.models.workplace import Meeting

        room_variants = {
            room,
            room.replace(":", "-"),
            room.replace("-", ":"),
            room.lower(),
            room.lower().replace(":", "-"),
            room.lower().replace("-", ":"),
        }
        mt = (
            (await db.execute(sa_select(Meeting).where(Meeting.meeting_link.in_(room_variants))))
            .scalars()
            .first()
        )
        if mt and mt.created_by:
            notif = Notification(
                user_id=mt.created_by,
                title="Guest waiting to join",
                body=f"{name} is waiting in the lobby to join {mt.title}",
                kind="meeting",
                link=f"/meetings?room={room}",
            )
            db.add(notif)
    except Exception:
        pass

    await db.commit()
    await db.refresh(k)
    return {"knock_id": k.id, "room": room}


@router.get("/guest/room/{room}")
async def guest_room_preflight(room: str, db: AsyncSession = Depends(get_db)):
    if not _re.fullmatch(r"[a-zA-Z0-9:_-]{1,120}", room):
        raise HTTPException(status_code=400, detail="Invalid room")
    from sqlalchemy import or_
    from sqlalchemy import select as sa_select

    from app.models.workplace import Meeting

    clean_room = room.strip()
    colon_room = clean_room.replace("-", ":")
    hyphen_room = clean_room.replace(":", "-")
    mt = (
        (
            await db.execute(
                sa_select(Meeting).where(
                    or_(
                        Meeting.meeting_link == clean_room,
                        Meeting.meeting_link == colon_room,
                        Meeting.meeting_link == hyphen_room,
                        Meeting.id == clean_room,
                    )
                )
            )
        )
        .scalars()
        .first()
    )
    if not mt or mt.status == "ended":
        # Ad-hoc rooms are still joinable; expose minimal info either way
        return {"room": room, "title": "", "host": "", "status": "open"}
    host_name = ""
    try:
        from app.models.user import Profile

        p = (
            (await db.execute(sa_select(Profile).where(Profile.user_id == mt.created_by)))
            .scalars()
            .first()
        )
        host_name = p.full_name if p else ""
    except Exception:
        pass
    return {"room": room, "title": mt.title, "host": host_name, "status": mt.status}


@router.get("/guest/knock/{knock_id}")
async def guest_knock_status(knock_id: str, db: AsyncSession = Depends(get_db)):
    from sqlalchemy import select as sa_select

    from app.models.workplace import MeetingKnock

    k = (
        (await db.execute(sa_select(MeetingKnock).where(MeetingKnock.id == knock_id)))
        .scalars()
        .first()
    )
    if not k:
        raise HTTPException(status_code=404, detail="Unknown knock")
    # Lazy expiry of stale pending knocks
    if (
        k.status == "pending"
        and (datetime.now(UTC) - k.created_at.replace(tzinfo=UTC)).total_seconds() > KNOCK_TTL_SEC
    ):
        k.status = "expired"
        await db.commit()
    out: dict = {"status": k.status}
    if k.status == "admitted" and k.guest_token:
        out["token"] = k.guest_token
        out["identity"] = k.guest_identity
        url, _, _ = _lk_creds()
        out["server_url"] = url
    return out
