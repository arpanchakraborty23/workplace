"""Performance analytics router for Markom Workplace.
Provides organization-wide performance scoring, quarterly/monthly/yearly metrics,
and detailed per-employee drill-downs.
"""

import json
from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy import and_, desc, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.roles import normalize_role
from app.core.security import get_current_user
from app.db.session import get_db
from app.models.hr import Attendance, CompanySettings, LeaveRequest
from app.models.project import Project, ProjectMember
from app.models.task import (
    Task,
    TaskAssignee,
    TaskChecklist,
    TaskComment,
    TaskFile,
)
from app.models.user import Profile, UserRole
from app.models.workplace import DailyLog, LogEntry, Meeting, MeetingAttendee
from app.utils.generic import _audit
from app.utils.performance import (
    _build_observations,
    _calc_score,
    _check_performance_access,
    _cycle_days,
    _date_range_for_period,
    _impact_for_tasks,
    _previous_range,
    _rates_from_buckets,
    _work_minutes,
    _working_days,
)
from app.utils.performance_criteria import load_criteria, validate_criteria

router = APIRouter(prefix="/api/performance", tags=["performance"])


def _require_admin(user: dict) -> None:
    roles = user.get("roles") or [user.get("role", "employee")]
    if "admin" not in roles:
        raise HTTPException(
            status_code=403,
            detail="Only admins can manage performance scoring criteria.",
        )


def _criteria_response(cs) -> dict:
    criteria = load_criteria(cs)
    effective_from = None
    try:
        if cs is not None and getattr(cs, "updated_at", None):
            effective_from = cs.updated_at.isoformat()
    except Exception:
        effective_from = None
    return {**criteria, "effective_from": effective_from, "decided_by": "admin"}


@router.get("/health")
async def performance_health():
    """Liveness probe the frontend gates the Performance page on.

    The page must show explicit error states when this fails — never
    synthesized fallback data.
    """
    return {"ok": True}


@router.get("/criteria")
async def get_performance_criteria(
    db: AsyncSession = Depends(get_db),
    user=Depends(get_current_user),
):
    """Read the admin-defined scoring criteria (weights, tiers, targets).

    Readable by anyone with performance access; only admins can change it.
    """
    await _check_performance_access(user, db)
    cs = (await db.execute(select(CompanySettings))).scalars().first()
    return _criteria_response(cs)


@router.put("/criteria")
async def update_performance_criteria(
    payload: dict,
    request: Request,
    db: AsyncSession = Depends(get_db),
    user=Depends(get_current_user),
):
    """Admin-only: replace the scoring criteria after server-side validation."""
    _require_admin(user)
    weights = payload.get("weights") or {}
    cutoffs = payload.get("cutoffs") or {}
    targets = payload.get("targets") or {}
    if (
        not isinstance(weights, dict)
        or not isinstance(cutoffs, dict)
        or not isinstance(targets, dict)
    ):
        raise HTTPException(status_code=422, detail="weights, cutoffs and targets must be objects")
    errors = validate_criteria(weights, cutoffs, targets)
    if errors:
        raise HTTPException(status_code=422, detail="; ".join(errors))

    cs = (await db.execute(select(CompanySettings))).scalars().first()
    if cs is None:
        cs = CompanySettings(company_name="")
        db.add(cs)
        await db.flush()
    old = load_criteria(cs)
    cs.score_weights_json = json.dumps(weights)
    cs.tier_cutoffs_json = json.dumps(cutoffs)
    cs.kpi_targets_json = json.dumps(targets)
    db.add(
        _audit(
            request,
            user,
            "update",
            "performance_criteria",
            cs.id,
            {"old": old, "new": {"weights": weights, "cutoffs": cutoffs, "targets": targets}},
        )
    )
    await db.commit()
    await db.refresh(cs)
    return _criteria_response(cs)


@router.get("/team-summary")
async def team_performance_summary(
    period_type: str = Query("yearly", pattern="^(yearly|quarterly|monthly|weekly)$"),
    year: int = Query(2026),
    period: str | None = Query(None),
    week: int | None = Query(None),
    db: AsyncSession = Depends(get_db),
    user=Depends(get_current_user),
):
    """Team-wide performance overview across all employees in one page."""
    await _check_performance_access(user, db)
    start_date, end_date, sub_periods = _date_range_for_period(period_type, year, period, week)

    # Fetch company settings for late threshold & required hours
    cs = (await db.execute(select(CompanySettings))).scalars().first()
    late_thresh = cs.late_threshold if cs and cs.late_threshold else "10:00"
    req_hours = cs.required_hours if cs and cs.required_hours else 8.0
    # Admin-owned scoring criteria (weights, tier cutoffs, KPI targets)
    criteria = load_criteria(cs)
    targets = criteria["targets"]
    weights = criteria["weights"]
    cutoffs = criteria["cutoffs"]

    # Fetch all employees
    profiles_res = await db.execute(
        select(Profile, UserRole.role)
        .outerjoin(UserRole, Profile.user_id == UserRole.user_id)
        .order_by(Profile.full_name)
    )
    emp_rows = profiles_res.all()

    def _task_range_predicate():
        return or_(
            and_(Task.due_date >= start_date, Task.due_date <= end_date),
            and_(
                func.to_char(Task.created_at, "YYYY-MM-DD") >= start_date,
                func.to_char(Task.created_at, "YYYY-MM-DD") <= end_date,
            ),
            Task.due_date.is_(None),
        )

    # Pre-fetch tasks in range (extended columns feed contribution / cycle / impact KPIs)
    tasks_res = await db.execute(
        select(
            Task.id,
            Task.status,
            Task.due_date,
            Task.created_at,
            Task.updated_at,
            Task.priority,
            Task.project_id,
            Task.completed_at,
            TaskAssignee.user_id,
        )
        .join(TaskAssignee, Task.id == TaskAssignee.task_id)
        .where(_task_range_predicate())
    )
    task_rows = tasks_res.all()
    user_tasks: dict[str, list[dict]] = {}
    today_str = datetime.now().strftime("%Y-%m-%d")

    for tid, status, due, cat, uat, pr, pid, cat_done, uid in task_rows:
        if not uid:
            continue
        is_done = status == "done"
        is_overdue = bool(due and due < today_str and not is_done)
        is_on_time = bool(
            is_done and (not due or due >= (uat.strftime("%Y-%m-%d") if uat else today_str))
        )
        cycle = _cycle_days(cat, cat_done, uat) if is_done else None
        # Bucketing date for throughput charts: due date, else creation date.
        bucket_date = due or (cat.strftime("%Y-%m-%d") if cat else None)
        user_tasks.setdefault(uid, []).append(
            {
                "id": tid,
                "status": status,
                "is_done": is_done,
                "is_overdue": is_overdue,
                "is_on_time": is_on_time,
                "priority": pr or "medium",
                "project_id": pid,
                "cycle_days": cycle,
                "bucket_date": bucket_date,
            }
        )

    # Pre-fetch attendance in range
    att_res = await db.execute(
        select(
            Attendance.user_id, Attendance.status, Attendance.check_in, Attendance.work_mode
        ).where(Attendance.work_date >= start_date, Attendance.work_date <= end_date)
    )
    user_att: dict[str, list[dict]] = {}
    for uid, st, cin, wmode in att_res.all():
        if uid:
            is_present = st in ("present", "late", "half_day") or wmode == "wfh"
            is_late = bool(cin and cin > late_thresh)
            user_att.setdefault(uid, []).append(
                {
                    "status": st,
                    "is_present": is_present,
                    "is_late": is_late,
                    "is_half_day": st == "half_day",
                    "work_mode": wmode,
                }
            )

    # Pre-fetch daily worksheet hours in range
    logs_res = await db.execute(
        select(DailyLog.user_id, func.coalesce(func.sum(LogEntry.duration_minutes), 0))
        .join(LogEntry, DailyLog.id == LogEntry.log_id)
        .where(DailyLog.log_date >= start_date, DailyLog.log_date <= end_date)
        .group_by(DailyLog.user_id)
    )
    user_hours: dict[str, float] = {r[0]: round(float(r[1]) / 60.0, 1) for r in logs_res.all()}

    # Distinct worksheet days per user (consistency KPI)
    dates_res = await db.execute(
        select(DailyLog.user_id, DailyLog.log_date).where(
            DailyLog.log_date >= start_date, DailyLog.log_date <= end_date
        )
    )
    user_log_dates: dict[str, set[str]] = {}
    for uid, ldate in dates_res.all():
        if uid and ldate:
            user_log_dates.setdefault(uid, set()).add(ldate)

    # Checklist depth per user (thoroughness proxy)
    cl_res = await db.execute(
        select(TaskAssignee.user_id, TaskChecklist.done, func.count(TaskChecklist.id))
        .join(Task, TaskChecklist.task_id == Task.id)
        .join(TaskAssignee, Task.id == TaskAssignee.task_id)
        .where(_task_range_predicate())
        .group_by(TaskAssignee.user_id, TaskChecklist.done)
    )
    user_checklist: dict[str, dict[str, int]] = {}
    for uid, done, cnt in cl_res.all():
        if not uid:
            continue
        entry = user_checklist.setdefault(uid, {"done": 0, "total": 0})
        entry["total"] += int(cnt or 0)
        if done:
            entry["done"] += int(cnt or 0)

    # Collaboration signals per user: comments, task files, meetings attended/hosted
    def _created_in_range(model_created_col):
        return and_(
            func.to_char(model_created_col, "YYYY-MM-DD") >= start_date,
            func.to_char(model_created_col, "YYYY-MM-DD") <= end_date,
        )

    c_res = await db.execute(
        select(TaskComment.user_id, func.count(TaskComment.id))
        .where(_created_in_range(TaskComment.created_at))
        .group_by(TaskComment.user_id)
    )
    user_comments: dict[str, int] = {r[0]: int(r[1] or 0) for r in c_res.all() if r[0]}

    f_res = await db.execute(
        select(TaskFile.uploaded_by, func.count(TaskFile.id))
        .where(_created_in_range(TaskFile.created_at))
        .group_by(TaskFile.uploaded_by)
    )
    user_files: dict[str, int] = {r[0]: int(r[1] or 0) for r in f_res.all() if r[0]}

    m_res = await db.execute(
        select(MeetingAttendee.user_id, func.count(MeetingAttendee.id))
        .join(Meeting, Meeting.id == MeetingAttendee.meeting_id)
        .where(
            func.substring(Meeting.scheduled_at, 1, 10) >= start_date,
            func.substring(Meeting.scheduled_at, 1, 10) <= end_date,
            MeetingAttendee.status.in_(["joined", "accepted", "left"]),
        )
        .group_by(MeetingAttendee.user_id)
    )
    user_meetings: dict[str, int] = {r[0]: int(r[1] or 0) for r in m_res.all() if r[0]}
    h_res = await db.execute(
        select(Meeting.created_by, func.count(Meeting.id))
        .where(
            func.substring(Meeting.scheduled_at, 1, 10) >= start_date,
            func.substring(Meeting.scheduled_at, 1, 10) <= end_date,
        )
        .group_by(Meeting.created_by)
    )
    for uid, cnt in h_res.all():
        if uid:
            user_meetings[uid] = user_meetings.get(uid, 0) + int(cnt or 0)

    # Projects (names + health)
    proj_res = await db.execute(select(Project))
    projects = proj_res.scalars().all()

    # Calculate approximate working days in period (excluding weekends)
    working_days_count = _working_days(start_date, end_date)

    # ── Previous equivalent period (for score/completion deltas) ──
    prev_year, prev_period, prev_week = _previous_range(period_type, year, period, week)
    prev_start, prev_end, _ = _date_range_for_period(period_type, prev_year, prev_period, prev_week)
    prev_working_days = _working_days(prev_start, prev_end)

    prev_task_rows = (
        await db.execute(
            select(Task.status, Task.due_date, Task.updated_at, TaskAssignee.user_id)
            .join(TaskAssignee, Task.id == TaskAssignee.task_id)
            .where(
                or_(
                    and_(Task.due_date >= prev_start, Task.due_date <= prev_end),
                    and_(
                        func.to_char(Task.created_at, "YYYY-MM-DD") >= prev_start,
                        func.to_char(Task.created_at, "YYYY-MM-DD") <= prev_end,
                    ),
                    Task.due_date.is_(None),
                )
            )
        )
    ).all()
    prev_user_tasks: dict[str, list[dict]] = {}
    for st, due, uat, uid in prev_task_rows:
        if not uid:
            continue
        is_done = st == "done"
        prev_user_tasks.setdefault(uid, []).append(
            {
                "is_done": is_done,
                "is_on_time": bool(
                    is_done and (not due or due >= (uat.strftime("%Y-%m-%d") if uat else today_str))
                ),
            }
        )
    prev_att_rows = (
        await db.execute(
            select(
                Attendance.user_id, Attendance.status, Attendance.check_in, Attendance.work_mode
            ).where(Attendance.work_date >= prev_start, Attendance.work_date <= prev_end)
        )
    ).all()
    prev_user_att: dict[str, list[dict]] = {}
    for uid, st, cin, wmode in prev_att_rows:
        if uid:
            prev_user_att.setdefault(uid, []).append(
                {
                    "is_present": st in ("present", "late", "half_day") or wmode == "wfh",
                    "is_late": bool(cin and cin > late_thresh),
                }
            )
    prev_logs_rows = (
        await db.execute(
            select(DailyLog.user_id, func.coalesce(func.sum(LogEntry.duration_minutes), 0))
            .join(LogEntry, DailyLog.id == LogEntry.log_id)
            .where(DailyLog.log_date >= prev_start, DailyLog.log_date <= prev_end)
            .group_by(DailyLog.user_id)
        )
    ).all()
    prev_user_hours: dict[str, float] = {r[0]: round(float(r[1]) / 60.0, 1) for r in prev_logs_rows}

    prev_scores: dict[str, tuple[float, float, bool]] = {}
    for uid in {u for u, _ in emp_rows} | set(prev_user_tasks) | set(prev_user_att):
        pt = prev_user_tasks.get(uid, [])
        pa = prev_user_att.get(uid, [])
        ph = prev_user_hours.get(uid, 0.0)
        active = bool(pt or pa or ph > 0)
        pr = _rates_from_buckets(pt, pa, ph, prev_working_days, req_hours)
        ps, _ = _calc_score(
            pr["completion_rate"],
            pr["on_time_rate"],
            pr["punctuality_rate"],
            pr["hours_fulfillment"],
            weights,
            cutoffs,
        )
        prev_scores[uid] = (ps, pr["completion_rate"], active)

    employees_data = []
    total_scores = 0.0
    total_completion_rates = 0.0
    total_punctuality_rates = 0.0
    all_team_hours = 0.0

    total_completed_all = sum(1 for tasks in user_tasks.values() for t in tasks if t["is_done"])
    project_done_totals: dict[str, int] = {}
    for tasks in user_tasks.values():
        for t in tasks:
            if t["is_done"] and t["project_id"]:
                project_done_totals[t["project_id"]] = (
                    project_done_totals.get(t["project_id"], 0) + 1
                )

    for p, role in emp_rows:
        uid = p.user_id
        tasks = user_tasks.get(uid, [])
        att_records = user_att.get(uid, [])
        logged_hours = user_hours.get(uid, 0.0)

        rates = _rates_from_buckets(tasks, att_records, logged_hours, working_days_count, req_hours)
        assigned_count = int(rates["assigned"])
        completed_count = int(rates["completed"])
        overdue_count = int(rates["overdue"])
        completion_rate = rates["completion_rate"]
        on_time_rate = rates["on_time_rate"]
        present_count = int(rates["present"])
        late_count = int(rates["late"])
        wfh_count = sum(1 for a in att_records if a["work_mode"] == "wfh")
        att_rate = rates["attendance_rate"]
        punctuality_rate = rates["punctuality_rate"]
        target_hours = rates["target_hours"]
        hours_fulfillment = rates["hours_fulfillment"]

        score, tier = _calc_score(
            completion_rate, on_time_rate, punctuality_rate, hours_fulfillment, weights, cutoffs
        )

        # ── New KPIs ──
        done_tasks = [t for t in tasks if t["is_done"]]
        hi_count, impact_score = _impact_for_tasks([t["priority"] for t in done_tasks], targets)
        cycles = [t["cycle_days"] for t in done_tasks if t.get("cycle_days") is not None]
        avg_cycle_days = round(sum(cycles) / len(cycles), 1) if cycles else None
        blocked_count = sum(1 for t in tasks if t["status"] == "blocked")
        rework_rate = (
            round((blocked_count / completed_count * 100), 1) if completed_count > 0 else 0.0
        )
        cl = user_checklist.get(uid, {"done": 0, "total": 0})
        checklist_depth = round((cl["done"] / cl["total"] * 100), 1) if cl["total"] > 0 else None
        collab_comments = user_comments.get(uid, 0)
        collab_files = user_files.get(uid, 0)
        collab_meetings = user_meetings.get(uid, 0)
        log_dates = user_log_dates.get(uid, set())
        consistency = round(min(100.0, len(log_dates) / working_days_count * 100), 1)
        contribution_share = (
            round((completed_count / total_completed_all * 100), 1)
            if total_completed_all > 0
            else 0.0
        )
        projects_count = len({t["project_id"] for t in tasks if t["project_id"]})

        prev_score, prev_completion, prev_active = prev_scores.get(uid, (0.0, 0.0, False))
        delta_score = round(score - prev_score, 1) if prev_active else None
        delta_completion = round(completion_rate - prev_completion, 1) if prev_active else None

        total_scores += score
        total_completion_rates += completion_rate
        total_punctuality_rates += punctuality_rate
        all_team_hours += logged_hours

        employees_data.append(
            {
                "user_id": uid,
                "full_name": p.full_name or "Unknown",
                "email": p.email,
                "avatar_url": p.avatar_url,
                "department": p.department or "General",
                "designation": p.designation or "",
                "emp_no": p.emp_no,
                "role": normalize_role(role),
                "score": score,
                "tier": tier,
                "tasks_total": assigned_count,
                "tasks_completed": completed_count,
                "tasks_overdue": overdue_count,
                "completion_rate": completion_rate,
                "on_time_rate": on_time_rate,
                "present_days": present_count,
                "late_days": late_count,
                "wfh_days": wfh_count,
                "attendance_rate": att_rate,
                "punctuality_rate": punctuality_rate,
                "logged_hours": logged_hours,
                "target_hours": target_hours,
                "hours_fulfillment": hours_fulfillment,
                "contribution_share": contribution_share,
                "projects_count": projects_count,
                "high_impact_completed": hi_count,
                "impact_score": impact_score,
                "avg_cycle_days": avg_cycle_days,
                "rework_rate": rework_rate,
                "checklist_depth": checklist_depth,
                "collaboration": {
                    "comments": collab_comments,
                    "files": collab_files,
                    "meetings": collab_meetings,
                    "total": collab_comments + collab_files + collab_meetings,
                },
                "worksheet_consistency": consistency,
                "deltas": {"score": delta_score, "completion_rate": delta_completion},
            }
        )

    emp_count = len(employees_data) or 1
    ranked = sorted(employees_data, key=lambda x: x["score"], reverse=True)

    # ── Company growth block (delivery-based proxy, no revenue data) ──
    throughput_points = []
    for sp in sub_periods:
        sp_completed = sum(
            1
            for tasks in user_tasks.values()
            for t in tasks
            if t["is_done"] and t["bucket_date"] and sp["start"] <= t["bucket_date"] <= sp["end"]
        )
        throughput_points.append({"label": sp["label"], "completed": sp_completed})
    org_on_time_total = sum(1 for tasks in user_tasks.values() for t in tasks if t["is_on_time"])
    org_on_time = (
        round(org_on_time_total / total_completed_all * 100, 1)
        if total_completed_all > 0
        else 100.0
    )
    tier_histogram: dict[str, int] = {}
    for e in employees_data:
        tier_histogram[e["tier"]] = tier_histogram.get(e["tier"], 0) + 1
    avg_attendance = round(sum(e["attendance_rate"] for e in employees_data) / emp_count, 1)
    avg_fulfillment = round(sum(e["hours_fulfillment"] for e in employees_data) / emp_count, 1)
    cycles_all = [e["avg_cycle_days"] for e in employees_data if e["avg_cycle_days"] is not None]
    team_avg_cycle = round(sum(cycles_all) / len(cycles_all), 1) if cycles_all else None

    proj_total = len(projects)
    proj_completed = sum(1 for pr in projects if (pr.status or "").lower() in ("completed", "done"))
    proj_overdue = sum(
        1
        for pr in projects
        if (pr.status or "").lower() not in ("completed", "done")
        and pr.end_date
        and pr.end_date < today_str
    )
    proj_active = proj_total - proj_completed

    prev_active_scores = [v[0] for v in prev_scores.values() if v[2]]
    prev_active_completions = [v[1] for v in prev_scores.values() if v[2]]
    team_avg_score = round(total_scores / emp_count, 1)
    team_avg_completion = round(total_completion_rates / emp_count, 1)
    prev_avg_score = (
        round(sum(prev_active_scores) / len(prev_active_scores), 1) if prev_active_scores else None
    )
    prev_avg_completion = (
        round(sum(prev_active_completions) / len(prev_active_completions), 1)
        if prev_active_completions
        else None
    )

    team_averages = {
        "avg_score": team_avg_score,
        "avg_completion_rate": team_avg_completion,
        "avg_punctuality_rate": round(total_punctuality_rates / emp_count, 1),
        "total_hours": round(all_team_hours, 1),
        "total_employees": len(employees_data),
        "period_start": start_date,
        "period_end": end_date,
        "prev_avg_score": prev_avg_score,
        "prev_avg_completion_rate": prev_avg_completion,
        "avg_cycle_days": team_avg_cycle,
        "total_completed": total_completed_all,
    }

    company = {
        "throughput": {"total_completed": total_completed_all, "per_sub_period": throughput_points},
        "on_time_rate": org_on_time,
        "tier_histogram": tier_histogram,
        "absenteeism_rate": round(100.0 - avg_attendance, 1),
        "avg_hours_fulfillment": avg_fulfillment,
        "projects": {
            "total": proj_total,
            "active": proj_active,
            "completed": proj_completed,
            "overdue": proj_overdue,
        },
        "top_contributors": [
            {
                "user_id": e["user_id"],
                "full_name": e["full_name"],
                "contribution_share": e["contribution_share"],
            }
            for e in ranked[:3]
        ],
    }

    return {
        "team_averages": team_averages,
        "employees": ranked,
        "company": company,
        "criteria": _criteria_response(cs),
    }


@router.get("/employee/{user_id}")
async def employee_performance_detail(
    user_id: str,
    period_type: str = Query("yearly", pattern="^(yearly|quarterly|monthly|weekly)$"),
    year: int = Query(2026),
    period: str | None = Query(None),
    week: int | None = Query(None),
    db: AsyncSession = Depends(get_db),
    user=Depends(get_current_user),
):
    """Drill-down performance analysis for a single employee."""
    await _check_performance_access(user, db, target_user_id=user_id)
    start_date, end_date, sub_periods = _date_range_for_period(period_type, year, period, week)

    profile_res = await db.execute(
        select(Profile, UserRole.role)
        .outerjoin(UserRole, Profile.user_id == UserRole.user_id)
        .where(Profile.user_id == user_id)
    )
    p_row = profile_res.first()
    if not p_row:
        raise HTTPException(status_code=404, detail="Employee not found")

    p, role = p_row[0], p_row[1]

    cs = (await db.execute(select(CompanySettings))).scalars().first()
    late_thresh = cs.late_threshold if cs and cs.late_threshold else "10:00"
    req_hours = cs.required_hours if cs and cs.required_hours else 8.0
    # Admin-owned scoring criteria (weights, tier cutoffs, KPI targets)
    emp_criteria = load_criteria(cs)
    emp_weights = emp_criteria["weights"]
    emp_cutoffs = emp_criteria["cutoffs"]
    emp_targets = emp_criteria["targets"]

    # Fetch employee tasks in date range
    tasks_res = await db.execute(
        select(Task, Project.name.label("project_name"))
        .join(TaskAssignee, Task.id == TaskAssignee.task_id)
        .outerjoin(Project, Task.project_id == Project.id)
        .where(
            TaskAssignee.user_id == user_id,
            or_(
                and_(Task.due_date >= start_date, Task.due_date <= end_date),
                and_(
                    func.to_char(Task.created_at, "YYYY-MM-DD") >= start_date,
                    func.to_char(Task.created_at, "YYYY-MM-DD") <= end_date,
                ),
                Task.due_date.is_(None),
            ),
        )
        .order_by(desc(Task.created_at))
    )
    tasks_all = tasks_res.all()

    today_str = datetime.now().strftime("%Y-%m-%d")
    recent_tasks = []
    status_counts: dict[str, int] = {"done": 0, "in_progress": 0, "todo": 0, "blocked": 0}
    priority_counts: dict[str, int] = {"urgent": 0, "high": 0, "medium": 0, "low": 0}
    completed_tasks = 0
    on_time_tasks = 0
    overdue_tasks = 0
    done_priorities: list[str] = []
    done_cycles: list[float] = []
    blocked_tasks = 0
    proj_stats: dict[str, dict] = {}
    major_work: list[dict] = []

    majors = emp_targets.get("major_priorities") or []

    for t, p_name in tasks_all:
        st = t.status or "todo"
        pr = t.priority or "medium"
        status_counts[st] = status_counts.get(st, 0) + 1
        priority_counts[pr] = priority_counts.get(pr, 0) + 1

        pid = t.project_id or "internal"
        ps = proj_stats.setdefault(
            pid,
            {
                "project_id": None if pid == "internal" else pid,
                "project_name": p_name or "Internal",
                "completed": 0,
                "total": 0,
                "high_impact": 0,
            },
        )
        ps["total"] += 1

        is_done = st == "done"
        if is_done:
            completed_tasks += 1
            ps["completed"] += 1
            done_priorities.append(pr)
            cyc = _cycle_days(t.created_at, t.completed_at, t.updated_at)
            if cyc is not None:
                done_cycles.append(cyc)
            uat_str = t.updated_at.strftime("%Y-%m-%d") if t.updated_at else today_str
            if not t.due_date or t.due_date >= uat_str:
                on_time_tasks += 1
            if pr in majors:
                ps["high_impact"] += 1
                major_work.append(
                    {
                        "id": t.id,
                        "title": t.title,
                        "project_name": p_name or "Internal",
                        "priority": pr,
                        "due_date": t.due_date,
                    }
                )
        elif t.due_date and t.due_date < today_str:
            overdue_tasks += 1
        if st == "blocked":
            blocked_tasks += 1

        recent_tasks.append(
            {
                "id": t.id,
                "title": t.title,
                "status": st,
                "priority": pr,
                "due_date": t.due_date,
                "project_name": p_name or "Internal",
                "is_overdue": bool(t.due_date and t.due_date < today_str and not is_done),
                "created_at": t.created_at.isoformat() if t.created_at else None,
            }
        )

    total_tasks = len(tasks_all)
    completion_rate = round((completed_tasks / total_tasks * 100), 1) if total_tasks > 0 else 100.0
    on_time_rate = (
        round((on_time_tasks / completed_tasks * 100), 1) if completed_tasks > 0 else 100.0
    )

    # Fetch attendance in date range
    att_res = await db.execute(
        select(Attendance)
        .where(
            Attendance.user_id == user_id,
            Attendance.work_date >= start_date,
            Attendance.work_date <= end_date,
        )
        .order_by(desc(Attendance.work_date))
    )
    att_rows = att_res.scalars().all()
    present_days = 0
    late_days = 0
    wfh_days = 0
    half_days = 0
    attendance_log = []

    for a in att_rows:
        is_p = a.status in ("present", "late", "half_day") or a.work_mode == "wfh"
        is_l = bool(a.check_in and a.check_in > late_thresh)
        if is_p:
            present_days += 1
        if is_l:
            late_days += 1
        if a.work_mode == "wfh":
            wfh_days += 1
        if a.status == "half_day":
            half_days += 1

        attendance_log.append(
            {
                "date": a.work_date,
                "status": a.status,
                "check_in": a.check_in,
                "check_out": a.check_out,
                "work_mode": a.work_mode,
                "is_late": is_l,
                "work_minutes": _work_minutes(a.check_in, a.check_out),
            }
        )

    # Fetch worksheet logs
    logs_res = await db.execute(
        select(DailyLog.log_date, LogEntry.time, LogEntry.description, LogEntry.duration_minutes)
        .join(LogEntry, DailyLog.id == LogEntry.log_id)
        .where(
            DailyLog.user_id == user_id,
            DailyLog.log_date >= start_date,
            DailyLog.log_date <= end_date,
        )
        .order_by(desc(DailyLog.log_date))
    )
    log_rows = logs_res.all()
    total_minutes = sum(r[3] or 0 for r in log_rows)
    total_logged_hours = round(total_minutes / 60.0, 1)

    # Worksheet highlights grouped by day: {date, total_hours, entries[]}
    _grouped: dict[str, list[dict]] = {}
    for log_date, _entry_time, entry_desc, mins in log_rows:
        text = entry_desc or ""
        _grouped.setdefault(log_date, []).append(
            {
                "task_title": text[:60] if text else "Logged work",
                "hours": round((mins or 0) / 60.0, 1),
                "description": text,
            }
        )
    worksheet_highlights = [
        {
            "date": d,
            "total_hours": round(sum(e["hours"] for e in entries), 1),
            "entries": entries,
        }
        for d, entries in sorted(_grouped.items(), reverse=True)[:15]
    ]

    # Leaves taken
    leaves_res = await db.execute(
        select(func.count(LeaveRequest.id)).where(
            LeaveRequest.user_id == user_id,
            LeaveRequest.status == "approved",
            LeaveRequest.from_date <= end_date,
            LeaveRequest.to_date >= start_date,
        )
    )
    approved_leaves_count = leaves_res.scalar() or 0

    # Calculate working days
    working_days = _working_days(start_date, end_date)

    att_rate = min(100.0, round((present_days / working_days * 100), 1))
    punctuality_rate = (
        round(((present_days - late_days) / present_days * 100), 1) if present_days > 0 else 100.0
    )
    target_hours = round(working_days * req_hours, 1)
    hours_fulfillment = (
        round((total_logged_hours / target_hours * 100), 1) if target_hours > 0 else 100.0
    )

    score, tier = _calc_score(
        completion_rate,
        on_time_rate,
        punctuality_rate,
        hours_fulfillment,
        emp_weights,
        emp_cutoffs,
    )

    # Historical timeline data points for charts
    timeline_points = []
    for sp in sub_periods:
        sp_start, sp_end = sp["start"], sp["end"]
        # Tasks in sub period
        sp_tasks = [
            t
            for t, _ in tasks_all
            if (t.due_date and sp_start <= t.due_date <= sp_end)
            or (t.created_at and sp_start <= t.created_at.strftime("%Y-%m-%d") <= sp_end)
        ]
        sp_completed = sum(1 for t in sp_tasks if t.status == "done")

        # Attendance in sub period
        sp_att = [a for a in att_rows if sp_start <= a.work_date <= sp_end]
        sp_present = sum(
            1 for a in sp_att if a.status in ("present", "late", "half_day") or a.work_mode == "wfh"
        )
        sp_late = sum(1 for a in sp_att if a.check_in and a.check_in > late_thresh)
        sp_punctuality = (
            round(((sp_present - sp_late) / sp_present * 100), 1) if sp_present > 0 else 100.0
        )

        # Hours in sub period
        sp_hours = round(sum(r[3] or 0 for r in log_rows if sp_start <= r[0] <= sp_end) / 60.0, 1)

        timeline_points.append(
            {
                "label": sp["label"],
                "period_key": sp["key"],
                "tasks_completed": sp_completed,
                "tasks_created": len(sp_tasks),
                "hours_logged": sp_hours,
                "punctuality_rate": sp_punctuality,
            }
        )

    # Automated observations (strengths / growth areas / recommendation)
    observations = _build_observations(
        completion_rate,
        punctuality_rate,
        hours_fulfillment,
        total_logged_hours,
        target_hours,
        late_days,
        late_thresh,
        tier,
    )

    def _emp_task_range():
        return or_(
            and_(Task.due_date >= start_date, Task.due_date <= end_date),
            and_(
                func.to_char(Task.created_at, "YYYY-MM-DD") >= start_date,
                func.to_char(Task.created_at, "YYYY-MM-DD") <= end_date,
            ),
            Task.due_date.is_(None),
        )

    # Project-wide completed totals in range (for contribution shares)
    proj_totals_res = await db.execute(
        select(Task.project_id, func.count(Task.id))
        .join(TaskAssignee, Task.id == TaskAssignee.task_id)
        .where(Task.status == "done", _emp_task_range())
        .group_by(Task.project_id)
    )
    proj_done_totals: dict[str, int] = {
        r[0] or "internal": int(r[1] or 0) for r in proj_totals_res.all()
    }

    # Member roles for project contributions
    roles_res = await db.execute(
        select(ProjectMember.project_id, ProjectMember.role_in_project).where(
            ProjectMember.user_id == user_id
        )
    )
    role_map: dict[str, str] = {r[0]: (r[1] or "Member") for r in roles_res.all()}

    project_contributions = []
    for pid, ps in proj_stats.items():
        total_done = proj_done_totals.get(pid, 0)
        project_contributions.append(
            {
                "project_id": ps["project_id"],
                "project_name": ps["project_name"],
                "completed": ps["completed"],
                "total": ps["total"],
                "share_pct": round((ps["completed"] / total_done * 100), 1)
                if total_done > 0
                else 0.0,
                "high_impact": ps["high_impact"],
                "role_in_project": role_map.get(pid, "Member") if pid != "internal" else "Member",
            }
        )
    project_contributions.sort(key=lambda x: x["completed"], reverse=True)

    # Collaboration signals for this employee in range
    emp_comments = (
        await db.execute(
            select(func.count(TaskComment.id)).where(
                TaskComment.user_id == user_id,
                func.to_char(TaskComment.created_at, "YYYY-MM-DD") >= start_date,
                func.to_char(TaskComment.created_at, "YYYY-MM-DD") <= end_date,
            )
        )
    ).scalar() or 0
    emp_files = (
        await db.execute(
            select(func.count(TaskFile.id)).where(
                TaskFile.uploaded_by == user_id,
                func.to_char(TaskFile.created_at, "YYYY-MM-DD") >= start_date,
                func.to_char(TaskFile.created_at, "YYYY-MM-DD") <= end_date,
            )
        )
    ).scalar() or 0
    emp_meetings_attended = (
        await db.execute(
            select(func.count(MeetingAttendee.id))
            .join(Meeting, Meeting.id == MeetingAttendee.meeting_id)
            .where(
                MeetingAttendee.user_id == user_id,
                func.substring(Meeting.scheduled_at, 1, 10) >= start_date,
                func.substring(Meeting.scheduled_at, 1, 10) <= end_date,
                MeetingAttendee.status.in_(["joined", "accepted", "left"]),
            )
        )
    ).scalar() or 0
    emp_meetings_hosted = (
        await db.execute(
            select(func.count(Meeting.id)).where(
                Meeting.created_by == user_id,
                func.substring(Meeting.scheduled_at, 1, 10) >= start_date,
                func.substring(Meeting.scheduled_at, 1, 10) <= end_date,
            )
        )
    ).scalar() or 0
    emp_meetings = int(emp_meetings_attended or 0) + int(emp_meetings_hosted or 0)

    # New rate metrics
    hi_completed, impact_score = _impact_for_tasks(done_priorities, emp_targets)
    avg_cycle_days = round(sum(done_cycles) / len(done_cycles), 1) if done_cycles else None
    rework_rate = round((blocked_tasks / completed_tasks * 100), 1) if completed_tasks > 0 else 0.0
    log_dates = {r[0] for r in log_rows if r[0]}
    worksheet_consistency = round(min(100.0, len(log_dates) / working_days * 100), 1)
    org_total_completed = sum(proj_done_totals.values())
    contribution_share = (
        round((completed_tasks / org_total_completed * 100), 1) if org_total_completed > 0 else 0.0
    )
    pr_order = {"urgent": 0, "high": 1, "medium": 2, "low": 3}
    major_work_sorted = sorted(
        major_work, key=lambda m: (pr_order.get(m["priority"], 9), m["due_date"] or "")
    )[:8]

    # Checklist depth for this employee in range
    emp_cl_rows = (
        await db.execute(
            select(TaskChecklist.done, func.count(TaskChecklist.id))
            .join(Task, TaskChecklist.task_id == Task.id)
            .join(TaskAssignee, Task.id == TaskAssignee.task_id)
            .where(TaskAssignee.user_id == user_id, _emp_task_range())
            .group_by(TaskChecklist.done)
        )
    ).all()
    cl_done = sum(int(c or 0) for d, c in emp_cl_rows if d)
    cl_total = sum(int(c or 0) for _, c in emp_cl_rows)
    checklist_depth = round((cl_done / cl_total * 100), 1) if cl_total > 0 else None

    # Previous equivalent period (delta vs current)
    prev_year, prev_period, prev_week = _previous_range(period_type, year, period, week)
    prev_start, prev_end, _ = _date_range_for_period(period_type, prev_year, prev_period, prev_week)
    prev_working = _working_days(prev_start, prev_end)
    prev_task_rows = (
        await db.execute(
            select(Task.status, Task.due_date, Task.updated_at)
            .join(TaskAssignee, Task.id == TaskAssignee.task_id)
            .where(
                TaskAssignee.user_id == user_id,
                or_(
                    and_(Task.due_date >= prev_start, Task.due_date <= prev_end),
                    and_(
                        func.to_char(Task.created_at, "YYYY-MM-DD") >= prev_start,
                        func.to_char(Task.created_at, "YYYY-MM-DD") <= prev_end,
                    ),
                    Task.due_date.is_(None),
                ),
            )
        )
    ).all()
    prev_buckets = [
        {
            "is_done": st == "done",
            "is_on_time": bool(
                st == "done"
                and (not due or due >= (uat.strftime("%Y-%m-%d") if uat else today_str))
            ),
        }
        for st, due, uat in prev_task_rows
    ]
    prev_att_rows = (
        await db.execute(
            select(Attendance.status, Attendance.check_in, Attendance.work_mode).where(
                Attendance.user_id == user_id,
                Attendance.work_date >= prev_start,
                Attendance.work_date <= prev_end,
            )
        )
    ).all()
    prev_att = [
        {
            "is_present": st in ("present", "late", "half_day") or wm == "wfh",
            "is_late": bool(cin and cin > late_thresh),
        }
        for st, cin, wm in prev_att_rows
    ]
    prev_minutes = (
        await db.execute(
            select(func.coalesce(func.sum(LogEntry.duration_minutes), 0))
            .join(DailyLog, DailyLog.id == LogEntry.log_id)
            .where(
                DailyLog.user_id == user_id,
                DailyLog.log_date >= prev_start,
                DailyLog.log_date <= prev_end,
            )
        )
    ).scalar() or 0
    prev_hours = round(float(prev_minutes) / 60.0, 1)
    prev_active = bool(prev_buckets or prev_att or prev_hours > 0)
    deltas: dict[str, float | None]
    if prev_active:
        prev_rates = _rates_from_buckets(
            prev_buckets, prev_att, prev_hours, prev_working, req_hours
        )
        prev_score, _ = _calc_score(
            prev_rates["completion_rate"],
            prev_rates["on_time_rate"],
            prev_rates["punctuality_rate"],
            prev_rates["hours_fulfillment"],
            emp_weights,
            emp_cutoffs,
        )
        deltas = {
            "score": round(score - prev_score, 1),
            "completion_rate": round(completion_rate - prev_rates["completion_rate"], 1),
        }
    else:
        deltas = {"score": None, "completion_rate": None}

    return {
        "profile": {
            "user_id": p.user_id,
            "full_name": p.full_name or "Unknown",
            "email": p.email,
            "avatar_url": p.avatar_url,
            "department": p.department or "General",
            "designation": p.designation or "",
            "emp_no": p.emp_no,
            "role": normalize_role(role),
            "join_date": p.join_date,
        },
        "score": score,
        "tier": tier,
        "period": {
            "type": period_type,
            "year": year,
            "period": period,
            "start_date": start_date,
            "end_date": end_date,
            "working_days": working_days,
        },
        "metrics": {
            "tasks_total": total_tasks,
            "tasks_completed": completed_tasks,
            "tasks_overdue": overdue_tasks,
            "completion_rate": completion_rate,
            "on_time_rate": on_time_rate,
            "present_days": present_days,
            "late_days": late_days,
            "wfh_days": wfh_days,
            "half_days": half_days,
            "attendance_rate": att_rate,
            "punctuality_rate": punctuality_rate,
            "logged_hours": total_logged_hours,
            "target_hours": target_hours,
            "hours_fulfillment": hours_fulfillment,
            "approved_leaves": approved_leaves_count,
            "high_impact_completed": hi_completed,
            "impact_score": impact_score,
            "avg_cycle_days": avg_cycle_days,
            "rework_rate": rework_rate,
            "checklist_depth": checklist_depth,
            "worksheet_consistency": worksheet_consistency,
            "contribution_share": contribution_share,
            "collaboration": {
                "comments": int(emp_comments or 0),
                "files": int(emp_files or 0),
                "meetings": emp_meetings,
                "total": int(emp_comments or 0) + int(emp_files or 0) + emp_meetings,
            },
        },
        "project_contributions": project_contributions,
        "major_work": major_work_sorted,
        "deltas": deltas,
        "task_status_distribution": [
            {"name": "Done", "value": status_counts.get("done", 0), "fill": "hsl(142, 70%, 40%)"},
            {
                "name": "In Progress",
                "value": status_counts.get("in_progress", 0),
                "fill": "hsl(38, 92%, 50%)",
            },
            {"name": "To Do", "value": status_counts.get("todo", 0), "fill": "hsl(234, 55%, 60%)"},
            {
                "name": "Blocked",
                "value": status_counts.get("blocked", 0),
                "fill": "hsl(0, 72%, 51%)",
            },
        ],
        "task_priority_distribution": [
            {
                "name": "Urgent",
                "value": priority_counts.get("urgent", 0),
                "fill": "hsl(0, 72%, 51%)",
            },
            {"name": "High", "value": priority_counts.get("high", 0), "fill": "hsl(25, 95%, 53%)"},
            {
                "name": "Medium",
                "value": priority_counts.get("medium", 0),
                "fill": "hsl(38, 92%, 50%)",
            },
            {"name": "Low", "value": priority_counts.get("low", 0), "fill": "hsl(142, 70%, 40%)"},
        ],
        "timeline": timeline_points,
        "recent_tasks": recent_tasks[:10],
        "attendance_log": attendance_log[:15],
        "worksheet_highlights": worksheet_highlights,
        "observations": observations,
        "criteria": _criteria_response(cs),
    }
