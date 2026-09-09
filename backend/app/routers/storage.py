import mimetypes
import os
import uuid
from pathlib import Path
from urllib.parse import quote

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile
from fastapi.responses import Response

from app.core.config import settings
from app.core.security import get_current_user
from app.services.cache import cache

router = APIRouter(prefix="/api/storage", tags=["storage"])

# Dict-driven bucket config — no if/else. Multiple bucket keys map to the same
# physical GCS bucket; a per-key path prefix keeps namespaces separate.
BUCKET_MAP: dict[str, str] = {
    "avatars": settings.gcp_bucket_avatars,
    "workplace-files": settings.gcp_bucket_files,
    "workplace_files": settings.gcp_bucket_files,
    "recordings": settings.gcp_bucket_files,
}

PREFIX_MAP: dict[str, str] = {
    "avatars": "avatars",
    "workplace-files": "files",
    "workplace_files": "files",
    "recordings": "recordings",
}

LOCAL_FALLBACK = Path(__file__).resolve().parents[2] / "uploads"


_gcs_client_cache: dict = {}


def _get_gcs_bucket(bucket_key: str):
    bucket_name = BUCKET_MAP.get(bucket_key)
    if not bucket_name:
        raise HTTPException(status_code=404, detail=f"Unknown bucket {bucket_key}")

    credentials_path = settings.google_application_credentials or os.getenv(
        "GOOGLE_APPLICATION_CREDENTIALS", ""
    )
    if credentials_path and not Path(credentials_path).is_file():
        alt_p = Path(__file__).resolve().parents[2] / credentials_path
        if alt_p.is_file():
            credentials_path = str(alt_p)

    has_creds = bool(credentials_path and Path(credentials_path).is_file())
    if not has_creds and "GOOGLE_APPLICATION_CREDENTIALS" in os.environ:
        # Clean invalid env var so Google Cloud client libraries can use ADC (e.g. on Cloud Run)
        del os.environ["GOOGLE_APPLICATION_CREDENTIALS"]

    has_project = bool(settings.gcp_project_id)
    if not has_creds and not has_project and not os.getenv("K_SERVICE"):
        LOCAL_FALLBACK.mkdir(parents=True, exist_ok=True)
        return LOCAL_FALLBACK, bucket_name, "local"

    # Cached client per bucket
    cache_key = bucket_name
    if cache_key in _gcs_client_cache:
        return _gcs_client_cache[cache_key], bucket_name, "gcs"
    try:
        from google.cloud import storage

        client_kwargs = {"project": settings.gcp_project_id or None}
        if has_creds:
            from google.oauth2 import service_account

            client_kwargs["credentials"] = service_account.Credentials.from_service_account_file(
                credentials_path
            )
        client = storage.Client(**client_kwargs)
        bucket = client.bucket(bucket_name)
        _gcs_client_cache[cache_key] = bucket
        return bucket, bucket_name, "gcs"
    except Exception as exc:
        import logging

        logging.warning("GCS client initialization failed: %s. Falling back to local.", exc)
        LOCAL_FALLBACK.mkdir(parents=True, exist_ok=True)
        return LOCAL_FALLBACK, bucket_name, "local"


def _prefix(bucket_key: str) -> str:
    return PREFIX_MAP.get(bucket_key, "files")


def build_content_proxy_url(bucket: str, path: str) -> str:
    return f"/api/storage/{bucket}/content?path={quote(path, safe='')}"


@router.post("/{bucket}/upload")
async def upload(
    bucket: str,
    file: UploadFile = File(...),
    path: str | None = Form(None),
    user=Depends(get_current_user),
):
    backend, _, mode = _get_gcs_bucket(bucket)
    prefix = _prefix(bucket)
    dest_path = path or f"{user['user_id']}/{uuid.uuid4().hex}-{file.filename}"
    # Namespace within the shared bucket so avatars and files stay separate
    if not dest_path.startswith(prefix + "/"):
        dest_path = f"{prefix}/{dest_path}"
    data = await file.read()
    # Detect content-type from filename (more reliable than browser-reported type)
    content_type = (
        mimetypes.guess_type(file.filename or "")[0]
        or file.content_type
        or "application/octet-stream"
    )
    if mode == "gcs":
        try:
            blob = backend.blob(dest_path)
            blob.upload_from_string(data, content_type=content_type)
        except Exception as exc:
            raise HTTPException(
                status_code=502,
                detail=(
                    "Cloud Storage upload failed. Verify the bucket exists and the "
                    f"Cloud Run service account can write objects: {exc}"
                ),
            ) from exc
    else:
        p = Path(backend) / dest_path
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(data)
    # Temp store in Redis with TTL 2h — for fast preview/list before DB, auto-expire or removed when done
    try:
        await cache.set(
            f"temp:file:{dest_path}",
            {
                "file_name": file.filename,
                "size": len(data),
                "uploaded_by": user["user_id"],
                "bucket": bucket,
            },
            ttl=7200,
        )
    except Exception:
        pass
    return {"path": dest_path, "fullPath": dest_path}


@router.get("/{bucket}/signed-url")
async def signed_url(bucket: str, path: str, expires: int = 60, user=Depends(get_current_user)):
    # Temp store check: signed URL cached in Redis with TTL=expires, auto-remove when done (expired)
    cache_key = f"signed:{bucket}:{path}:{expires}"
    try:
        cached = await cache.get(cache_key)
        if cached:
            return cached
    except Exception:
        pass
    backend, _bucket_name, mode = _get_gcs_bucket(bucket)
    prefix = _prefix(bucket)
    full_path = path if path.startswith(prefix + "/") else f"{prefix}/{path}"
    if mode == "gcs":
        from datetime import timedelta

        from google.cloud import storage  # noqa

        blob = backend.blob(full_path)
        try:
            if not blob.exists() and backend.blob(path).exists():
                blob = backend.blob(path)
            # expires is seconds from now — must be timedelta, int is treated as absolute timestamp (1970)
            url = blob.generate_signed_url(expiration=timedelta(seconds=expires), method="GET")
            result = {"signedUrl": url, "publicUrl": url}
            try:
                await cache.set(cache_key, result, ttl=expires)
            except Exception:
                pass
            return result
        except Exception as exc:
            proxy_url = build_content_proxy_url(bucket, path)
            result = {
                "signedUrl": proxy_url,
                "publicUrl": proxy_url,
                "fallback": True,
                "reason": str(exc),
            }
            try:
                await cache.set(cache_key, result, ttl=60)
            except Exception:
                pass
            return result
    else:
        # Local fallback: ensure prefix so DB paths without prefix still resolve (fix for old records)
        normalized = path if path.startswith(prefix + "/") else f"{prefix}/{path}"
        result = {"signedUrl": f"/media/{normalized}", "publicUrl": f"/media/{normalized}"}
        try:
            await cache.set(cache_key, result, ttl=expires)
        except Exception:
            pass
        return result


@router.get("/{bucket}/content")
async def get_content(
    bucket: str,
    path: str,
    as_text: bool = False,
    token: str | None = Query(None),
    user=Depends(get_current_user),
):
    """Proxy file content to avoid CORS issues with GCS signed URLs."""
    backend, _, mode = _get_gcs_bucket(bucket)
    prefix = _prefix(bucket)
    full_path = path if path.startswith(prefix + "/") else f"{prefix}/{path}"
    if mode == "gcs":
        blob = backend.blob(full_path)
        if not blob.exists():
            alt_blob = backend.blob(path)
            if alt_blob.exists():
                blob = alt_blob
                full_path = path
            else:
                raise HTTPException(status_code=404, detail="File not found")
        data = blob.download_as_bytes()
    else:
        p = Path(backend) / full_path
        if not p.exists():
            p2 = Path(backend) / path
            if p2.exists():
                p = p2
                full_path = path
            else:
                raise HTTPException(status_code=404, detail="File not found")
        data = p.read_bytes()
    if as_text:
        return Response(content=data, media_type="text/plain; charset=utf-8")
    # Guess mime for proper preview of images / pdf / video / docx / xlsx / pptx
    mt = mimetypes.guess_type(full_path)[0] or mimetypes.guess_type(path)[0]
    if not mt:
        low = full_path.lower()
        if low.endswith(".docx"):
            mt = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        elif low.endswith(".xlsx"):
            mt = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        elif low.endswith(".pptx"):
            mt = "application/vnd.openxmlformats-officedocument.presentationml.presentation"
        elif low.endswith(".pdf"):
            mt = "application/pdf"
        elif low.endswith((".mp4", ".m4v")):
            mt = "video/mp4"
        elif low.endswith(".webm"):
            mt = "video/webm"
        elif low.endswith((".png", ".jpg", ".jpeg", ".webp", ".svg", ".gif")):
            mt = f"image/{low.split('.')[-1].replace('jpg', 'jpeg')}"
        else:
            mt = "application/octet-stream"
    headers = {"Content-Disposition": f'inline; filename="{Path(full_path).name}"'}
    return Response(content=data, media_type=mt, headers=headers)


@router.delete("/{bucket}")
async def remove(bucket: str, paths: list[str] = Query(...), user=Depends(get_current_user)):
    backend, _, mode = _get_gcs_bucket(bucket)
    for p in paths:
        if mode == "gcs":
            try:
                backend.blob(p).delete()
            except Exception:
                pass
        else:
            fp = Path(backend) / p
            if fp.exists():
                fp.unlink()
            # also try with prefix fallback
            prefix = _prefix(bucket)
            if not p.startswith(prefix + "/"):
                fp2 = Path(backend) / f"{prefix}/{p}"
                if fp2.exists():
                    fp2.unlink()
        # TTL remove: delete temp Redis keys when done
        try:
            await cache.delete(f"temp:file:{p}")
            prefix = _prefix(bucket)
            normalized = p if p.startswith(prefix + "/") else f"{prefix}/{p}"
            await cache.delete(f"temp:file:{normalized}")
            await cache.delete(f"signed:{bucket}:{p}:60")
            await cache.delete(f"signed:{bucket}:{p}:3600")
            await cache.delete(f"signed:{bucket}:{normalized}:60")
            await cache.delete(f"signed:{bucket}:{normalized}:3600")
        except Exception:
            pass
    return {"ok": True}


# ---- Meeting-recordings: land in the single shared bucket (recordings/...) ----
import urllib.request as _urllib


def store_recording_from_url(src_url: str, room: str) -> dict:
    """Download a finished egress recording and persist it into the shared bucket
    (or local fallback dir) under recordings/, mirroring other workplace files.

    Returns {path, mode, kind, size}. The caller stores the object path in the
    meeting row; the frontend resolves it to a signed/media URL exactly like
    avatars and files."""
    import ssl as _ssl

    backend, _, mode = _get_gcs_bucket("recordings")
    stamp = int(uuid.uuid4().hex[:8], 16)
    from datetime import datetime as _dt

    safe_room = "".join(c if c.isalnum() or c in "-_" else "_" for c in room) or "meeting"
    dest = f"recordings/{safe_room}-{_dt.now().strftime('%Y%m%d-%H%M%S')}-{stamp}.mp4"
    ctx = _ssl.create_default_context()
    data = _urllib.urlopen(src_url, context=ctx, timeout=300).read()
    if mode == "gcs":
        blob = backend.blob(dest)
        blob.upload_from_string(data, content_type="video/mp4")
    else:
        p = Path(backend) / dest
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(data)
    return {"path": dest, "mode": mode, "size": len(data)}
