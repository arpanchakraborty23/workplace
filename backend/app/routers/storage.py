import os
import uuid
from pathlib import Path
from fastapi import APIRouter, Depends, UploadFile, File, HTTPException, Form
from app.core.security import get_current_user
from app.core.config import settings

router = APIRouter(prefix="/api/storage", tags=["storage"])

# Dict-driven bucket config — no if/else
BUCKET_MAP: dict[str, str] = {
    "avatars": settings.gcp_bucket_avatars,
    "workplace-files": settings.gcp_bucket_files,
    "workplace_files": settings.gcp_bucket_files,
}

LOCAL_FALLBACK = Path(__file__).resolve().parents[2] / "uploads"

def _get_gcs_bucket(bucket_key: str):
    bucket_name = BUCKET_MAP.get(bucket_key)
    if not bucket_name:
        raise HTTPException(status_code=404, detail=f"Unknown bucket {bucket_key}")
    # Try GCS; fallback to local
    try:
        from google.cloud import storage
        # Will use GOOGLE_APPLICATION_CREDENTIALS if set
        client = storage.Client(project=settings.gcp_project_id or None)
        return client.bucket(bucket_name), bucket_name, "gcs"
    except Exception:
        LOCAL_FALLBACK.mkdir(parents=True, exist_ok=True)
        return LOCAL_FALLBACK, bucket_name, "local"

@router.post("/{bucket}/upload")
async def upload(bucket: str, file: UploadFile = File(...), path: str | None = Form(None), user=Depends(get_current_user)):
    backend, _, mode = _get_gcs_bucket(bucket)
    dest_path = path or f"{user['user_id']}/{uuid.uuid4().hex}-{file.filename}"
    data = await file.read()
    if mode == "gcs":
        blob = backend.blob(dest_path)
        blob.upload_from_string(data, content_type=file.content_type or "application/octet-stream")
    else:
        p = Path(backend) / dest_path
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(data)
    return {"path": dest_path, "fullPath": dest_path}

@router.get("/{bucket}/signed-url")
async def signed_url(bucket: str, path: str, expires: int = 60, user=Depends(get_current_user)):
    backend, bucket_name, mode = _get_gcs_bucket(bucket)
    if mode == "gcs":
        from google.cloud import storage  # noqa
        blob = backend.blob(path)
        url = blob.generate_signed_url(expiration=expires)
        return {"signedUrl": url, "publicUrl": url}
    else:
        # Local fallback: return file path as public url
        return {"signedUrl": f"/media/{path}", "publicUrl": f"/media/{path}"}

@router.delete("/{bucket}")
async def remove(bucket: str, paths: list[str], user=Depends(get_current_user)):
    backend, _, mode = _get_gcs_bucket(bucket)
    for p in paths:
        if mode == "gcs":
            backend.blob(p).delete()
        else:
            fp = Path(backend) / p
            if fp.exists():
                fp.unlink()
    return {"ok": True}
