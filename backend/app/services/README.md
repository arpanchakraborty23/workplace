# Backend Services

Business logic layer for MarKom Workplace API.

## Services

| File | Purpose |
|------|---------|
| `redis.py` | Redis async client with connection pool. Auto-connects to Redis Cloud in production. |
| `db.py` | Async PostgreSQL session helper. Pool: 20 connections, 40 overflow. |
| `cache.py` | Two-level cache: L1 (in-memory TTLCache) + L2 (Redis). Centralized cache keys and invalidation. |
| `storage.py` | Google Cloud Storage operations (upload, signed URLs, delete). Local fallback for dev. |
| `livekit.py` | LiveKit video call token generation and room management. |
| `email.py` | Resend transactional email via asyncio (non-blocking). |
| `seed.py` | Demo data seeder — colleagues, clients, projects, tasks, attendance, chat messages. |

## Caching Strategy

```
Request → L1 (TTLCache, per-process, fast) → L2 (Redis, shared across instances) → DB
```

- **L1**: In-memory, 60-1800s TTL depending on entity
- **L2**: Redis Cloud, shared across Cloud Run instances
- **Invalidation**: Write operations invalidate both L1 and L2 by table name
- **Cache keys**: Centralized in `CacheKeys` class

### Cache TTLs

| Entity | TTL |
|--------|-----|
| User profile | 60s |
| Permissions | 300s |
| Clients | 300s |
| Projects | 300s |
| Employees | 600s |
| Roles | 1800s |
| Chat | 60s |

## Performance Optimizations

- **Auth**: Single JOIN query (User + Profile + Role) instead of 3 separate queries
- **Employees**: JOIN optimization (2 queries → 1)
- **Chat channels**: Batch query for membership (fixed N+1)
- **Background email**: `asyncio.create_task` for non-blocking Resend sends
- **DB pool**: 20 connections, 40 overflow, pre_ping enabled

## Running

```bash
cd backend
uv sync
uv run uvicorn app.main:app --reload --port 8000
```
