import os
import uuid
from pathlib import Path
from urllib.parse import quote

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile
from fastapi.responses import Response

from app.core.config import settings
from app.core.security import get_current_user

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


def _get_gcs_bucket(bucket_key: str):
    bucket_name = BUCKET_MAP.get(bucket_key)
    if not bucket_name:
        raise HTTPException(status_code=404, detail=f"Unknown bucket {bucket_key}")
    # Cloud Run uses Application Default Credentials from its attached service
    # account. A credentials file is only needed for local development.
    try:
        from google.cloud import storage

        credentials_path = settings.google_application_credentials or os.getenv(
            "GOOGLE_APPLICATION_CREDENTIALS", ""
        )
        client_kwargs = {"project": settings.gcp_project_id or None}
        if credentials_path and Path(credentials_path).is_file():
            from google.oauth2 import service_account

            client_kwargs["credentials"] = service_account.Credentials.from_service_account_file(
                credentials_path
            )
        client = storage.Client(**client_kwargs)
        return client.bucket(bucket_name), bucket_name, "gcs"
    except Exception as exc:
        # Cloud Run's filesystem is ephemeral; never report a durable upload
        # when GCS authentication is unavailable there.
        if os.getenv("K_SERVICE"):
            raise HTTPException(
                status_code=503,
                detail=(
                    "Cloud Storage is unavailable. Verify GCP_BUCKET_FILES and that "
                    "the Cloud Run service account has storage.objectAdmin permission. "
                    f"Cause: {exc}"
                ),
            ) from exc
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
    if mode == "gcs":
        try:
            blob = backend.blob(dest_path)
            blob.upload_from_string(
                data, content_type=file.content_type or "application/octet-stream"
            )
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
    return {"path": dest_path, "fullPath": dest_path}


@router.get("/{bucket}/signed-url")
async def signed_url(bucket: str, path: str, expires: int = 60, user=Depends(get_current_user)):
    backend, _bucket_name, mode = _get_gcs_bucket(bucket)
    if mode == "gcs":
        from google.cloud import storage  # noqa

        blob = backend.blob(path)
        try:
            url = blob.generate_signed_url(expiration=expires, method="GET")
            return {"signedUrl": url, "publicUrl": url}
        except Exception as exc:
            proxy_url = build_content_proxy_url(bucket, path)
            return {
                "signedUrl": proxy_url,
                "publicUrl": proxy_url,
                "fallback": True,
                "reason": str(exc),
            }
    else:
        # Local fallback: return file path as public url
        return {"signedUrl": f"/media/{path}", "publicUrl": f"/media/{path}"}


@router.get("/{bucket}/content")
async def get_content(
    bucket: str, path: str, as_text: bool = False, user=Depends(get_current_user)
):
    """Proxy file content to avoid CORS issues with GCS signed URLs."""
    backend, _, mode = _get_gcs_bucket(bucket)
    prefix = _prefix(bucket)
    full_path = path if path.startswith(prefix + "/") else f"{prefix}/{path}"
    if mode == "gcs":
        blob = backend.blob(full_path)
        if not blob.exists():
            raise HTTPException(status_code=404, detail="File not found")
        data = blob.download_as_bytes()
    else:
        p = Path(backend) / full_path
        if not p.exists():
            raise HTTPException(status_code=404, detail="File not found")
        data = p.read_bytes()
    if as_text:
        return Response(content=data, media_type="text/plain; charset=utf-8")
    return Response(content=data)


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
