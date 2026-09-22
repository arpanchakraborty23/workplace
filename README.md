# MarKom Workplace

A modern internal workspace for teams to collaborate, track work, and manage operations from a single dashboard.

**Production:** [workplace.markom.co.in](https://workplace.markom.co.in)  
**Business Product Document & Visual Walkthrough:** [PRODUCT_OVERVIEW.md](docs/PRODUCT_OVERVIEW.md) | [Word Document (.docx)](docs/PRODUCT_OVERVIEW.docx)  
**Technology & Tools Stack:** [TOOLS_STACK.md](docs/TOOLS_STACK.md)

---

## Overview

MarKom Workplace is an all-in-one workplace management platform combining HRMS, project management, team collaboration, and real-time video calls. Built for small to mid-size teams who need a single place for everything work-related.

### Key Capabilities

| Area | What it does |
|------|-------------|
| **Attendance** | Daily check-in / check-out, late detection, WFH tracking, monthly history |
| **Tasks** | Kanban, Grid, List, Charts views with checklists, comments, and file attachments |
| **Projects** | Project dashboards with progress, timelines, team overview, and reports |
| **Clients** | Client directory with linked projects and documents |
| **Leaves & WFH** | Apply, approve, balance tracking, holiday calendar, calendar view |
| **Daily Logs** | Personal work log with time entries and file attachments |
| **Chat** | Real-time messaging with channels, direct messages, and file sharing |
| **Meetings** | LiveKit-powered video calls with screen share, recording, guest join |
| **Files** | Upload, organize, preview (docs, images, code, sheets), share to projects/chat |
| **Team** | Employee directory, org chart, roles, reporting structure |
| **Analytics** | Attendance trends, task completion, project progress charts |
| **Settings** | Profile, company policies, admin controls |

---

## Roles

| Role | Access |
|------|--------|
| **Admin** | Full access — team, settings, clients, leaves, everything |
| **Manager** | Projects, clients, team attendance, leave approvals |
| **Employee** | Own tasks, logs, attendance, leaves, chat, files |

---

## Tech Stack

| Layer | Technology |
|-------|-----------|
| Frontend | React 18, TypeScript, Vite, Tailwind CSS, shadcn/ui |
| Backend | FastAPI, SQLAlchemy (async), PostgreSQL, Alembic |
| Auth | JWT (email/password), role-based access |
| Video | LiveKit Cloud (WebRTC) |
| Email | Resend |
| Storage | Google Cloud Storage |
| Cache | Redis Cloud v8.6 |
| Frontend deploy | Netlify |
| Backend deploy | Google Cloud Run (auto-scales to zero) |

---

## Architecture

```
workplace.markom.co.in          ← Netlify (React SPA)
        │
        ├── /api/*              ← proxied to Cloud Run backend
        │
        └── Static assets       ← served from Netlify CDN

https://workplace-api-xxxx.run.app  ← Cloud Run (FastAPI)
        │
        ├── PostgreSQL          ← Neon (serverless Postgres)
        ├── Redis Cloud         ← Caching (L1 + L2)
        ├── LiveKit Cloud       ← WebRTC video calls
        ├── Resend              ← Transactional email
        └── GCP Storage         ← Avatars, files, recordings
```

---

## Project Structure

```
workplace/
├── frontend/                   ← React SPA (Vite)
│   ├── src/
│   │   ├── components/         ← UI components (shadcn, tasks, meetings, chat)
│   │   ├── contexts/           ← Auth, LiveCall, Theme providers
│   │   ├── hooks/              ← Custom hooks (workplace, tasks, optimistic updates)
│   │   ├── lib/                ← API client, DB types, shared helpers
│   │   ├── pages/              ← Route pages (Home, Tasks, Team, Settings, etc.)
│   │   └── test/               ← Vitest setup + tests
│   ├── package.json
│   └── vite.config.ts
│
├── backend/                    ← FastAPI server
│   ├── app/
│   │   ├── core/               ← Config, security, JWT
│   │   ├── db/                 ← Session, base model, pool tuning
│   │   ├── models/             ← SQLAlchemy models
│   │   ├── routers/            ← API endpoints
│   │   ├── schemas/            ← Pydantic request/response schemas
│   │   ├── services/           ← Business logic (storage, LiveKit, email, cache)
│   │   └── utils/              ← Shared helpers (notifications)
│   ├── tests/                  ← Pytest test suite (14 tests)
│   ├── Dockerfile              ← Multi-stage build (Python 3.13 + uv)
│   ├── entrypoint.sh           ← Uvicorn startup
│   └── pyproject.toml          ← Dependencies (uv)
│
├── .github/workflows/
│   ├── ci.yml                  ← PR checks: ruff, mypy, pytest, tsc
│   ├── cd.yml                  ← Deploy: Docker build, Trivy scan, Cloud Run
│   └── dependabot.yml          ← Weekly dependency updates
│
├── build-frontend.sh           ← Build frontend dist
├── AGENTS.md                   ← Project memory for AI agents
└── README.md                   ← This file
```

---

## Local Development

### Prerequisites

- Node.js 18+
- Python 3.13+
- [uv](https://docs.astral.sh/uv/getting-started/installation/) (Python package manager)
- PostgreSQL (local or Neon)

### Frontend

```bash
cd frontend
npm install
npm run dev                  # http://localhost:8080
```

### Backend

```bash
cd backend
uv sync
cp .env.example .env        # configure DATABASE_URL, JWT_SECRET, etc.
uv run uvicorn app.main:app --reload --port 8000
```

### Run All Checks

```bash
# Backend
cd backend
uv run ruff check .
uv run ruff format --check .
uv run mypy app --disable-error-code=import-untyped
uv run pytest tests -v

# Frontend
cd frontend
npx tsc --noEmit
npm run lint
```

---

## CI/CD Pipeline

### On every PR to main

1. **Ruff** — lint + format check
2. **MyPy** — type checking
3. **Pytest** — 14 tests
4. **TypeScript** — frontend type check

### On merge to main

1. Docker image built and scanned (Trivy)
2. Pushed to Artifact Registry
3. Deployed to Cloud Run (auto-scales to zero)

---

## Environment Variables

### Frontend (`frontend/.env`)

| Variable | Description |
|----------|-------------|
| `VITE_API_URL` | Backend API URL |
| `VITE_TOKEN_SERVER_URL` | LiveKit token server (default: `http://localhost:7881`) |

### Backend (`backend/.env`)

| Variable | Required | Description |
|----------|----------|-------------|
| `DATABASE_URL` | Yes | PostgreSQL connection string |
| `JWT_SECRET` | Yes | Secret for signing JWT tokens |
| `JWT_EXPIRY` | No | Token TTL in seconds (default: 864000) |
| `CORS_ORIGINS` | Yes | Comma-separated allowed origins |
| `REDIS_URL` | Yes | Redis connection string |
| `LIVEKIT_URL` | Yes | LiveKit WebSocket URL |
| `LIVEKIT_API_KEY` | Yes | LiveKit API key |
| `LIVEKIT_API_SECRET` | Yes | LiveKit API secret |
| `RESEND_API_KEY` | No | Resend API key for emails |
| `APP_URL` | Yes | Public backend URL |
| `GCP_PROJECT_ID` | Yes | GCP project for storage |
| `GCP_BUCKET_AVATARS` | No | Avatars bucket |
| `GCP_BUCKET_FILES` | No | Files bucket |

---

## License

Private — MarKom
# Athyba
