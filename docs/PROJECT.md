# MarKom Workplace — Project Baseline

> **Purpose.** A single source of truth for how the MarKom Workplace codebase is currently put together — architecture, data flow, routing, UI conventions, backend API surface, env/config, and known issues. This is the baseline for any future work. Keep it updated as the project evolves.
>
> **Note on data access (guiding principle).** The frontend **never** talks to a database directly. All reads/writes (and realtime) go through the **FastAPI backend** at `VITE_API_URL`. Any realtime feature (e.g. live task/chat updates) must come from a **backend** endpoint (polling or a backend SSE/WebSocket channel) — never a direct frontend→DB connection, which is a major security risk and bypasses backend RBAC/validation.

---

## 1. What the app is

**MarKom Workplace** is an internal **HRMS / team workspace** web app ("team OS") for an Indian agency (all time-localization is IST — `Asia/Kolkata`). It is a single-page application built as a **Lovable** project. It covers tasks, projects, clients, chat, video calls/meetings, files, attendance, leave/WFH, analytics, and settings.

- Old **BugTracker** is fully **removed** from routes/sidebar, but its pages remain as unrouted dead code (see §15).
- `README.md` at repo root is **stale Lovable boilerplate** describing a fictional "BugTrackr" — do not trust it.
- `AGENTS.md` is the most accurate prior doc, but it is **partly stale** (it still describes Supabase as the data layer; see §8).

## 2. Tech stack

### Frontend (`package.json`)
- **React 18.3** + **TypeScript 5.8**, built with **Vite 5** (SWC via `@vitejs/plugin-react-swc`).
- **Routing:** `react-router-dom` v6. **State/data:** `@tanstack/react-query` (installed, largely unused); `react-hook-form` + `zod` installed but mostly unused.
- **UI:** shadcn/ui (Radix primitives, 49 components in `src/components/ui/`) + **Tailwind CSS 3.4**, `tailwindcss-animate`, `next-themes` (**dark theme default**), `lucide-react` icons, `recharts` charts, `sonner` toasts, `date-fns`, `cmdk`, `vaul`.
- **3D:** `three` / `@react-three/fiber` / `@react-three/drei` (used by `Logo3D.tsx`).
- **Video/calls:** `@livekit/components-react` + `@livekit/components-styles` + `livekit-client`.
- **Testing:** Vitest + Testing Library. **Lint:** ESLint 9 (flat config). `strict: false`, unused vars allowed.
- **Managers:** both `package-lock.json` (npm) and `bun.lock` exist; npm is primary. `@/*` → `src/*` alias (`tailwind.config.ts`, `components.json`, `tsconfig*.json`).

### Backend (`backend/`)
- **FastAPI** (Python ≥3.11) managed with **uv** (`pyproject.toml`, `uv.lock`, `.venv/`). SQLAlchemy async + asyncpg, Alembic, Pydantic v2 + pydantic-settings, `python-jose` (JWT), `passlib[bcrypt]`, `google-cloud-storage`, `resend` (email), `livekit-api`, `httpx`, `aiosqlite`. Dev tools: `pytest`, `ruff`, `mypy`.

### LiveKit token server
- `server/token-server.mjs` — standalone JWT issuer (port **7881**) reading `LIVEKIT_URL/API_KEY/API_SECRET` from root `.env`.

## 3. Repo layout (top-level)

```
backend/      FastAPI app (app/, alembic/, pyproject.toml, dev.db)
server/       LiveKit token server (token-server.mjs)
src/          React frontend
public/       static assets
dist/         build output (mounted by FastAPI in prod)
.env          root env (LiveKit keys)      .gitignore  (tracks env)
AGENTS.md     codebase guidance (slightly stale)
README.md     stale boilerplate (ignore)
PROJECT.md    this baseline doc
*.lock        npm + bun + uv lockfiles
components.json, tailwind.config.ts, vite.config.ts, tsconfig*.json, eslint.config.js, vitest.config.ts
```

## 4. Frontend architecture

```
src/
  main.tsx, App.tsx          mount + providers + all routes
  index.css                  Tailwind + CSS-variable theme
  assets/  public-static     (logo images referenced elsewhere)
  components/
    ui/                      shadcn primitives (49)
    workplace/PageShell.tsx  SHARED layout primitives (PageShell, StatCard, KpiStrip, SectionCard, Chip, EmptyState)
    tasks/                   Task UI kit (Board/Grid/List/Charts + TaskDetailPane + primitives + types)
    meetings/MeetingRoom.tsx custom LiveKit room
    AppLayout.tsx, AppSidebar.tsx, AppTopBar.tsx, ProtectedRoute.tsx, NavLink.tsx,
    ThemeToggle.tsx, MarkomLogo.tsx, Logo3D.tsx, FilePreview.tsx, StatusBadge.tsx, SeverityBadge.tsx
  pages/                     30+ route components
  contexts/                  AuthContext, CallContext, LiveCallContext
  hooks/                     use-workplace, use-tasks-bundle, use-attendance, use-analytics,
                             use-neon-charts, use-mobile, use-toast
  lib/                       api.ts (new fetch client), utils.ts
  test/                      vitest setup + placeholder test
```

**Providers (`App.tsx`):** `BrowserRouter` → `ThemeProvider` (next-themes) → `QueryClientProvider` → `AuthProvider` → `LiveCallProvider` → `CallProvider` → `<Routes>`.

## 5. Routing & navigation

### Routes (`src/App.tsx`)
- Public: `/auth`, `/` (Index), `/meet/:room` (GuestJoin), `*` (NotFound).
- **Protected** (wrapped in `<ProtectedRoute />`, redirects to `/auth`): `/home`, `/tasks`, `/projects`, `/projects/:id`, `/team`, `/attendance`, `/leaves`, `/logs` (Worksheet), `/clients`, `/clients/:id`, `/chat`, `/files`, `/meetings`, `/calendar`, `/analytics`, `/settings`.

### Sidebar nav (`src/components/AppSidebar.tsx` — `navGroups`)
Add a new page to **both** `navGroups` and `App.tsx`. Role-gating via `roles?: string[]` on a group/item.

| Group | Items | Gated |
|---|---|---|
| Workspace | Home, Analytics, My Tasks, Worksheet (`/logs`), Calendar | — |
| Projects | Projects, Clients | Clients → admin/manager |
| Collaboration | Chat, Meetings, Files | — |
| People | Employees, Attendance, Leave & WFH | whole group → admin/manager |
| System | Settings | — |

`SidebarContent` renders a workspace header (Markom logo + wordmark), the grouped nav, and a footer with user avatar/initials + sign-out. Desktop shows it as a fixed `w-52` card; mobile replaces it with a `Sheet` (left) via `AppLayout`.

## 6. UI / design system

- **Theme:** Tailwind shadcn (`tailwind.config.ts`), `darkMode: ["class"]`, CSS-variable driven. Fonts: body **Geist** (`index.css`), `sans` = Inter. `--radius: 0.375rem`. Dark default via `next-themes`.
- **Extra Tailwind colors:** `success`, `warning`, `info`, `sidebar-*`, `severity-{critical,high,medium,low}`.
- **Dense style:** tiny text (`text-[11px]`–`text-[13px]`), uppercase micro-labels, bordered card-in-card surfaces.
- **Shared primitives (`src/components/workplace/PageShell.tsx`):** `PageShell`, `StatCard`, `KpiStrip`, `SectionCard`, `Chip`, `EmptyState`. **Reuse these rather than building new layout markup.**
- **Data/stat helpers (`src/hooks/use-workplace.ts`):** `useDirectory()`, `initials()`, task status/priority/type label+color maps (`TASK_STATUSES`, `TASK_STATUS_LABELS`, `TASK_TYPE_LABELS`, `PRIORITY_TONE`, `PRIORITY_HEX`, `STATUS_TONE`), `isOverdue`/`overdueDays`/`dueState`, `todayISO()`/`nowIST()` (IST), `fmtTime()`, `daysBetween()`, `LEAVE_STATUS_LABELS`.

## 7. Backend structure

```
backend/app/
  main.py          FastAPI app; CORS; dict-driven ROUTERS registration; /health, /api/health;
                   auto-creates tables on startup + seeds default leave types (Casual 12 / Sick 12)
  core/
    config.py      pydantic-settings → reads backend/.env (database_url, jwt_secret, cors_origins, livekit_*, resend_*, gcp_*, app_url)
    security.py    JWT (HS256), pbkdf2 hashing, get_current_user, require_roles
    roles.py       RBAC hierarchy admin > manager > team_lead > employee; EMPLOYEE_BLOCKED_TABLES / ADMIN_ONLY_WRITE_TABLES / TEAM_LEAD_BLOCKED_TABLES
    ist.py         IST time helpers     exceptions.py
  db/              async engine/session, base
  models/          user.py, project.py, task.py, workplace.py, hr.py, audit.py  (~30 tables)
  routers/         generic.py, auth.py, profiles.py, employees.py, livekit.py,
                   chat.py, storage.py, rpc.py, meetings.py, leaves.py, audit.py
  services/seed.py optional demo seed
  alembic/         migrations scaffold
```

**Convention:** backend uses **dict-driven dispatch** everywhere (RPC maps, status maps, router registration, CORS origins, bucket maps) and enforces **RBAC server-side** in the generic router. `get_current_user` returns `{user_id, profile, roles, role, payload}`.

## 8. Data layer & API surface  ⚠ (Supabase removal — see §14)

### Current client: `src/lib/api.ts`
fetch-based client against `VITE_API_URL` (default `http://localhost:8000`), Bearer token from `localStorage["mk_token"]`. Auth helpers: `authHeaders()`, `getToken()`, `buildQuery()`.

| Function | HTTP | Endpoint |
|---|---|---|
| `apiList(table, query?, single?)` | GET | `/api/g/{table}` |
| `apiCreate(table, payload)` | POST | `/api/g/{table}` |
| `apiUpdate(table, query, payload)` | PATCH | `/api/g/{table}?{query}` |
| `apiDelete(table, query)` | DELETE | `/api/g/{table}?{query}` |
| `apiRpc(name, payload)` | POST | `/api/rpc/{name}` |
| `apiUpload` / `apiSignedUrl` / `apiStorageRemove` | POST/GET | `/api/storage/{bucket}/upload`, `/signed-url` |
| `apiUploadTaskFile` / `openSignedFile` | — | task-scoped file helpers |
| `apiSignUp` / `apiUpdatePassword` | POST | `/api/auth/signup`, `/api/auth/reset-password` |

`buildQuery` maps PostgREST-style operators: `eq__`, `neq__`, `gt__`, `gte__`, `lt__`, `lte__`, `in__`, plus `order`, `limit`, `single`.

### Backend endpoints used by the app
- **Generic CRUD** `/api/g/{table}` — `TABLE_MAP` in `backend/app/routers/generic.py` (~27 tables incl. `tasks`, `projects`, `clients`, `attendance`, `leave_*`, `meetings`, `messages`, `channels`, `channels_members`, `notifications`, `workplace_files`, `daily_logs`, `profiles`, `issues`, `company_holidays`, etc.).
- **RPC** `/api/rpc/{name}` — e.g. `get_team_members`, `has_role`.
- **Storage** `/api/storage/{bucket}/upload` + `/signed-url` — GCS buckets `markom-avatars` / `markom-workplace-files`, with **local-disk fallback** `backend/uploads/` when GCP creds absent.
- **Auth** `/api/auth/signup`, `/api/auth/reset-password`.
- **LiveKit** `/api/livekit/token`, `/api/livekit/recording/start|stop`, `/api/livekit/guest/knock`, `/api/livekit/guest/room/{room}`.
- **Meetings** `/api/meetings` (schedule/list/calendar), `/api/meetings/{id}`, `/api/meetings/{id}/end`, `/api/meetings/{id}/attendance`, `/api/calls/direct` (ringing, incl. `room_override`), guest knock host side `/api/meetings/{room}/knocks`, `/api/knocks/{id}/decide`, `/api/calendar/events`.
- **Leaves** `/api/leaves/apply` (validates, WFH short-circuit, auto-provisions `LeaveBalance`, overlap check, notifications).

## 9. Auth

`src/contexts/AuthContext.tsx` exposes `user`/`session`/`profile`/`roles`/`isAdmin`/`isManager`/`signIn`/`signUp`/`signOut`/`refreshProfile`. Signs into the API (stores `mk_token`, `mk_user`), seeds a demo **admin** role so role-gated sections are visible. No OAuth. Backend handles `/api/auth/*`.

## 10. Meetings / video calls (LiveKit)

- `/meetings` (`src/pages/Meetings.tsx`): lobby → token → join → custom room.
- **`src/components/meetings/MeetingRoom.tsx`** is a **custom** LiveKit room (NOT the default `VideoConference`): per-participant grid tiles, active-speaker ring, auto-hiding control dock, **in-call chat over LiveKit `DataChannel`**, People panel with **guest-knock lobby** (host admits/denies via `/api/knocks/{id}/decide`), host-only **recording** (`/api/livekit/recording/start|stop`), invite teammates (`/api/calls/direct`) and copy guest link (`/meet/:room`).
- **`src/contexts/LiveCallContext.tsx`** holds the global `LiveKitRoom` (full-screen or minimized PiP widget); **`CallContext.tsx`** handles incoming-call ring/answer.
- **`src/pages/GuestJoin.tsx`** → `/meet/:room` guest ask-to-join lobby.
- Dev token server: `npm run dev:token-server` (7881); `LiveCallContext` falls back to it when the backend token call fails.

## 11. Tasks (Planner-style)

Shared by `/tasks` (`Tasks.tsx`) and the ProjectDetail Tasks tab (`ProjectDetail.tsx`).

- Views: **Board** (kanban) / **Grid** (sortable, group-by) / **List** / **Charts** + a right-hand **Sheet** detail pane with inline-edit fields, checklists, comments, attachments.
- Shared components in `src/components/tasks/`: `types.ts`, `TaskCard.tsx`, `BoardView.tsx`, `GridView.tsx`, `ListView.tsx`, `ChartsView.tsx`, `TaskDetailPane.tsx`, `ViewSwitcher.tsx`, `primitives.tsx` (`AvatarStack`, `PriorityBadge`, `DueDateBadge`, `CardMeta`, `ChecklistBar`).
- Data loading centralized in `useTasksBundle(projectId?)` (`src/hooks/use-tasks-bundle.ts`) → returns a `TaskBundle` keyed by task id; pages pass `TaskCallbacks` to mutate and call `reload()`.
- Schema: `tasks`, `task_checklist` (`id, task_id, title, done, created_at`), `task_comments`, `task_updates`, `task_code_snippets`, task attachments (`workplace_files.task_id`). Charts must use the existing `ChartContainer` wrapper (do not nest another `ResponsiveContainer`).

## 12. Other modules (one-liners)

- **Home** (`Home.tsx`): dashboard — KPIs, upcoming, recent.
- **Analytics** (`Analytics.tsx`): recharts, neon-chart helpers.
- **Worksheet / DailyLogs** (`DailyLogs.tsx`): personal, table-first daily work log with multi-time entries.
- **Chat** (`Chat.tsx`): channels + DMs; hosts "Call"/"New meeting" buttons → `/meetings?room=<name>`, plus peer Call buttons.
- **Files** (`Files.tsx`, `FilePreview.tsx`): storage viewer.
- **Team/Employees** (`Team.tsx`), **Attendance** (`Attendance.tsx`), **Leaves** (`Leaves.tsx`), **Clients** (`Clients.tsx`, `ClientDetail.tsx`), **Projects** (`Projects.tsx`, `ProjectDetail.tsx`), **Calendar** (`Calendar.tsx`), **Settings** (`Settings.tsx`).
- Dead/unrouted: `Dashboard.tsx`, `BugList.tsx`, `BugCreate.tsx`, `BugDetail.tsx`, `Landing.tsx` (kept so nothing else breaks; see §14/§15).

## 13. Env & config values

- Frontend dev: Vite port **8080**, host `::` (`vite.config.ts`).
- API base: `VITE_API_URL` → `http://localhost:8000` (default in `api.ts`, `AuthContext.tsx`, `LiveCallContext.tsx`, `Meetings.tsx`, `GuestJoin.tsx`).
- Token server URL: `VITE_TOKEN_SERVER_URL` → `http://localhost:7881`.
- Root `.env`: `LIVEKIT_URL` (`wss://workplace-yeaeaiuu.livekit.cloud`), `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`.
- `backend/.env`: LiveKit cloud `wss://markom-workspace-76cukbnp.livekit.cloud`, Neon Postgres `...neon.tech/workspace`, GCP bucket names, CORS origins `localhost:8080/8081/5173`, JWT expiry 864000s (10 days).

## 14. Supabase removal — current state (important)

Supabase has been **fully removed** from the backend and the app. Historically: real Supabase → **local mock layer** (localStorage) → **FastAPI proxy** that kept the `supabase` surface — and finally the app moved to the direct `src/lib/api.ts` client. `src/integrations/supabase/` is **deleted on disk** (and gone from the directory tree).

**In-progress / incomplete pieces that mean the tree does not currently build:**

- **Runtime references to the deleted client (`@/integrations/supabase/client`):**
  - `src/pages/Tasks.tsx` — `import { supabase }` (line 2) + a `postgres_changes` realtime `channel` subscription (lines ~69–74). The backend has **no** realtime/WebSocket endpoint.
  - `src/pages/Chat.tsx` — `supabase.auth.getSession()` in the `startCall` ringing path (line ~109); replaceable with `getToken()`/`authHeaders()` from `src/lib/api.ts`.
- **Type shim references (`@/integrations/supabase/types`):** ~28 files `import type { Tables }` (and a few `Enums`/`Constants`), but there is **no replacement definition** in the tree. `Tables<>`/`Enums<>`/`Constants` are exported by the now-deleted `src/integrations/supabase/types.ts`.
- `src/components/AppTopBar.tsx` is **already migrated** (uses `apiUpdate("notifications", ...)`; zero supabase refs). `CallContext.tsx` is already on `apiUpdate`.

**Deletion is uncommitted:** HEAD still contains `src/integrations/supabase/{client,types}.ts`, so a fresh `git checkout` of HEAD is self-consistent; the working tree is mid-migration.

**Decision (per project owner):** the app must never connect the frontend to a database — everything, including realtime, goes through FastAPI. So:
- `Tasks.tsx` realtime → a **backend** source: poll `/api/g/tasks` on an interval, or add a FastAPI SSE/WebSocket channel. No direct DB access.
- Chat/auth → use `getToken()`/`authHeaders()` from `src/lib/api.ts`, not `supabase.auth`.

## 15. Known issues / gotchas

- **No CI workflows** in the repo.
- `README.md` is stale Lovable/BugTrackr boilerplate. `AGENTS.md` is mostly accurate but says "no backend wired" and treats Supabase as the data layer — both outdated.
- `.lovable/plan.md` is a stale plan for removed Supabase RLS work.
- `@typescript-eslint/no-unused-vars` is off; `strict` is false; unused locals/params are allowed. First `npm run typecheck` is slow on Windows.
- Old bug-tracker pages (Dashboard/BugList/BugCreate/BugDetail) and `StatusBadge`/`SeverityBadge` are unrouted dead code, kept so nothing breaks. They are the only consumers of `Enums<"bug_status">`/`Enums<"bug_severity">` and `Tables<"bugs">`.
- No mock-data split-brain anymore: both reads and writes hit the real FastAPI backend.

## 16. How to run

```sh
# Backend (FastAPI, port 8000)
cd backend && uv sync
cp .env.example .env            # fill DATABASE_URL, JWT_SECRET, GCP_*, LIVEKIT_*
uv run alembic upgrade head
uv run python -m app.services.seed   # optional demo seed
uv run uvicorn app.main:app --reload --port 8000

# LiveKit token server (port 7881) — separate terminal
npm run dev:token-server

# Frontend (port 8080) — another terminal
npm run dev        # VITE_API_URL=http://localhost:8000 by default

# Checks
npm run lint       # ESLint
npm run test       # vitest + jsdom (only a placeholder test)
npm run typecheck  # tsc -p tsconfig.app.json --noEmit (currently FAILS — see §14)
npm run build      # prod build → dist/ (mounted by FastAPI when present)
```
