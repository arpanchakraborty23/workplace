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

## Phase 2 — Service Layer (DONE)
- `services/redis.py` — Redis client (init/close/get)
- `services/db.py` — DB session helper (get_db/get_session)
- `services/cache.py` — L1+L2 cache + keys + invalidation (all-in-one)
- Removed old `utils/cache.py`, `utils/redis.py`, `utils/cache_keys.py`, `utils/cache_invalidation.py`

## Phase 3 — Security (DONE)
- `core/security.py`: Replaced 2 DB calls per request with cached lookup
- Single JOIN query on cache miss
- Cache TTL: 5 minutes

## Phase 4 — Auth (DONE)
- `routers/auth.py`: Optimized signin (3→1 queries)
- Single JOIN query: UserAccount + Profile + UserRole
- Cache user on signin for future requests

## Phase 5 — Chat (DONE)
- `routers/chat.py`: Fixed N+1 in channels list
- Single batch query for channel membership
- Cache membership set for 2 minutes

## Phase 6 — Employees (DONE)
- `routers/employees.py`: JOIN optimization
- list_employees: 2 queries → 1 JOIN
- get_employee: 2 queries → 1 JOIN
- org_hierarchy: 2 queries → 1 JOIN
- Cache employee list for 2 minutes

## Phase 7 — Generic (DONE)
- `routers/generic.py`: Cache-aside + invalidation
- Cache list reads with table+query params key
- TTL: 2 minutes
- Invalidate on insert/update/delete

## Phase 8 — Remaining Routers (DONE)
- `routers/leaves.py`: Invalidate on apply/decide/cancel
- `routers/meetings.py`: Invalidate on create/update/delete
- `routers/profiles.py`: Invalidate on profile update/role update

## Phase 9 — Background Email (DONE)
- `utils/notifications.py`: asyncio.create_task for Resend email (non-blocking)

## Phase 10 — Verify (DONE)
- ruff lint: all checks passed
- ruff format: all files unchanged
- mypy: 0 errors (44 files checked)
- pytest: 14 tests passing

## Phase 11 — CI/CD (DONE)
- `.github/workflows/cicd.yml` already exists with:
  - Lint, format, mypy, pytest
  - Docker build + deploy to Cloud Run
  - Trivy security scanning
