import logging
import sys
import time
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import APIRouter, FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles

from app import models as _models  # noqa: F401 — ensure all models register with Base.metadata
from app.core.config import settings
from app.core.exceptions import CustomException
from app.db.base import Base
from app.db.session import async_session, engine
from app.routers import (
    audit,
    auth,
    chat,
    employees,
    events,
    generic,
    leaves,
    livekit,
    meetings,
    policies,
    profiles,
    rpc,
    storage,
)

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s | %(levelname)-7s | %(name)s | %(message)s",
    datefmt="%Y-%m-%d %H:%M:%S",
)
logger = logging.getLogger("markom")


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Create all tables on startup — no seed data, DB stays empty for real use (IST)
    logger.info("startup: creating database tables if not exist (IST)...")
    try:
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
            # create_all doesn't add columns to existing tables — patch known migrations
            from sqlalchemy import text as _text

            await conn.execute(
                _text(
                    "ALTER TABLE meetings ADD COLUMN IF NOT EXISTS guest_emails TEXT NOT NULL DEFAULT ''"
                )
            )
            await conn.execute(
                _text(
                    "ALTER TABLE profiles ADD COLUMN IF NOT EXISTS is_blocked BOOLEAN NOT NULL DEFAULT FALSE"
                )
            )
            await conn.execute(
                _text(
                    "ALTER TABLE notification_preferences ADD COLUMN IF NOT EXISTS sound_enabled BOOLEAN NOT NULL DEFAULT TRUE"
                )
            )
            await conn.execute(
                _text(
                    "ALTER TABLE notification_preferences ADD COLUMN IF NOT EXISTS ringtone_enabled BOOLEAN NOT NULL DEFAULT TRUE"
                )
            )
        logger.info("startup: database tables ready (incl. audit_logs)")
        # Idempotent default leave types — Casual 12 / Sick 12 per year (admin-editable in Settings)
        try:
            from sqlalchemy import func as _func
            from sqlalchemy import select as _select

            from app.models.hr import LeaveType

            async with async_session() as s:
                n = (await s.execute(_select(_func.count()).select_from(LeaveType))).scalar() or 0
                if n == 0:
                    s.add(LeaveType(name="Casual Leave", default_annual_quota=12))
                    s.add(LeaveType(name="Sick Leave", default_annual_quota=12))
                    await s.commit()
                    logger.info("startup: seeded default leave types (Casual 12, Sick 12)")
        except Exception as se:
            logger.warning(f"leave type seed skipped: {se}")
        # Idempotent default role_permissions — full default matrix (admin-editable in Settings)
        try:
            from sqlalchemy import func as _func
            from sqlalchemy import select as _select

            from app.core.roles import DEFAULT_PERMISSIONS as _DEFAULTS
            from app.core.roles import PAGE_KEYS as _PAGE_KEYS
            from app.core.roles import ROLES as _ROLES
            from app.models.user import RolePermission as _RolePermission

            async with async_session() as s:
                n = (
                    await s.execute(_select(_func.count()).select_from(_RolePermission))
                ).scalar() or 0
                if n == 0:
                    for role in _ROLES:
                        for pk in _PAGE_KEYS:
                            s.add(
                                _RolePermission(
                                    role=role, page_key=pk, granted=_DEFAULTS[role].get(pk, False)
                                )
                            )
                    await s.commit()
                    logger.info(
                        "startup: seeded default role_permissions matrix (%d roles x %d pages)",
                        len(_ROLES),
                        len(_PAGE_KEYS),
                    )
        except Exception as se:
            logger.warning(f"role_permissions seed skipped: {se}")
    except Exception as e:
        ce = CustomException(e, sys)
        logger.error(f"startup: failed to create tables — {ce}")
        raise
    try:
        yield
    except Exception as e:
        logger.error(CustomException(e, sys))
        raise
    finally:
        try:
            logger.info("shutdown: closing db engine")
            await engine.dispose()
        except Exception as e:
            logger.warning(CustomException(e, sys))


app = FastAPI(title="Markom Workplace API", version="0.1.0", lifespan=lifespan)


@app.middleware("http")
async def log_requests(request: Request, call_next):
    start = time.perf_counter()
    try:
        response = await call_next(request)
        dur_ms = (time.perf_counter() - start) * 1000
        if request.url.path not in ("/health", "/api/health"):
            logger.info(
                f"{request.method} {request.url.path} -> {response.status_code} [{dur_ms:.0f}ms]"
            )
        if (
            "daily_logs" in request.url.path
            or "log_entries" in request.url.path
            or "attendance" in request.url.path
            or "audit-logs" in request.url.path
        ):
            logger.info(
                f"[AUDIT-HTTP] {request.method} {request.url.path}?{request.url.query} -> {response.status_code}"
            )
        return response
    except Exception as e:
        ce = CustomException(e, sys)
        logger.error(f"[HTTP-ERROR] {request.method} {request.url.path} -> {ce}")
        raise


# Dict-driven CORS — no if/else
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Dict-driven router registration — dict not if/else
ROUTERS: dict[str, APIRouter] = {
    "auth": auth.router,
    "profiles": profiles.router,
    "employees": employees.router,
    "livekit": livekit.router,
    "chat": chat.router,
    "storage": storage.router,
    "rpc": rpc.router,
    "meetings": meetings.router,
    "leaves": leaves.router,
    "generic": generic.router,
    "audit": audit.router,
    "policies": policies.router,
    "events": events.router,
}

for r in ROUTERS.values():
    app.include_router(r)

# Serve local-fallback uploaded files (avatars, workplace files, policy PDFs)
# under /media/<path> — matches the signed-url publicUrl for LOCAL_FALLBACK mode.
try:
    _uploads_dir = Path(__file__).resolve().parents[1] / "uploads"
    _uploads_dir.mkdir(parents=True, exist_ok=True)
    app.mount("/media", StaticFiles(directory=str(_uploads_dir)), name="media")
except Exception as me:
    logger.warning(f"media mount skipped: {me}")


# Global single handler — CustomException handles all at once (no multiple exception classes)
@app.exception_handler(Exception)
async def global_exception_handler(request: Request, exc: Exception):
    # HTTPException should pass through with its own status
    from fastapi import HTTPException as FastHTTPException

    if isinstance(exc, FastHTTPException):
        logger.warning(
            f"{request.method} {request.url.path} -> {exc.status_code} {exc.detail} | {CustomException(exc, sys)}"
        )
        return JSONResponse(status_code=exc.status_code, content={"detail": exc.detail})
    ce = CustomException(exc, sys)
    logger.error(f"Unhandled {request.method} {request.url.path} -> {ce}")
    return JSONResponse(status_code=500, content={"detail": str(ce)})


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(request: Request, exc: RequestValidationError):
    logger.warning(
        f"Validation {request.method} {request.url.path} -> {exc} | {CustomException(exc, sys)}"
    )
    return JSONResponse(status_code=422, content={"detail": exc.errors()})


@app.get("/health")
async def health():
    return {"status": "ok"}


@app.get("/api/health")
async def api_health():
    return {
        "status": "ok",
        "db": settings.database_url.split("@")[-1]
        if "@" in settings.database_url
        else "configured",
    }


# # Mount frontend dist if exists — single UI served by FastAPI
# dist = Path(__file__).resolve().parents[2] / "dist"
# if dist.exists():
#     app.mount("/assets", StaticFiles(directory=dist / "assets"), name="assets")

#     @app.get("/{full_path:path}")
#     async def serve_spa(full_path: str):
#         # API and docs bypass SPA
#         if full_path.startswith("api/") or full_path.startswith("docs") or full_path.startswith("openapi"):
#             return {"error": "not found"}
#         candidate = dist / full_path
#         if candidate.is_file():
#             return FileResponse(candidate)
#         return FileResponse(dist / "index.html")
