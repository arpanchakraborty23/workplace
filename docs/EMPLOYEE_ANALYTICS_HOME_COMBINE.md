# Employee Analytics + Home Combine — Solution

## Goal
- Combine the employee Analytics page and the Home page so an employee sees
  his/her personal analytics directly on the dashboard (`/home`).
- Fix HR analytics separately so HR can see full employee analysis
  (deferred to a follow-up plan).

## Decisions (confirmed)
1. Merge direction: **embed analytics in Home** (no separate employee page).
2. Old `/analytics` page: **retire** it (HR/admins use `/performance`).
3. HR `/performance` fix: **deferred** — plan separately after this lands.

## Current state (verified)
- `/home` (`frontend/src/pages/Home.tsx`) — employee dashboard: greeting,
  check-in/out, KPI strip, "My attendance hours" chart, My Tasks / Meetings /
  Projects / Leave tables. Queries already personally scoped
  (`eq__assigned_to=user.id`, `eq__user_id=user.id`).
- `/analytics` (`frontend/src/pages/Analytics.tsx`) — old company-wide page:
  unscoped `apiList("tasks" | "issues" | "projects" | "attendance" |
  "daily_logs")`, legacy `AppLayout`, stale attendance-trend grouping.
  Employees already hidden via `analytics: false` (`frontend/src/lib/permissions.ts`
  + `backend/app/core/roles.py`).
- Sidebar items: `frontend/src/components/AppSidebar.tsx` (`navGroups`).
- Route gate: `frontend/src/App.tsx:126`
  (`permission="analytics"`).

## Changes (frontend-only, no backend change)

### 1. Add "My Analytics" section to `Home.tsx`
New `SectionCard` block(s) below the KPI strip, scoped to `user.id`,
reusing `ChartContainer` + `SectionCard`/`StatCard` patterns:
- Task breakdown: my open vs done, by status/priority. Extend the tasks
  query (current one filters `neq__status=done`) or drop the filter and
  derive both lists via `useMemo`.
- My completion trend (30d from `completed_at`) — same shape as retired
  chart, filtered to me.
- Worksheet hours per day — new query on `daily_logs`/`log_entries`
  (same access pattern as `DailyLogs.tsx`), paired with the existing
  attendance-hours chart.
- Leave/WFH summary chips from existing `balances` + my requests data.
- No permission-matrix change needed: Home is `home: true` for all roles,
  so employees get analytics only through Home.

### 2. Retire `/analytics`
- `frontend/src/App.tsx`: replace `/analytics` route element with
  `<Navigate to="/home" replace />`; remove the `Analytics` lazy import.
- `frontend/src/components/AppSidebar.tsx`: remove Analytics from
  `navGroups` (Workspace keeps Home, AI Studio, My Tasks, Worksheet,
  Calendar).
- Delete `frontend/src/pages/Analytics.tsx`.
- Keep the `analytics` key in `PAGE_KEYS` / `PAGE_LABELS` /
  `DEFAULT_PERMISSIONS` (frontend + backend untouched) so
  `resolve_permissions` and Settings → Access Control keep working;
  it gates a route that now redirects.

### 3. Sweep references
Grep `/analytics` and `permission="analytics"` across `frontend/src`,
`e2e/`, `tests/`; update tests asserting the Analytics nav/route.
Settings Access Control needs no UI change (key retained).

## Verification
- `npm run typecheck`, `npm run lint`, `npm run test` (frontend).
- Manual: employee login → `/home` shows My Analytics with correct
  personal numbers; `/analytics` redirects to `/home`; no Analytics nav.
  Admin/HR login → same (own data); `/performance` untouched.

## Deferred: HR `/performance` fix (separate plan)
Known frontend/backend contract mismatches to address next:
- `tasks_assigned` (backend) vs `tasks_total` (frontend).
- Timeline `period_label` vs `label`, missing `tasks_created` mapping.
- `attendance_log` missing `work_minutes`.
- `worksheet_highlights` flat list vs grouped entries shape.
- `observations` array vs `{ strengths, growth_areas, recommendation }`.
- Tier `"Needs Attention"` (backend) vs `"Needs Improvement"` (frontend
  colors/filter).
- Fallback mock uses `assignee_id` and synthesized data.
- Any HR 403 scoping issues on team-summary / employee drilldown.
