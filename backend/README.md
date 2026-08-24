# Markom Workplace API

FastAPI + Postgres (Neon) + GCP Storage. Frontend is mounted as static files when `dist/` exists.

## Setup (uv)

```bash
cd backend
uv sync
cp .env.example .env   # fill DATABASE_URL (Neon pooled), JWT_SECRET, GCP_*
uv run alembic upgrade head
uv run python -m app.services.seed   # optional demo seed
uv run uvicorn app.main:app --reload --port 8000
```

Frontend dev still runs separately: `npm run dev` (8080) with `VITE_API_URL=http://localhost:8000`.

Production mount: `npm run build` → `dist/` → FastAPI mounts at `/` (SPA fallback).
