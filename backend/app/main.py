from pathlib import Path
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse

from app.core.config import settings
from app.routers import auth, profiles, livekit, chat, storage, rpc, generic, employees, meetings

app = FastAPI(title="Markom Workplace API", version="0.1.0")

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

# Mount frontend dist if exists — single UI served by FastAPI
dist = Path(__file__).resolve().parents[2] / "dist"
if dist.exists():
    app.mount("/assets", StaticFiles(directory=dist / "assets"), name="assets")

    @app.get("/{full_path:path}")
    async def serve_spa(full_path: str):
        # API and docs bypass SPA
        if full_path.startswith("api/") or full_path.startswith("docs") or full_path.startswith("openapi"):
            return {"error": "not found"}
        candidate = dist / full_path
        if candidate.is_file():
            return FileResponse(candidate)
        return FileResponse(dist / "index.html")
