# Backend Optimization Phases

## Phase 1 — Infrastructure (DONE)
- Redis connection pool (`services/redis.py`)
- DB session pool tuning (`db/session.py`: pool_size=20, max_overflow=40)
- Cache service with L1 (TTLCache) + L2 (Redis) (`services/cache.py`)
- Cache keys centralized in `CacheKeys` class
- Cache invalidation by table name via `INVALIDATION_MAP`
- Dependencies: `redis>=5.0`, `cachetools>=5.3`
- Config: Redis URL, 7 cache TTL settings in `core/config.py`
- Response timing middleware in `main.py`

## Phase 2 — Service Layer (IN PROGRESS)
- Create `services/redis.py` — Redis client (init/close/get)
- Create `services/db.py` — DB session helper (get_db/get_session)
- Create `services/cache.py` — L1+L2 cache + keys + invalidation (all-in-one)
- Create `services/README.md` — this file
- Update imports in all files that used old `app/utils/cache.py` paths

## Phase 3 — Security (cached user lookup)
- `core/security.py`: Replace 2 DB calls per request with cached user+roles
- Target: 2 queries → 1 cached lookup per auth request

## Phase 4 — Auth (signin optimization)
- `routers/auth.py`: Cache user profile+roles on signin
- Target: 3 queries → 1 cached query

## Phase 5 — Chat (N+1 fix)
- `routers/chat.py`: Batch channel member queries
- Target: N+1 → single query

## Phase 6 — Employees (JOIN optimization)
- `routers/employees.py`: Single JOIN query instead of 2 separate queries

## Phase 7 — Generic (cache reads + invalidation)
- `routers/generic.py`: Cache list reads, invalidate on writes

## Phase 8 — Remaining routers
- `routers/leaves.py`, `meetings.py`, `profiles.py`, `projects.py`: Cache reads, invalidate on writes

## Phase 9 — Background email
- `utils/notifications.py`: `asyncio.create_task` for Resend email (non-blocking)

## Phase 10 — Verify + Fix CI
- ruff lint, ruff format, mypy, pytest
- Fix: projects.py import sort, generic.py mypy errors

## Phase 11 — GitHub Actions CI
- Create `.github/workflows/ci.yml`
- Commit + push all changes
