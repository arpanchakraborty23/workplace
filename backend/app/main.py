import asyncio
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
from sqlalchemy import func as _func
from sqlalchemy import select as _select

from app import models as _models  # noqa: F401 — ensure all models register with Base.metadata
from app.core.config import settings
from app.core.exceptions import CustomException
from app.db.base import Base
from app.db.session import async_session, engine
from app.models.hr import CompanySettings as _CompanySettings
from app.models.hr import LeaveType
from app.routers import (
    ai,
    audit,
    auth,
    chat,
    employees,
    events,
    generic,
    leaves,
    livekit,
    meetings,
    performance,
    policies,
    profiles,
    projects,
    rpc,
    storage,
    user_settings,
)
from app.services.redis import close_redis, init_redis

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s | %(levelname)-7s | %(name)s | %(message)s",
    datefmt="%Y-%m-%d %H:%M:%S",
)
logger = logging.getLogger("markom")


async def seed_default_data() -> None:
    """Seed small defaults without delaying the HTTP server becoming ready."""
    try:
        async with async_session() as s:
            n = (await s.execute(_select(_func.count()).select_from(LeaveType))).scalar() or 0
            if n == 0:
                s.add(LeaveType(name="Casual Leave", default_annual_quota=12))
                s.add(LeaveType(name="Sick Leave", default_annual_quota=12))
                await s.commit()
                logger.info("background: seeded default leave types")

        from datetime import datetime

        from app.models.hr import LeaveBalance as _LB
        from app.models.user import Profile as _Profile

        year = datetime.utcnow().year
        async with async_session() as s:
            types = (await s.execute(_select(LeaveType))).scalars().all()
            users = (await s.execute(_select(_Profile))).scalars().all()
            if types and users:
                existing = (
                    await s.execute(_select(_LB.user_id, _LB.leave_type_id).where(_LB.year == year))
                ).all()
                existing_set = {(r[0], r[1]) for r in existing}
                added = 0
                for u in users:
                    for t in types:
                        if (u.user_id, t.id) not in existing_set:
                            s.add(
                                _LB(
                                    user_id=u.user_id,
                                    leave_type_id=t.id,
                                    total=t.default_annual_quota,
                                    used=0,
                                    year=year,
                                )
                            )
                            added += 1
                if added:
                    await s.commit()
                    logger.info(
                        "background: auto-provisioned %d leave_balances for year %d", added, year
                    )
    except Exception:
        logger.warning("background: leave type seed skipped", exc_info=True)

    try:
        from sqlalchemy import text

        async with async_session() as s:
            await s.execute(
                text("ALTER TABLE meetings ADD COLUMN IF NOT EXISTS recorded_by VARCHAR;")
            )
            await s.execute(
                text(
                    "ALTER TABLE meetings ADD COLUMN IF NOT EXISTS recording_shared_with TEXT DEFAULT '';"
                )
            )
            await s.commit()
            logger.info("meetings: ensured recorded_by and recording_shared_with columns exist")
    except Exception as e:
        logger.warning("meetings: alter table columns skipped: %s", e)

    try:
        from app.core.roles import DEFAULT_PERMISSIONS as _DEFAULTS
        from app.core.roles import PAGE_KEYS as _PAGE_KEYS
        from app.core.roles import ROLES as _ROLES
        from app.models.user import RolePermission as _RolePermission

        async with async_session() as s:
            existing_rps = (
                await s.execute(_select(_RolePermission.role, _RolePermission.page_key))
            ).all()
            existing_set = {(r[0], r[1]) for r in existing_rps}
            added_rp = 0
            for role in _ROLES:
                for pk in _PAGE_KEYS:
                    if (role, pk) not in existing_set:
                        s.add(
                            _RolePermission(
                                role=role,
                                page_key=pk,
                                granted=_DEFAULTS[role].get(pk, False),
                            )
                        )
                        added_rp += 1
            if added_rp:
                await s.commit()
                logger.info("background: seeded %d missing role_permissions", added_rp)

        async with async_session() as s:
            n = (
                await s.execute(_select(_func.count()).select_from(_CompanySettings))
            ).scalar() or 0
            if n == 0:
                s.add(
                    _CompanySettings(
                        company_name="MarKom Workplace",
                        work_start_time="09:30",
                        work_end_time="18:30",
                        late_threshold="10:00",
                        required_hours=8.0,
                        auto_checkout_time="21:00",
                    )
                )
                await s.commit()
                logger.info("background: seeded default company_settings with working hours")
    except Exception:
        logger.warning("background: company_settings seed skipped", exc_info=True)


@asynccontextmanager
async def lifespan(app: FastAPI):
    logger.info("========== APPLICATION STARTUP ==========")

    # --- Phase 0: Redis ---
    # Redis is an optional cache. Do not hold the web server on its network ping.
    asyncio.create_task(init_redis())

    # --- Phase 1: Database tables ---
    if settings.startup_db_init:
        try:
            logger.info("startup: connecting to database...")
            # Phase 1a: create_all is idempotent but can race / already-exists on re-start
            # when tables were created manually (CREATE TABLE IF NOT EXISTS) on a prior boot.
            # Run it in its own transaction so a DuplicateTableError does not abort
            # the subsequent ALTER TABLE migrations.
            try:
                async with engine.begin() as conn:
                    logger.info("startup: database connection established")
                    await conn.run_sync(
                        lambda sync_conn: Base.metadata.create_all(sync_conn, checkfirst=True)
                    )
                    logger.info("startup: create_all completed")
            except Exception as e:
                if "already exists" in str(e).lower():
                    logger.warning(f"startup: create_all skipped (table already exists): {e}")
                else:
                    raise

            # Phase 1b: incremental migrations (idempotent IF NOT EXISTS)
            async with engine.begin() as conn:
                from sqlalchemy import text

                await conn.execute(
                    text(
                        "ALTER TABLE meetings ADD COLUMN IF NOT EXISTS guest_emails TEXT NOT NULL DEFAULT ''"
                    )
                )
                await conn.execute(
                    text(
                        "ALTER TABLE profiles ADD COLUMN IF NOT EXISTS is_blocked BOOLEAN NOT NULL DEFAULT FALSE"
                    )
                )
                await conn.execute(
                    text(
                        "ALTER TABLE notification_preferences ADD COLUMN IF NOT EXISTS sound_enabled BOOLEAN NOT NULL DEFAULT TRUE"
                    )
                )
                await conn.execute(
                    text(
                        "ALTER TABLE notification_preferences ADD COLUMN IF NOT EXISTS ringtone_enabled BOOLEAN NOT NULL DEFAULT TRUE"
                    )
                )
                # Physical constraint preventing multiple check-ins per employee per date
                try:
                    await conn.execute(
                        text(
                            "DELETE FROM attendance a USING attendance b WHERE a.user_id = b.user_id AND a.work_date = b.work_date AND a.id != b.id AND (a.check_in > b.check_in OR (a.check_in = b.check_in AND a.id > b.id))"
                        )
                    )
                    await conn.execute(
                        text(
                            "CREATE UNIQUE INDEX IF NOT EXISTS uq_attendance_user_work_date ON attendance (user_id, work_date)"
                        )
                    )
                except Exception as ex:
                    logger.warning(f"startup: attendance unique index check skipped: {ex}")
                # Working hours & attendance schedule columns
                await conn.execute(
                    text(
                        "ALTER TABLE company_settings ADD COLUMN IF NOT EXISTS work_start_time VARCHAR NOT NULL DEFAULT '09:30'"
                    )
                )
                await conn.execute(
                    text(
                        "ALTER TABLE company_settings ADD COLUMN IF NOT EXISTS work_end_time VARCHAR NOT NULL DEFAULT '18:30'"
                    )
                )
                await conn.execute(
                    text(
                        "ALTER TABLE company_settings ADD COLUMN IF NOT EXISTS late_threshold VARCHAR NOT NULL DEFAULT '10:00'"
                    )
                )
                await conn.execute(
                    text(
                        "ALTER TABLE company_settings ADD COLUMN IF NOT EXISTS required_hours FLOAT NOT NULL DEFAULT 8.0"
                    )
                )
                await conn.execute(
                    text(
                        "ALTER TABLE company_settings ADD COLUMN IF NOT EXISTS auto_checkout_time VARCHAR NOT NULL DEFAULT '21:00'"
                    )
                )
                await conn.execute(
                    text(
                        "ALTER TABLE company_settings ADD COLUMN IF NOT EXISTS default_storage_quota_mb INTEGER NOT NULL DEFAULT 2048"
                    )
                )
                # AI cost-audit columns (who asked what, at what INR cost)
                await conn.execute(
                    text("ALTER TABLE ai_usage_logs ADD COLUMN IF NOT EXISTS user_email VARCHAR")
                )
                await conn.execute(
                    text("ALTER TABLE ai_usage_logs ADD COLUMN IF NOT EXISTS prompt_preview TEXT")
                )
                await conn.execute(
                    text("ALTER TABLE company_settings ALTER COLUMN user_id DROP NOT NULL")
                )
                await conn.execute(
                    text(
                        """
                        CREATE TABLE IF NOT EXISTS user_storage_quotas (
                            user_id VARCHAR PRIMARY KEY,
                            quota_bytes BIGINT NOT NULL DEFAULT 2147483648,
                            is_unlimited BOOLEAN NOT NULL DEFAULT FALSE,
                            created_at TIMESTAMP WITHOUT TIME ZONE DEFAULT NOW(),
                            updated_at TIMESTAMP WITHOUT TIME ZONE DEFAULT NOW()
                        )
                        """
                    )
                )
            logger.info("startup: database initialization completed")
        except Exception:
            logger.exception("startup: DATABASE INITIALIZATION FAILED")
            raise
    else:
        logger.info("startup: database initialization skipped; schema is managed externally")

    # --- Phase 3: Ready ---
    logger.info("========== APPLICATION READY ==========")
    asyncio.create_task(seed_default_data())

    # Flush stale role/user caches from previous buggy deploys (signin bug cached employee roles)
    async def _flush_stale_cache():
        try:
            await asyncio.sleep(2)  # wait for redis init
            from app.services.cache import cache

            await cache.delete_pattern("user:*")
            cache.clear_l1()
            logger.info("startup: flushed stale user/role cache (fix for nav downgrade bug)")
        except Exception as e:
            logger.warning(f"startup: cache flush skipped: {e}")

    asyncio.create_task(_flush_stale_cache())

    # Auto-checkout at 21:00 IST for anyone who forgot to check out
    try:
        from app.services.attendance import attendance_auto_checkout_loop

        asyncio.create_task(attendance_auto_checkout_loop())
        logger.info("startup: attendance auto-checkout scheduler started (21:00 IST)")
    except Exception as e:
        logger.warning(f"startup: auto-checkout scheduler not started: {e}")

    # Redis Stream write-behind worker (checks connection first, handles bursts)
    try:
        from app.services.write_worker import write_worker_loop

        asyncio.create_task(write_worker_loop())
        logger.info("startup: write_worker started (Redis Stream, checks connection first)")
    except Exception as e:
        logger.warning(f"startup: write_worker not started: {e}")

    # Meeting auto-reminders (upcoming & daily meetings notification & email)
    try:
        from app.services.meeting_reminders import meeting_reminders_loop

        asyncio.create_task(meeting_reminders_loop())
        logger.info("startup: meeting_reminders scheduler started")
    except Exception as e:
        logger.warning(f"startup: meeting_reminders scheduler not started: {e}")

    try:
        yield
    finally:
        logger.info("shutdown: closing redis")
        await close_redis()
        logger.info("shutdown: closing db engine")
        await engine.dispose()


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
        response.headers["X-Response-Time"] = f"{dur_ms:.0f}ms"
        return response
    except Exception as e:
        ce = CustomException(e, sys)
        logger.error(f"[HTTP-ERROR] {request.method} {request.url.path} -> {ce}")
        origin = request.headers.get("origin") or "*"
        headers = {
            "Access-Control-Allow-Origin": origin,
            "Access-Control-Allow-Credentials": "true",
            "Access-Control-Allow-Methods": "*",
            "Access-Control-Allow-Headers": "*",
        }
        return JSONResponse(status_code=500, content={"detail": str(ce)}, headers=headers)


# Dict-driven CORS — no if/else
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# All routers under a single parent — clean include into app
root_router = APIRouter()

root_router.include_router(auth.router)
root_router.include_router(profiles.router)
root_router.include_router(employees.router)
root_router.include_router(livekit.router)
root_router.include_router(chat.router)
root_router.include_router(storage.router)
root_router.include_router(rpc.router)
root_router.include_router(meetings.router)
root_router.include_router(leaves.router)
root_router.include_router(projects.router)
root_router.include_router(generic.router)
root_router.include_router(audit.router)
root_router.include_router(policies.router)
root_router.include_router(events.router)
root_router.include_router(user_settings.router)
root_router.include_router(ai.router)
root_router.include_router(performance.router)

app.include_router(root_router)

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
    from fastapi import HTTPException as FastHTTPException

    origin = request.headers.get("origin") or "*"
    headers = {
        "Access-Control-Allow-Origin": origin,
        "Access-Control-Allow-Credentials": "true",
        "Access-Control-Allow-Methods": "*",
        "Access-Control-Allow-Headers": "*",
    }
    if isinstance(exc, FastHTTPException):
        logger.warning(
            f"{request.method} {request.url.path} -> {exc.status_code} {exc.detail} | {CustomException(exc, sys)}"
        )
        return JSONResponse(
            status_code=exc.status_code, content={"detail": exc.detail}, headers=headers
        )
    ce = CustomException(exc, sys)
    logger.error(f"Unhandled {request.method} {request.url.path} -> {ce}")
    return JSONResponse(status_code=500, content={"detail": str(ce)}, headers=headers)


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(request: Request, exc: RequestValidationError):
    origin = request.headers.get("origin") or "*"
    headers = {
        "Access-Control-Allow-Origin": origin,
        "Access-Control-Allow-Credentials": "true",
        "Access-Control-Allow-Methods": "*",
        "Access-Control-Allow-Headers": "*",
    }
    logger.warning(
        f"Validation {request.method} {request.url.path} -> {exc} | {CustomException(exc, sys)}"
    )
    return JSONResponse(status_code=422, content={"detail": exc.errors()}, headers=headers)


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
