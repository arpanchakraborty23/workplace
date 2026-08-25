import logging
import time
from contextlib import asynccontextmanager
from pathlib import Path
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse

from app.core.config import settings
from app.routers import auth, profiles, livekit, chat, storage, rpc, generic, employees, meetings, audit
from app.db.base import Base
from app.db.session import engine
import app.models  # noqa: ensure all models registered on Base.metadata

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s | %(levelname)-7s | %(name)s | %(message)s",
    datefmt="%Y-%m-%d %H:%M:%S",
)
logger = logging.getLogger("markom")


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Create all tables on startup — no seed data, DB stays empty for real use
    logger.info("startup: creating database tables if not exist...")
    try:
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
        logger.info("startup: database tables ready (29 tables)")
    except Exception as e:
        logger.exception(f"startup: failed to create tables — {e}")
        raise
    yield
    logger.info("shutdown: closing db engine")
    await engine.dispose()


app = FastAPI(title="Markom Workplace API", version="0.1.0", lifespan=lifespan)


@app.middleware("http")
async def log_requests(request: Request, call_next):
    start = time.perf_counter()
    response = await call_next(request)
    dur_ms = (time.perf_counter() - start) * 1000
    # skip noisy health probes from load balancers, keep concise
    if request.url.path not in ("/health", "/api/health"):
        logger.info(f"{request.method} {request.url.path} -> {response.status_code} [{dur_ms:.0f}ms]")
    # dedicated log for daily_logs / log_entries
    if "daily_logs" in request.url.path or "log_entries" in request.url.path:
        logger.info(f"[LOGS] {request.method} {request.url.path}?{request.url.query} -> {response.status_code}")
    return response


# Dict-driven CORS — no if/else
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Dict-driven router registration — dict not if/else
ROUTERS: dict[str, object] = {
    "auth": auth.router,
    "profiles": profiles.router,
    "employees": employees.router,
    "livekit": livekit.router,
    "chat": chat.router,
    "storage": storage.router,
    "rpc": rpc.router,
    "meetings": meetings.router,
    "generic": generic.router,
}

for r in ROUTERS.values():
    app.include_router(r)

@app.get("/health")
async def health():
    return {"status": "ok"}

@app.get("/api/health")
async def api_health():
    return {"status": "ok", "db": settings.database_url.split("@")[-1] if "@" in settings.database_url else "configured"}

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
