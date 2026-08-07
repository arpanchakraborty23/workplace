# AGENTS.md

## What this repo is
React 18 + TypeScript + Vite single-page app ("Markom Workplace") built as a Lovable project. It ships two product surfaces in one app, sharing the same sidebar/routes:
- **Bug Tracker** (original): `/dashboard`, `/bugs`, `/bugs/new`, `/analytics` — full bug lifecycle with severity/SLA.
- **Workplace / HRMS modules** (current focus): `/home`, `/tasks`, `/projects`, `/logs`, `/team`, `/attendance`, `/leaves`, `/files`, `/meetings`.

`README.md` is stale Lovable boilerplate describing only the bug tracker — don't trust it. `.lovable/plan.md` documents past security-hardening work (RLS policy tightening, `get_team_members()` RPC) that still shapes the schema.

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
- `@/integrations/supabase/client` is now a **mock data layer** (hand-written, not generated): a chainable query builder that resolves every read to `[]`/`null`, plus localStorage-backed `auth` (sign-in/sign-up/sign-out) and no-op `storage`. It intentionally mirrors the old Supabase surface (`from`, `rpc`, `auth`, `storage`) so pages unchanged. All pages still type rows via `Tables<"table">` from `@/integrations/supabase/types`, which is a hand-maintained type-only file (no runtime dep). When the real backend lands, replace this module with a fetch-based client with the same surface.
- `src/integrations/supabase/types.ts` holds the row shapes and `Tables<T>`/`Enums<T>`/`Constants` helpers. Hand-edit when schema changes (there is no codegen).
- Env: `.env` at repo root, tracked in git. No Supabase keys. LiveKit keys (`LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`) are read by the token server; the frontend reads `VITE_TOKEN_SERVER_URL` (defaults to `http://localhost:7881`).

## Auth
- Auth is local-only for now: `AuthContext` (`src/contexts/AuthContext.tsx`) drives `user`/`session` from `supabase.auth`, which persists a mock session to `localStorage`. `signIn`/`signUp` accept any email/password and create a local session; `roles` is empty (so `isAdmin`/`isManager` are false) until a backend supplies them. Same exported interface as before (`user`, `profile`, `roles`, `isAdmin`, `isManager`, `signIn`, `signUp`, `signOut`, `refreshProfile`).
- No Google OAuth (the `lovable.auth` / `@lovable.dev/cloud-auth-js` integration was removed from `src/pages/Auth.tsx`).
- RBAC tables (`user_roles` etc.) no longer exist in a real DB; the type shims still declare them so page code compiles.

## Routing & UI conventions
- Routes: `src/App.tsx`. Nav groups: `navGroups` in `src/components/AppSidebar.tsx` — add new pages to **both**. Protected pages wrap children in `<ProtectedRoute />` (redirects to `/auth`).
- UI: shadcn/ui (slate base, CSS variables), dark theme default via `next-themes`. Tailwind adds `success`, `warning`, `info`, `sidebar-*`, `severity-*` colors.
- Existing workplace pages use a dense style: tiny text (`text-[11px]`–`text-[13px]`), uppercase micro-labels, and the shared `PageShell` / `StatCard` / `SectionCard` / `Chip` / `EmptyState` components from `src/components/workplace/PageShell.tsx`. Reuse these rather than building new layout primitives.
- Data access pattern: pages call `supabase.from(...)` directly in `useEffect` and type rows as `Tables<"table">` (TanStack Query, react-hook-form, and zod are installed but largely unused). Shared helpers like `todayISO()`, `fmtTime()`, status labels live in `src/hooks/use-workplace.ts`.
- `@/*` aliases to `src/*`.

## Meetings / video calls
- `/meetings` (`src/pages/Meetings.tsx`) is a Teams-like calling surface built on LiveKit: `@livekit/components-react` `PreJoin` (pre-call mic/cam check) → `LiveKitRoom` + `VideoConference` (grid, chat, screen share, control bar). LiveKit theme CSS comes from `@livekit/components-styles` (`import "@livekit/components-styles"`) wrapped in `<div data-lk-theme="default">`.
- Flow: lobby → get token from `VITE_TOKEN_SERVER_URL` (dev token server) → `PreJoin` (standalone, do NOT nest inside `LiveKitRoom`; returns `LocalUserChoices` passed as `audio`/`video` props to `LiveKitRoom`) → `connect` on `LiveKitRoom` → `VideoConference`; `onDisconnected` resets to lobby. Room is shareable via `?room=<name>`.
- The team roster on the page is a static demo list until the real directory backend exists.

## Tests
- Vitest + Testing Library, setup `src/test/setup.ts` (mocks `matchMedia`). Only a placeholder test exists (`src/test/example.test.ts`); there is **no mock-infra test yet** — the mock client in `@/integrations/supabase/client` can be used directly in tests since it needs no network.

## Gotchas
- No CI workflows in the repo.
- The old Supabase migrations/schema were deleted with the backend; `.lovable/plan.md` (stale) still describes the removed RLS work.
