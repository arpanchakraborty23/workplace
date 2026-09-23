import logging
import os
from pathlib import Path

from fastapi import HTTPException
from google.cloud import storage  # noqa
from google.oauth2 import service_account

from app.core.config import settings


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
        client_kwargs = {"project": settings.gcp_project_id or None}
        if has_creds:
            client_kwargs["credentials"] = service_account.Credentials.from_service_account_file(
                credentials_path
            )
        client = storage.Client(**client_kwargs)
        bucket = client.bucket(bucket_name)
        _gcs_client_cache[cache_key] = bucket
        return bucket, bucket_name, "gcs"
    except Exception as exc:
        logging.warning("GCS client initialization failed: %s. Falling back to local.", exc)
        LOCAL_FALLBACK.mkdir(parents=True, exist_ok=True)
        return LOCAL_FALLBACK, bucket_name, "local"


def _prefix(bucket_key: str) -> str:
    return PREFIX_MAP.get(bucket_key, "files")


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
