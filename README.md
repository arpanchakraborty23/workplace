# MarKom Workplace

Full-stack workplace management platform — HRMS, project management, team collaboration, and real-time video calls.

**Production:** [workspace.markom.co.in](https://workspace.markom.co.in)

---

## Stack

| Layer | Technology |
|-------|-----------|
| Frontend | React 18, TypeScript, Vite, Tailwind CSS, shadcn/ui |
| Backend | FastAPI, SQLAlchemy (async), PostgreSQL, Alembic |
| Auth | JWT (email/password), role-based access (admin / manager / team_lead / employee) |
| Video | LiveKit Cloud (WebRTC) |
| Email | Resend |
| Storage | Google Cloud Storage (avatars, files, recordings) |
| Frontend deploy | **Netlify** — connected to `main` branch, auto-deploys on push |
| Backend deploy | **Google Cloud Run** — via GitHub Actions → Artifact Registry → Cloud Run |
| Domain | **workspace.markom.co.in** — Netlify manages frontend, Cloud Run provides backend API |

---

## Architecture

```
workspace.markom.co.in          ← Netlify (React SPA)
        │
        ├── /api/*              ← proxied to Cloud Run backend
        │
        └── Static assets       ← served from Netlify CDN

https://my-api-xxxx.run.app     ← Cloud Run (FastAPI)
        │
        ├── PostgreSQL          ← Neon / Cloud SQL
        ├── LiveKit Cloud       ← WebRTC video calls
        ├── Resend              ← Transactional email
        └── GCP Storage         ← Avatars, files, recordings
```

---

## Project Structure

```
workplace/
├── frontend/               ← React SPA (Vite)
│   ├── src/
│   │   ├── components/     ← UI components (shadcn/ui, tasks, meetings)
│   │   ├── contexts/       ← Auth, Call, Theme providers
│   │   ├── hooks/          ← Custom hooks (workplace, tasks, notifications)
│   │   ├── lib/            ← API client, db types, utils
│   │   ├── pages/          ← Route pages (Home, Tasks, Team, Settings, etc.)
│   │   └── test/           ← Vitest setup + tests
│   ├── package.json
│   └── .env                ← VITE_API_URL
│
├── backend/                ← FastAPI server
│   ├── app/
│   │   ├── core/           ← Config, security, JWT
│   │   ├── db/             ← Session, base model
│   │   ├── models/         ← SQLAlchemy models (User, Task, Meeting, Leave, etc.)
│   │   ├── routers/        ← API endpoints (auth, tasks, meetings, leaves, etc.)
│   │   ├── schemas/        ← Pydantic request/response schemas
│   │   ├── services/       ← Business logic (GCP storage, LiveKit, email)
│   │   └── utils/          ← Shared helpers (notifications)
│   ├── Dockerfile          ← Multi-stage build (Python 3.13 + uv)
│   ├── entrypoint.sh       ← Gunicorn + Uvicorn workers
│   ├── pyproject.toml      ← Dependencies (uv/pip)
│   └── .env                ← DATABASE_URL, JWT_SECRET, LiveKit, Resend keys
│
├── .github/workflows/      ← CI/CD
│   ├── ci.yml              ← Lint, typecheck, test (on push/PR to main)
│   ├── cd.yml              ← Docker build + security scan
│   └── deploy.yml          ← Push to Artifact Registry → deploy to Cloud Run
│
├── package.json            ← Root convenience scripts
├── AGENTS.md               ← Project memory for AI agents
├── DEPLOYMENT.md           ← Full deployment guide
└── README.md               ← This file
```

---

## Features

- **Home** — Daily overview, recordings, quick actions
- **Tasks** — Kanban board, grid, list, charts views with checklists, comments, attachments
- **Projects** — Project management with task boards per project
- **Clients** — Client directory and management
- **Chat** — Real-time team messaging with Direct/Group/Project channels
- **Meetings** — LiveKit-powered video calls with screen share, chat, recording, guest knock-to-join
- **Files** — Centralized file management with preview
- **Team** — Employee directory with org chart, roles, reporting structure
- **Attendance** — Daily check-in/out, monthly calendar, admin overview
- **Leaves & WFH** — Leave/WFH requests with approval workflow, balance tracking, holiday calendar
- **Worksheet** — Personal daily work log with time entries
- **Analytics** — Team productivity, task completion, attendance charts
- **Settings** — Profile, notifications (in-app sound + email toggles), team admin (block/unblock), leave management, general preferences

---

## Local Development

### Prerequisites

- Node.js 18+ ([install with nvm](https://github.com/nvm-sh/nvm#installing-and-updating))
- Python 3.13+
- [uv](https://docs.astral.sh/uv/getting-started/installation/) (Python package manager)
- PostgreSQL (local or Neon)

### Frontend

```bash
cd frontend
cp .env.example .env        # set VITE_API_URL=http://localhost:8000
npm install
npm run dev                  # http://localhost:8080
```

### Backend

```bash
cd backend
cp .env.example .env        # configure DATABASE_URL, JWT_SECRET, etc.
uv sync
uv run uvicorn app.main:app --reload --port 8000
```

### Available Scripts (from root)

```bash
npm run dev          # Start frontend dev server
npm run build        # Build frontend for production
npm run typecheck    # TypeScript type checking
npm run lint         # ESLint
npm run test         # Run Vitest tests
```

---

## Deployment

### Frontend → Netlify

1. Connect repo to Netlify
2. Set **build directory** to `frontend`
3. Set **build command** to `npm run build`
4. Set **publish directory** to `frontend/dist`
5. Add environment variable: `VITE_API_URL=https://my-api-xxxx.run.app`
6. Enable auto-deploy on `main` branch push
7. Add custom domain: **workspace.markom.co.in**
8. Netlify provisions SSL automatically

### Backend → Cloud Run

See [DEPLOYMENT.md](./DEPLOYMENT.md) for the full guide.

Quick summary:

1. Enable GCP APIs (Artifact Registry, Cloud Run, IAM)
2. Create Artifact Registry repo: `gcloud artifacts repositories create cloud-run --repository-format=docker --location=asia-south1`
3. Set up Workforce Identity Federation for GitHub Actions
4. Add GitHub repo variables: `GCP_PROJECT_ID`, `WIF_PROVIDER`, `WIF_SERVICE_ACCOUNT`
5. Add GitHub secrets: `DATABASE_URL`, `JWT_SECRET`, `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`, `RESEND_API_KEY`
6. Push to `main` — CI runs tests, CD builds Docker image, Deploy pushes to Artifact Registry and deploys to Cloud Run

---

## Environment Variables

### Frontend (`frontend/.env`)

| Variable | Description |
|----------|-------------|
| `VITE_API_URL` | Backend API URL (e.g. `https://my-api-xxxx.run.app`) |

### Backend (`backend/.env`)

| Variable | Required | Description |
|----------|----------|-------------|
| `DATABASE_URL` | Yes | PostgreSQL connection string (asyncpg) |
| `JWT_SECRET` | Yes | Secret for signing JWT tokens |
| `JWT_EXPIRY` | No | Token TTL in seconds (default: 864000) |
| `CORS_ORIGINS` | Yes | Comma-separated allowed origins |
| `LIVEKIT_URL` | Yes | LiveKit WebSocket URL (`wss://...`) |
| `LIVEKIT_API_KEY` | Yes | LiveKit API key |
| `LIVEKIT_API_SECRET` | Yes | LiveKit API secret |
| `RESEND_API_KEY` | No | Resend API key for emails |
| `RESEND_FROM_EMAIL` | No | Sender email address |
| `APP_URL` | Yes | Public backend URL |
| `GCP_PROJECT_ID` | Yes | GCP project for storage |
| `GCP_BUCKET_AVATARS` | No | Avatars bucket (default: `markom-avatars`) |
| `GCP_BUCKET_FILES` | No | Files bucket (default: `markom-workplace-files`) |

---

## License

Private — MarKom
