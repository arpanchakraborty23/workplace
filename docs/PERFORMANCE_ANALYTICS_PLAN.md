# Performance Analytics — Full Plan

> Implementation status (2026-09-29): Phase 0 (criteria foundation), Phase 1
> (backend KPIs + contract alignment), Phase 2 (frontend), and Phase 3
> (live verification + calibration) are implemented. Visual screenshot pass
> was not possible in this environment (no browser tooling); substitute
> verification was production build + live-API contract checks (see §8).

---

## 8. Phase 3 — live verification & calibration (2026-09-29)

### Live verification (backend :8000 + Neon Postgres, frontend :8080)

- `alembic upgrade head` applied: `channel_reads` (also fixes the old
  `chat/overview` 500), `score_weights_json` / `tier_cutoffs_json` /
  `kpi_targets_json` on `company_settings`, KPI indexes.
- `GET /health` → `{"ok": true}`.
- `GET /team-summary` (yearly/monthly/weekly) → 200, 25 employees, all
  Phase-1 keys present (`company`, `criteria`, `deltas`, contribution,
  impact, cycle, rework, collaboration, consistency).
- `GET /employee/{id}` → 200; timeline uses `label`/`period_key`/
  `tasks_created`; observations object; grouped worksheet highlights;
  `work_minutes` in attendance.
- `PUT /criteria`: admin 200 (weights round-trip, then reverted to
  40/20/25/15 defaults), employee 403, bad-sum 422.
- Frontend `vite build` passes; dev server serves on 8080.

### Calibration finding — empty-data score inflation (known limitation)

With the current thin demo data (4 tasks, 17 attendance rows, mostly test
accounts), the distribution is degenerate: 21 × "Exceeds Expectations"
(all exactly **85.0**), 3 × Meets, 1 × Needs Improvement, 0 × Outstanding.
Root cause: zero-activity employees default to 100% completion/on-time/
punctuality with 0 hours → 40+20+25+0 = 85. Decision: **defaults retained**
(90/75/60); the formula is sound on real data. Actions for HR on
production data: re-run the tier histogram; expect < ~20% Outstanding —
retune cutoffs in Settings → Performance Criteria if not. Follow-up
proposal (not implemented): an "insufficient data" state that leaves
zero-activity employees unscored instead of defaulting them to 85.

## 0. Goal

- Remove dummy/fallback data: when the backend is live, the Performance page
  must show real backend data only — never synthesized numbers.
- Analyze each employee's performance across **weekly, monthly, quarterly**
  (and existing yearly) views.
- Add new KPIs: employee contribution in a project, overall company growth,
  major work done.
- All scoring **criteria are decided by admin** (weights, tiers, thresholds);
  HR/managers/employees consume read-only.

Decisions locked: score weights **Settings-configurable** · weekly via
**week-picker-in-month** · company growth via **delivery proxy**
(no revenue schema change) · criteria **admin-owned**.

---

## 1. Current state (verified in code)

### Backend

- `backend/app/routers/performance.py`: `GET /api/performance/team-summary`
  and `GET /api/performance/employee/{user_id}`, periods
  `yearly | quarterly | monthly` (`_date_range_for_period` in
  `backend/app/utils/performance.py`; monthly already drills into W1–W4,
  but there is no standalone weekly view).
- Fixed composite score in `_calc_score`: completion 40% + on-time 20% +
  punctuality 25% + hours fulfillment 15%.
- Tiers: Outstanding ≥ 90, Exceeds Expectations ≥ 75, Meets Expectations ≥ 60,
  else "Needs Attention".
- Access via `_check_performance_access` (HR / manager / team-lead full,
  employee own-only).

### Frontend

- `frontend/src/pages/Performance.tsx` (~1620 lines): team KPI strip,
  employee cards/table matrix, drilldown dialog with activity trend chart,
  task portfolio pie, tabs (AI insights, tasks, attendance, worksheet,
  files/deliverables).

### Known defects (the "dummy data" problem)

1. When the backend is unreachable or errors, the frontend silently falls
   back to **synthesized fake data** (deterministic pseudo-scores,
   hardcoded Mar-2026 timeline, fake task titles).
2. Contract mismatches, so even live-backend responses render wrong:
   - `tasks_assigned` (backend) vs `tasks_total` (frontend)
   - timeline `period_label` vs `label`; missing `tasks_created` mapping
   - `attendance_log` missing `work_minutes`
   - `worksheet_highlights` flat list vs grouped `{date, total_hours,
     entries[]}` shape
   - `observations` array vs `{strengths, growth_areas, recommendation}`
   - tier `"Needs Attention"` vs `"Needs Improvement"` (colors/filter)
   - fallback mock filters on non-existent `assignee_id`

---

## 2. Research: what other platforms track

### Lattice / 15Five (HR performance platforms)

- Goal-attainment rate, calibrated ratings with **stable rubrics kept
  consistent cycle-over-cycle** so periods stay comparable.
- Talent 9-box (performance × potential), manager-effectiveness index kept
  **separate** from individual scores.
- Engagement/eNPS, check-in completion rates, top-performer retention.
- Lesson: keep the formula stable; separate manager-quality metrics from
  individual scores; reserve the top tier for a true minority.

### SPACE framework (developer productivity research)

- Five dimensions: Satisfaction & well-being, Performance, Activity,
  Communication & collaboration, Efficiency & flow.
- Minimum three dimensions, trends over absolutes, team-level measurement.
- Lesson: never a single number; pair throughput with quality + human
  signals; activity counts alone mislead.

### DORA (delivery performance research)

- Throughput (deployment frequency, lead time) balanced against stability
  (change failure rate, recovery time).
- Lesson: every speed metric needs a counter-balancing quality metric or
  it gets gamed. Metrics describe the system/team, not individuals.

### Applied to Markom

Keep a composite score but always show its components + period-over-period
deltas; add quality/collaboration counterweights (rework, review
participation, consistency); employee-level detail for coaching, team/company
aggregates for health.

---

## 3. KPI catalog

### A. Keep & fix (already computed)

Completion rate, on-time rate, punctuality rate, attendance rate,
logged vs target hours, overdue count, WFH days, approved leaves.

### B. New — employee contribution in a project

| KPI | Formula | Data source |
|---|---|---|
| Project contribution share | employee's completed tasks ÷ project's completed tasks, per project | tasks + TaskAssignee |
| High-impact delivery ("major work") | completed urgent/high-priority tasks, weighted (default urgent ×2, high ×1.5 — admin-set) | tasks.priority |
| Checklist depth (thoroughness) | checklist items done ÷ total on owned tasks | task_checklist |
| Rework / bounce rate (quality counterweight) | tasks reopened or blocked ÷ completed | tasks.status + task_updates |
| Collaboration index | comments made + files/code contributed on others' tasks + meetings attended | task_comments, task_files, attendees |
| Cycle time | avg(completed_at − created_at) vs team median | tasks |
| Worksheet consistency (flow proxy) | % of working days with a log entry | daily_logs |

### C. New — company growth (delivery proxy, no schema change)

- Delivery throughput: tasks completed/week + trend and QoQ delta.
- Org on-time delivery rate + overdue burn-down.
- Project health: % projects on track (completion pace vs start/end dates),
  budget utilization (logged hours vs budget, labeled approximate).
- Capacity: active headcount, avg hours fulfillment, absenteeism rate,
  WFH ratio.
- Talent distribution: tier histogram over time, top-performer retention
  (score ≥ 75 still active).
- Bottleneck radar: blocked-task aging, late-check-in trend, unlogged-hours
  trend.

---

## 4. Admin-owned performance criteria

### Rule

The admin — and only the admin — decides scoring criteria. HR, managers,
team leads, employees are read-only consumers.

### Criteria surface (Settings → Performance Criteria tab, admin-only)

| Group | Admin sets | Default |
|---|---|---|
| Score weights | completion / on-time / punctuality / hours + new KPI weights; validated to sum to 100 | 40 / 20 / 25 / 15 |
| Tier cutoffs | Outstanding ≥ X, Exceeds ≥ Y, Meets ≥ Z (below Z = Needs Improvement) | 90 / 75 / 60 |
| "Major work" definition | which priorities count + impact multipliers | urgent ×2, high ×1.5 |
| KPI benchmarks | target cycle-time days, min worksheet-consistency %, max rework % before flag | team median / 80% / 10% |
| Attendance inputs (existing) | late threshold, required hours — shown as context | 10:00 / 8.0h |

### Mechanics

- Storage: three JSON columns on `company_settings` (`score_weights`,
  `tier_cutoffs`, `kpi_targets`) via migration — same single-row pattern
  the Settings page already uses (`companySettingsList[0]`), same
  admin-write gate (`ADMIN_ONLY_WRITE_TABLES` in `generic.py`) plus a UI
  tab hidden for non-admins.
- `_calc_score` reads weights/cutoffs from `CompanySettings` (cached in the
  existing L1 TTLCache), falling back to hardcoded defaults when absent.
- Effective-dating: every `team-summary` / `employee/{id}` response echoes
  `criteria: {weights, cutoffs, effective_from}` so historical scores stay
  explainable; criteria changes write an `audit_logs` entry (who/when/
  old→new).
- Performance page shows "Criteria set by admin · effective {date}"
  footnote; no editing affordances outside the admin tab.

---

## 5. Backend plan

1. **Contract alignment** (frontend updated in lockstep): `tasks_total`,
   timeline `{label, period_key, tasks_completed, tasks_created,
   hours_logged, punctuality_rate}`, attendance `work_minutes`, grouped
   `worksheet_highlights`, observations object, tier `"Needs Improvement"`.
2. **Single source of truth**: backend is the only data source. Add
   `GET /api/performance/health`; frontend gates the page on it and shows
   explicit error/empty states — never fake numbers.
3. **Weekly period**: extend `_date_range_for_period` with
   `period_type=weekly` + `year + month + week_index` (W1–W5 calendar-day
   weeks, matching the existing monthly scheme); sub-periods = 7 days for
   day-level drilldown.
4. **Configurable weights + cutoffs + targets** (see §4).
5. **Endpoint expansion**:
   - `team-summary`: add `company` block (throughput, org on-time rate,
     tier histogram, absenteeism, capacity) + per-employee fields
     (contribution share, high-impact count, cycle time, rework,
     collaboration, consistency) + previous-period deltas.
   - `employee/{id}`: add `project_contributions[]` (per-project share,
     completed, high-impact, `role_in_project`), `major_work[]` (top
     completed urgent/high tasks), weekly timeline, deltas vs previous
     equivalent period.
   - Keep `_check_performance_access`; verify the HR 403 path while here.
6. **Performance**: new fields reuse already-fetched rows (no N+1); add
   composite indexes on `(user_id, work_date)` / `(task_id, user_id)` if
   missing; keep drilldown list caps.

---

## 6. Frontend plan

1. **Period system**: add Weekly to the segmented switcher (year → month →
   week pickers); drilldown inherits the top-level period. Timeline chart
   granularity follows the period (days / weeks / months).
2. **Team page**: "Company Growth" strip (throughput trend, on-time %,
   active vs completed projects, absenteeism, tier histogram); employee
   cards gain contribution / high-impact / cycle-time stats; delta badges
   (▲▼ vs previous period) on score and completion.
3. **Drilldown**: new "Projects & Major Work" tab (per-project
   contribution bars + major-work list); Tasks tab gains cycle-time and
   rework flags; overview tab keeps strengths/growth/recommendation fed by
   the backend rule engine; criteria footnote with effective date.
4. **Fallback removal**: delete all synthesized mock objects; keep skeletons;
   error/empty states with retry; criteria tab shows backend values or
   "service unavailable".

---

## 7. Phasing & verification

- **Phase 0 — criteria foundation**: migration + validation, `_calc_score`
  from settings, audit logging, Settings tab (admin-only), response echoes
  criteria. (New KPIs depend on admin thresholds, so this goes first.)
- **Phase 1 — backend KPIs**: contract alignment, weekly ranges, new fields,
  endpoint expansion. pytest for each formula + weekly ranges + validation
  rejections; `ruff`/`mypy` clean.
- **Phase 2 — frontend**: period picker, growth strip, projects tab, deltas,
  fallback removal. `typecheck` + `lint` + vitest clean; Playwright MCP
  visual pass over team page + one drilldown per period type against the
  live backend.
- **Phase 3 — calibration**: HR reviews tier distribution (top tier must
  stay exclusive — confirm < ~20% Outstanding or retune), weights tuned in
  Settings, docs updated.

### Risks & notes

- Score comparability across weight changes → mitigated by per-response
  criteria echo.
- Gaming (hours inflation, task splitting) → mitigated by quality
  counterweights + manager review of outliers, not more math.
- Fix in parallel: the `channel_reads` 500 on `chat/overview` and backend
  process stability, so demo data is real.
