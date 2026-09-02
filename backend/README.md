# MarKom Workplace API

FastAPI backend for MarKom Workplace — HRMS, project management, team collaboration, and real-time video calls.

## Setup

```bash
cd backend
uv sync
cp .env.example .env        # configure DATABASE_URL, JWT_SECRET, etc.
uv run uvicorn app.main:app --reload --port 8000
```

Frontend runs separately: `cd frontend && npm run dev` (port 8080).

## Project Structure

```
backend/
├── app/
│   ├── core/           ← Config, security, JWT
│   ├── db/             ← Session, base model, pool tuning
│   ├── models/         ← SQLAlchemy models (User, Task, Meeting, Leave, etc.)
│   ├── routers/        ← API endpoints
│   ├── schemas/        ← Pydantic request/response schemas
│   ├── services/       ← Business logic (storage, LiveKit, email, cache)
│   └── utils/          ← Shared helpers (notifications)
├── tests/              ← Pytest test suite (14 tests)
├── Dockerfile          ← Multi-stage build (Python 3.13 + uv)
├── entrypoint.sh       ← Uvicorn startup
└── pyproject.toml      ← Dependencies (uv)
```

## Key Services

| Service | Purpose |
|---------|---------|
| `services/redis.py` | Redis client (connection pool) |
| `services/cache.py` | L1 (in-memory TTLCache) + L2 (Redis) caching |
| `services/db.py` | Async PostgreSQL session helper |
| `services/storage.py` | Google Cloud Storage operations |
| `services/livekit.py` | LiveKit video call token generation |
| `services/email.py` | Resend transactional email |
| `services/seed.py` | Demo data seeder |

## API Routers

| Router | Endpoints |
|--------|-----------|
| `auth.py` | Sign in, sign up, sign out |
| `tasks.py` | CRUD, bulk update, assignments |
| `projects.py` | CRUD, team overview, reports |
| `clients.py` | Client management |
| `meetings.py` | Meeting CRUD, recordings |
| `leaves.py` | Apply, decide, cancel, balance |
| `attendance.py` | Check-in, check-out, history |
| `chat.py` | Channels, messages, policies |
| `employees.py` | Directory, org hierarchy |
| `profiles.py` | Profile update, role management |
| `storage.py` | Upload, signed URLs, delete |
| `generic.py` | Universal CRUD for any table |

## Running Tests

```bash
uv run pytest tests -v
```

## Lint & Type Check

```bash
uv run ruff check .
uv run ruff format --check .
uv run mypy app --disable-error-code=import-untyped
```

## Deployment

Backend deploys to Google Cloud Run via GitHub Actions. See root [README.md](../README.md) for full CI/CD details.

```bash
# Manual build
docker build -t workplace-api -f Dockerfile .
docker run -p 8000:8000 --env-file .env workplace-api
```
