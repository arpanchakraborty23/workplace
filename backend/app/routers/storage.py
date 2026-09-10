import mimetypes
import os
import uuid
from pathlib import Path
from urllib.parse import quote

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, UploadFile
from fastapi.responses import Response
from pydantic import BaseModel
from sqlalchemy import desc, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.security import get_current_user, require_roles
from app.db.session import get_db
from app.models.hr import CompanySettings
from app.models.user import Profile
from app.models.workplace import UserStorageQuota, WorkplaceFile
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


FILE_CATEGORIES: dict[str, set[str]] = {
    "Documents": {"pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "txt", "csv", "rtf", "odt"},
    "Images": {"png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "ico", "tiff"},
    "Videos": {"mp4", "webm", "mkv", "avi", "mov", "wmv", "m4v"},
    "Audio": {"mp3", "wav", "m4a", "ogg", "aac", "flac"},
    "Archives": {"zip", "rar", "7z", "tar", "gz", "bz2", "7zip"},
    "Code & Text": {
        "js",
        "ts",
        "jsx",
        "tsx",
        "py",
        "json",
        "html",
        "css",
        "md",
        "sql",
        "sh",
        "xml",
    },
}


def _categorize(filename: str, mime: str) -> str:
    ext = (filename.split(".")[-1] if "." in filename else "").lower()
    for cat, exts in FILE_CATEGORIES.items():
        if ext in exts:
            return cat
    if "image/" in (mime or ""):
        return "Images"
    if "video/" in (mime or ""):
        return "Videos"
    if "audio/" in (mime or ""):
        return "Audio"
    if "pdf" in (mime or "") or "document" in (mime or "") or "sheet" in (mime or ""):
        return "Documents"
    return "Other"


class UserQuotaPayload(BaseModel):
    quota_bytes: int
    is_unlimited: bool = False


class DefaultQuotaPayload(BaseModel):
    default_quota_mb: int


@router.get("/overview")
async def storage_overview(
    db: AsyncSession = Depends(get_db),
    user=Depends(get_current_user),
):
    total_bytes = (
        await db.execute(select(func.coalesce(func.sum(WorkplaceFile.file_size), 0)))
    ).scalar() or 0
    total_files = (await db.execute(select(func.count(WorkplaceFile.id)))).scalar() or 0

    cs = (await db.execute(select(CompanySettings))).scalars().first()
    default_quota_mb = cs.default_storage_quota_mb if cs and cs.default_storage_quota_mb else 2048

    files_res = await db.execute(
        select(WorkplaceFile.file_name, WorkplaceFile.mime_type, WorkplaceFile.file_size)
    )
    files_rows = files_res.all()

    cat_sizes: dict[str, int] = {k: 0 for k in FILE_CATEGORIES}
    cat_sizes["Other"] = 0
    cat_counts: dict[str, int] = {k: 0 for k in FILE_CATEGORIES}
    cat_counts["Other"] = 0

    for fn, mt, sz in files_rows:
        cat = _categorize(fn or "", mt or "")
        cat_sizes[cat] = cat_sizes.get(cat, 0) + (sz or 0)
        cat_counts[cat] = cat_counts.get(cat, 0) + 1

    cat_palette: dict[str, str] = {
        "Documents": "hsl(217, 91%, 60%)",
        "Images": "hsl(142, 71%, 45%)",
        "Videos": "hsl(270, 70%, 60%)",
        "Audio": "hsl(38, 92%, 50%)",
        "Archives": "hsl(25, 95%, 53%)",
        "Code & Text": "hsl(180, 70%, 45%)",
        "Other": "hsl(220, 15%, 60%)",
    }

    breakdown = []
    for cat, sz in cat_sizes.items():
        if cat_counts.get(cat, 0) > 0 or sz > 0:
            pct = round((sz / total_bytes * 100), 1) if total_bytes > 0 else 0
            breakdown.append(
                {
                    "category": cat,
                    "size_bytes": sz,
                    "count": cat_counts.get(cat, 0),
                    "percentage": pct,
                    "color": cat_palette.get(cat, "hsl(220, 15%, 60%)"),
                }
            )

    top_consumers_query = (
        select(
            WorkplaceFile.uploaded_by,
            Profile.full_name,
            Profile.avatar_url,
            Profile.department,
            func.sum(WorkplaceFile.file_size).label("used_bytes"),
            func.count(WorkplaceFile.id).label("file_count"),
        )
        .outerjoin(Profile, WorkplaceFile.uploaded_by == Profile.user_id)
        .group_by(
            WorkplaceFile.uploaded_by,
            Profile.full_name,
            Profile.avatar_url,
            Profile.department,
        )
        .order_by(desc("used_bytes"))
        .limit(10)
    )
    top_rows = (await db.execute(top_consumers_query)).all()
    top_consumers = [
        {
            "user_id": r[0],
            "full_name": r[1] or "Unknown",
            "avatar_url": r[2],
            "department": r[3] or "General",
            "used_bytes": r[4] or 0,
            "file_count": r[5] or 0,
        }
        for r in top_rows
    ]

    return {
        "total_bytes": total_bytes,
        "total_files": total_files,
        "default_quota_mb": default_quota_mb,
        "breakdown": sorted(breakdown, key=lambda x: x["size_bytes"], reverse=True),
        "top_consumers": top_consumers,
    }


@router.get("/users")
async def storage_users(
    db: AsyncSession = Depends(get_db),
    user=Depends(get_current_user),
):
    profiles = (await db.execute(select(Profile).order_by(Profile.full_name))).scalars().all()

    cs = (await db.execute(select(CompanySettings))).scalars().first()
    default_quota_mb = cs.default_storage_quota_mb if cs and cs.default_storage_quota_mb else 2048
    default_bytes = default_quota_mb * 1024 * 1024

    quotas = (await db.execute(select(UserStorageQuota))).scalars().all()
    quota_map = {q.user_id: q for q in quotas}

    usage_res = await db.execute(
        select(
            WorkplaceFile.uploaded_by,
            func.sum(WorkplaceFile.file_size).label("used_bytes"),
            func.count(WorkplaceFile.id).label("file_count"),
        ).group_by(WorkplaceFile.uploaded_by)
    )
    usage_map = {r[0]: (r[1] or 0, r[2] or 0) for r in usage_res.all()}

    user_list = []
    for p in profiles:
        uid = p.user_id
        used, count = usage_map.get(uid, (0, 0))
        user_quota = quota_map.get(uid)
        is_unlimited = user_quota.is_unlimited if user_quota else False
        quota = user_quota.quota_bytes if (user_quota and user_quota.quota_bytes) else default_bytes

        if is_unlimited:
            pct = 0.0
            status = "unlimited"
        else:
            pct = round((used / quota * 100), 1) if quota > 0 else 0.0
            if pct >= 100:
                status = "exceeded"
            elif pct >= 90:
                status = "critical"
            elif pct >= 75:
                status = "warning"
            else:
                status = "normal"

        user_list.append(
            {
                "user_id": uid,
                "full_name": p.full_name or "Unknown",
                "email": p.email,
                "avatar_url": p.avatar_url,
                "department": p.department or "General",
                "designation": p.designation or "",
                "emp_no": p.emp_no,
                "used_bytes": used,
                "quota_bytes": quota,
                "is_unlimited": is_unlimited,
                "usage_percentage": pct,
                "file_count": count,
                "status": status,
            }
        )

    return user_list


@router.put("/users/{user_id}/quota")
async def update_user_quota(
    user_id: str,
    payload: UserQuotaPayload,
    db: AsyncSession = Depends(get_db),
    cur=Depends(require_roles("admin", "hr")),
):
    q = (
        (await db.execute(select(UserStorageQuota).where(UserStorageQuota.user_id == user_id)))
        .scalars()
        .first()
    )
    if q:
        q.quota_bytes = payload.quota_bytes
        q.is_unlimited = payload.is_unlimited
    else:
        q = UserStorageQuota(
            user_id=user_id, quota_bytes=payload.quota_bytes, is_unlimited=payload.is_unlimited
        )
        db.add(q)
    await db.commit()
    return {"user_id": user_id, "quota_bytes": q.quota_bytes, "is_unlimited": q.is_unlimited}


@router.put("/default-quota")
async def update_default_quota(
    payload: DefaultQuotaPayload,
    db: AsyncSession = Depends(get_db),
    cur=Depends(require_roles("admin", "hr")),
):
    cs = (await db.execute(select(CompanySettings))).scalars().first()
    if not cs:
        cs = CompanySettings(
            company_name="MarKom", default_storage_quota_mb=payload.default_quota_mb
        )
        db.add(cs)
    else:
        cs.default_storage_quota_mb = payload.default_quota_mb
    await db.commit()
    return {"default_quota_mb": cs.default_storage_quota_mb}


@router.post("/{bucket}/upload")
async def upload(
    bucket: str,
    file: UploadFile = File(...),
    path: str | None = Form(None),
    db: AsyncSession = Depends(get_db),
    user=Depends(get_current_user),
):
    data = await file.read()

    # Storage quota enforcement for workplace files
    if bucket in ("workplace-files", "workplace_files", "recordings"):
        incoming_size = len(data)
        res = await db.execute(
            select(func.coalesce(func.sum(WorkplaceFile.file_size), 0)).where(
                WorkplaceFile.uploaded_by == user["user_id"]
            )
        )
        current_used = res.scalar() or 0

        q_row = (
            (
                await db.execute(
                    select(UserStorageQuota).where(UserStorageQuota.user_id == user["user_id"])
                )
            )
            .scalars()
            .first()
        )

        is_unlimited = q_row.is_unlimited if q_row else False
        if not is_unlimited:
            if q_row and q_row.quota_bytes:
                quota_bytes = q_row.quota_bytes
            else:
                cs = (await db.execute(select(CompanySettings))).scalars().first()
                default_mb = (
                    cs.default_storage_quota_mb if cs and cs.default_storage_quota_mb else 2048
                )
                quota_bytes = default_mb * 1024 * 1024

            if current_used + incoming_size > quota_bytes:
                limit_mb = quota_bytes / (1024 * 1024)
                used_mb = current_used / (1024 * 1024)
                limit_str = (
                    f"{limit_mb / 1024:.1f} GB" if limit_mb >= 1024 else f"{limit_mb:.0f} MB"
                )
                used_str = f"{used_mb / 1024:.2f} GB" if used_mb >= 1024 else f"{used_mb:.1f} MB"
                raise HTTPException(
                    status_code=413,
                    detail=f"Storage quota exceeded ({used_str} used of {limit_str} limit). Contact HR or an Administrator.",
                )

    backend, _, mode = _get_gcs_bucket(bucket)
    prefix = _prefix(bucket)
    dest_path = path or f"{user['user_id']}/{uuid.uuid4().hex}-{file.filename}"
    # Namespace within the shared bucket so avatars and files stay separate
    if not dest_path.startswith(prefix + "/"):
        dest_path = f"{prefix}/{dest_path}"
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
    request: Request,
    as_text: bool = False,
    token: str | None = Query(None),
):
    """Proxy file content to avoid CORS issues with GCS signed URLs, with Range streaming support."""
    # Allow public access for avatars, ai-generated imagery, and markdown reports
    is_public = bucket == "avatars" or "ai-generated" in path or "ai-reports" in path
    if not is_public:
        auth_header = request.headers.get("authorization", "")
        has_auth = bool(token or auth_header)
        if not has_auth:
            raise HTTPException(status_code=401, detail="Not authenticated")

    backend, _, mode = _get_gcs_bucket(bucket)
    prefix = _prefix(bucket)
    full_path = path if path.startswith(prefix + "/") else f"{prefix}/{path}"

    # MIME type detection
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
        elif low.endswith((".mp3", ".wav", ".ogg", ".m4a", ".aac")):
            mt = f"audio/{low.split('.')[-1]}"
        elif low.endswith((".png", ".jpg", ".jpeg", ".webp", ".svg", ".gif")):
            mt = f"image/{low.split('.')[-1].replace('jpg', 'jpeg')}"
        elif low.endswith((".txt", ".md", ".csv", ".json", ".js", ".ts", ".py", ".html", ".css")):
            mt = "text/plain; charset=utf-8"
        else:
            mt = "application/octet-stream"

    filename = Path(full_path).name
    base_headers = {
        "Content-Disposition": f'inline; filename="{filename}"',
        "Accept-Ranges": "bytes",
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Headers": "*",
        "Access-Control-Expose-Headers": "Content-Range, Content-Length, Accept-Ranges",
    }

    range_header = request.headers.get("range")

    # Fast local disk check (instantaneous delivery without GCS network latency)
    for candidate in [
        LOCAL_FALLBACK / full_path,
        LOCAL_FALLBACK / path,
        LOCAL_FALLBACK / path.replace("files/", "").replace("recordings/", ""),
    ]:
        if candidate.exists() and candidate.is_file():
            total_size = candidate.stat().st_size
            if range_header and not as_text and total_size > 0:
                try:
                    range_str = range_header.replace("bytes=", "").strip()
                    parts = range_str.split("-")
                    start = int(parts[0]) if parts[0] else 0
                    end = int(parts[1]) if len(parts) > 1 and parts[1] else total_size - 1
                    end = min(end, total_size - 1)
                    chunk_len = end - start + 1
                    with open(candidate, "rb") as f:
                        f.seek(start)
                        chunk = f.read(chunk_len)
                    headers = {
                        **base_headers,
                        "Content-Range": f"bytes {start}-{end}/{total_size}",
                        "Content-Length": str(chunk_len),
                    }
                    return Response(content=chunk, status_code=206, media_type=mt, headers=headers)
                except Exception:
                    pass
            data = candidate.read_bytes()
            headers = {**base_headers, "Content-Length": str(len(data))}
            return Response(content=data, media_type=mt, headers=headers)

    if mode == "gcs":
        blob = backend.blob(full_path)
        if not blob.exists():
            alt_blob = backend.blob(path)
            if alt_blob.exists():
                blob = alt_blob
                full_path = path
            else:
                # Also try path without prefix
                clean_path = path.replace("files/", "").replace("recordings/", "")
                third_blob = backend.blob(clean_path)
                if third_blob.exists():
                    blob = third_blob
                    full_path = clean_path
                else:
                    raise HTTPException(status_code=404, detail="File not found")

        total_size = blob.size
        if total_size is None:
            blob.reload()
            total_size = blob.size or 0

        if range_header and not as_text and total_size > 0:
            try:
                # Parse Range: bytes=start-end
                range_str = range_header.replace("bytes=", "").strip()
                parts = range_str.split("-")
                start = int(parts[0]) if parts[0] else 0
                end = int(parts[1]) if len(parts) > 1 and parts[1] else total_size - 1
                end = min(end, total_size - 1)
                chunk_len = end - start + 1
                chunk = blob.download_as_bytes(start=start, end=end)

                headers = {
                    **base_headers,
                    "Content-Range": f"bytes {start}-{end}/{total_size}",
                    "Content-Length": str(chunk_len),
                }
                return Response(content=chunk, status_code=206, media_type=mt, headers=headers)
            except Exception:
                pass  # Fall back to full download

        data = blob.download_as_bytes()
    else:
        p = Path(backend) / full_path
        if not p.exists():
            p2 = Path(backend) / path
            if p2.exists():
                p = p2
                full_path = path
            else:
                clean_path = path.replace("files/", "").replace("recordings/", "")
                p3 = Path(backend) / clean_path
                if p3.exists():
                    p = p3
                    full_path = clean_path
                else:
                    raise HTTPException(status_code=404, detail="File not found")

        total_size = p.stat().st_size
        if range_header and not as_text and total_size > 0:
            try:
                range_str = range_header.replace("bytes=", "").strip()
                parts = range_str.split("-")
                start = int(parts[0]) if parts[0] else 0
                end = int(parts[1]) if len(parts) > 1 and parts[1] else total_size - 1
                end = min(end, total_size - 1)
                chunk_len = end - start + 1

                with open(p, "rb") as f:
                    f.seek(start)
                    chunk = f.read(chunk_len)

                headers = {
                    **base_headers,
                    "Content-Range": f"bytes {start}-{end}/{total_size}",
                    "Content-Length": str(chunk_len),
                }
                return Response(content=chunk, status_code=206, media_type=mt, headers=headers)
            except Exception:
                pass

        data = p.read_bytes()

    if as_text:
        return Response(content=data, media_type="text/plain; charset=utf-8", headers=base_headers)

    headers = {
        **base_headers,
        "Content-Length": str(len(data)),
    }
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
