# AGENTS.md

## What this repo is
React 18 + TypeScript + Vite single-page app ("Markom Workplace") built as a Lovable project. It's a Workplace / HRMS app with a sidebar covering WORKSPACE (Home, Analytics, Tasks, Worksheet — a personal, table-first daily work log with multi-time entries), PROJECTS (Projects, Clients), COLLABORATION (Chat, Meetings, Files), PEOPLE (Employees, Attendance, Leave & WFH — role-gated to manager/admin), and SYSTEM (Settings). Routes: `/home`, `/analytics`, `/tasks`, `/projects`, `/projects/:id`, `/logs`, `/clients`, `/clients/:id`, `/chat`, `/files`, `/meetings`, `/team`, `/attendance`, `/leaves`, `/settings`, `/auth`, `/`.

The old Bug Tracker is **removed from the sidebar and routes**; `src/pages/{Dashboard,BugList,BugCreate,BugDetail}.tsx` and the `bugs`/`comments`/`attachments`/`activity_log` tables in the type shims remain as unrouted dead code (kept so nothing else breaks).

`README.md` is stale Lovable boilerplate — don't trust it. `.lovable/plan.md` documents past (removed) security-hardening work and no longer matches the schema.

## Commands
- `npm run dev` — dev server on **port 8080** (host `::`), not the Vite default 5173.
- `npm run dev:token-server` — local LiveKit access-token server (`server/token-server.mjs`, port 7881). Read `.env` for `LIVEKIT_URL/API_KEY/API_SECRET`; the /meetings page calls `GET /token?room=&identity=&name=` on it.
- `npm run lint` — ESLint. Note `@typescript-eslint/no-unused-vars` is **off**.
- `npm run build` / `npm run build:dev`
- `npm run test` (vitest run, jsdom) / `npm run test:watch`
- `npm run typecheck` — `tsc -p tsconfig.app.json --noEmit`. `strict` is `false` and unused locals/params are allowed. First run is slow on Windows.
- Both `package-lock.json` and `bun.lock` exist; npm or bun both work (keep `package-lock.json` in sync via `npm install`).

## Stack & backend (mock mode)
- **No backend is wired right now.** Supabase has been removed (config, migrations, `@supabase/supabase-js`) so the app can be pointed at a real backend later. The product spec mention of "FastAPI + JWT" is not implemented.
- `@/integrations/supabase/client` is a **mock data layer** (hand-written, not generated): a chainable query builder (`from`/`rpc`/`auth`/`storage`) backed by a **localStorage table store**. Reads filter/order/slice real rows; `insert`/`update`/`delete` mutate the store; auth is localStorage-backed and seeds a demo **admin** role so role-gated sections are visible. On first sign-in it auto-seeds a demo dataset (colleagues, 3 clients, projects + project channels, tasks, issues, 14 days of attendance, a company channel with messages) via `seedDemoData()` — this now also seeds `task_checklist` items and task-scoped attachments (`workplace_files.task_id`). To reset demo data, clear `localStorage` (keys `mk_mock_*`). All pages still type rows via `Tables<"table">` from `@/integrations/supabase/types`, which is a hand-maintained type-only file (no runtime dep). When the real backend lands, replace this module with a fetch-based client with the same surface and delete the seeding.
- `src/integrations/supabase/types.ts` holds the row shapes and `Tables<T>`/`Enums<T>`/`Constants` helpers. Hand-edit when schema changes (there is no codegen).

## Tasks (Planner-style)
- Both the `/tasks` page (`src/pages/Tasks.tsx`) and the ProjectDetail Tasks tab (`src/pages/ProjectDetail.tsx`) share one task UI: Board (kanban) / Grid (sortable+group-by spreadsheet) / List / Charts views, plus a right-hand `Sheet` detail pane with inline-edit fields, checklists, comments and attachments.
- Shared pieces live in `src/components/tasks/`: `types.ts` (local `Task`/`TaskBundle` shapes + `TaskCallbacks`), `TaskCard.tsx`, `BoardView.tsx`, `GridView.tsx`, `ListView.tsx`, `ChartsView.tsx`, `TaskDetailPane.tsx`, `ViewSwitcher.tsx`, and `primitives.tsx` (`AvatarStack`, `PriorityBadge`, `DueDateBadge`, `CardMeta`, `ChecklistBar`).
- Data loading is centralized in `useTasksBundle(projectId?)` (`src/hooks/use-tasks-bundle.ts`) — loads tasks (+ `task_checklist`, `task_comments`, `workplace_files`) and returns a `TaskBundle` keyed by task id; pages pass `TaskCallbacks` to mutate and call `reload()`.
- Schema note: `task_checklist` (`id, task_id, title, done, created_at`) and task attachments (`workplace_files.task_id`) are part of the task detail feature. Realtime: Tasks page subscribes to `postgres_changes` on `tasks` and forwards to `reload()`.
- Helpers added in `use-workplace.ts`: `PRIORITY_HEX`, `PRIORITY_TONE`, `STATUS_TONE`, `isOverdue`, `overdueDays`, `dueState`. Charts must use the existing `ChartContainer` wrapper (do NOT nest another `ResponsiveContainer`).
- Env: `.env` at repo root, tracked in git. No Supabase keys. LiveKit keys (`LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`) are read by the token server; the frontend reads `VITE_TOKEN_SERVER_URL` (defaults to `http://localhost:7881`).

## Auth
- Auth is local-only for now: `AuthContext` (`src/contexts/AuthContext.tsx`) drives `user`/`session` from `supabase.auth`, which persists a mock session to `localStorage`. `signIn`/`signUp` accept any email/password and create a local session; the mock seeds a demo **admin** role in `user_roles` on sign-in (so `isAdmin`/`isManager` are true in demo, showing the role-gated PEOPLE/Clients sections). Same exported interface as before (`user`, `profile`, `roles`, `isAdmin`, `isManager`, `signIn`, `signUp`, `signOut`, `refreshProfile`).
- No Google OAuth (the `lovable.auth` / `@lovable.dev/cloud-auth-js` integration was removed from `src/pages/Auth.tsx`).
- RBAC tables (`user_roles` etc.) no longer exist in a real DB; the type shims still declare them so page code compiles.

## Routing & UI conventions
- Routes: `src/App.tsx`. Nav groups: `navGroups` in `src/components/AppSidebar.tsx` — add new pages to **both**. Groups/items can carry a `roles` array (`["admin", "manager"]`) to role-gate them (Clients item, PEOPLE group). Protected pages wrap children in `<ProtectedRoute />` (redirects to `/auth`).
- UI: shadcn/ui (slate base, CSS variables), dark theme default via `next-themes`. Tailwind adds `success`, `warning`, `info`, `sidebar-*`, `severity-*` colors.
- Existing workplace pages use a dense style: tiny text (`text-[11px]`–`text-[13px]`), uppercase micro-labels, and the shared `PageShell` / `StatCard` / `SectionCard` / `Chip` / `EmptyState` components from `src/components/workplace/PageShell.tsx`. Reuse these rather than building new layout primitives.
- Data access pattern: pages call `supabase.from(...)` directly in `useEffect` and type rows as `Tables<"table">` (TanStack Query, react-hook-form, and zod are installed but largely unused). Shared helpers like `todayISO()`, `fmtTime()`, status labels live in `src/hooks/use-workplace.ts`.
- `@/*` aliases to `src/*`.

## Meetings / video calls
- `/meetings` (`src/pages/Meetings.tsx`) is a Teams-like calling surface built on LiveKit: `@livekit/components-react` `PreJoin` (pre-call mic/cam check) → `LiveKitRoom` + `VideoConference` (grid, chat, screen share, control bar). LiveKit theme CSS comes from `@livekit/components-styles` (`import "@livekit/components-styles"`) wrapped in `<div data-lk-theme="default">`.
- Flow: lobby → get token from `VITE_TOKEN_SERVER_URL` (dev token server) → `PreJoin` (standalone, do NOT nest inside `LiveKitRoom`; returns `LocalUserChoices` passed as `audio`/`video` props to `LiveKitRoom`) → `connect` on `LiveKitRoom` → `VideoConference`; `onDisconnected` resets to lobby. Room is shareable via `?room=<name>`.
- Calls start from Chat (the "Call"/"New meeting" buttons navigate to `/meetings?room=<name>`); Meetings is just the join screen. The team roster/peer Call buttons were moved to `/chat`.

## Tests
- Vitest + Testing Library, setup `src/test/setup.ts` (mocks `matchMedia`). Only a placeholder test exists (`src/test/example.test.ts`); there is **no mock-infra test yet** — the mock client in `@/integrations/supabase/client` can be used directly in tests since it needs no network.

## Gotchas
- No CI workflows in the repo.
- The old Supabase migrations/schema were deleted with the backend; `.lovable/plan.md` (stale) still describes the removed RLS work.
