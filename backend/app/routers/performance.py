"""Performance analytics router for Markom Workplace.
Provides organization-wide performance scoring, quarterly/monthly/yearly metrics,
and detailed per-employee drill-downs.
"""

from calendar import monthrange
from datetime import datetime, timedelta

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import and_, desc, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.roles import normalize_role, resolve_permissions
from app.core.security import get_current_user
from app.db.session import get_db
from app.models.hr import Attendance, CompanySettings, LeaveRequest
from app.models.project import Project
from app.models.task import Task, TaskAssignee
from app.models.user import Profile, RolePermission, UserPermission, UserRole
from app.models.workplace import DailyLog, LogEntry

router = APIRouter(prefix="/api/performance", tags=["performance"])


def _date_range_for_period(
    period_type: str, year: int, period: str | None
) -> tuple[str, str, list[dict[str, str]]]:
    """Returns (start_date_str, end_date_str, sub_periods_list)."""
    if period_type == "quarterly":
        q = (period or "Q1").upper()
        q_map = {
            "Q1": (f"{year}-01-01", f"{year}-03-31", 1, 3),
            "Q2": (f"{year}-04-01", f"{year}-06-30", 4, 6),
            "Q3": (f"{year}-07-01", f"{year}-09-30", 7, 9),
            "Q4": (f"{year}-10-01", f"{year}-12-31", 10, 12),
        }
        start_d, end_d, sm, em = q_map.get(q, q_map["Q1"])
        sub_periods = []
        for m in range(sm, em + 1):
            m_name = datetime(year, m, 1).strftime("%b")
            _, last_day = monthrange(year, m)
            sub_periods.append(
                {
                    "key": f"{m}",
                    "label": m_name,
                    "start": f"{year}-{m:02d}-01",
                    "end": f"{year}-{m:02d}-{last_day:02d}",
                }
            )
        return start_d, end_d, sub_periods

    elif period_type == "monthly":
        try:
            m = int(period) if period else datetime.now().month
        except Exception:
            m = datetime.now().month
        m = max(1, min(12, m))
        _, last_day = monthrange(year, m)
        start_d = f"{year}-{m:02d}-01"
        end_d = f"{year}-{m:02d}-{last_day:02d}"

        # 4 weeks sub-periods
        sub_periods = [
            {
                "key": "W1",
                "label": "Week 1 (1-7)",
                "start": f"{year}-{m:02d}-01",
                "end": f"{year}-{m:02d}-07",
            },
            {
                "key": "W2",
                "label": "Week 2 (8-14)",
                "start": f"{year}-{m:02d}-08",
                "end": f"{year}-{m:02d}-14",
            },
            {
                "key": "W3",
                "label": "Week 3 (15-21)",
                "start": f"{year}-{m:02d}-15",
                "end": f"{year}-{m:02d}-21",
            },
            {
                "key": "W4",
                "label": "Week 4 (22+)",
                "start": f"{year}-{m:02d}-22",
                "end": f"{year}-{m:02d}-{last_day:02d}",
            },
        ]
        return start_d, end_d, sub_periods

    else:  # yearly (default)
        start_d = f"{year}-01-01"
        end_d = f"{year}-12-31"
        sub_periods = []
        for m in range(1, 13):
            m_name = datetime(year, m, 1).strftime("%b")
            _, last_day = monthrange(year, m)
            sub_periods.append(
                {
                    "key": f"{m}",
                    "label": m_name,
                    "start": f"{year}-{m:02d}-01",
                    "end": f"{year}-{m:02d}-{last_day:02d}",
                }
            )
        return start_d, end_d, sub_periods


def _calc_score(
    completion_rate: float, on_time_rate: float, punctuality_rate: float, hours_fulfillment: float
) -> tuple[float, str]:
    score = round(
        (completion_rate * 0.40)
        + (on_time_rate * 0.20)
        + (punctuality_rate * 0.25)
        + (min(100.0, hours_fulfillment) * 0.15),
        1,
    )
    if score >= 90.0:
        tier = "Outstanding"
    elif score >= 75.0:
        tier = "Exceeds Expectations"
    elif score >= 60.0:
        tier = "Meets Expectations"
    else:
        tier = "Needs Attention"
    return score, tier


async def _check_performance_access(
    cur: dict, db: AsyncSession, target_user_id: str | None = None
) -> bool:
    """Check if the requesting user has permission to view HR and performance analytics.
    Access is decided by admin via role permissions and individual user overrides.
    """
    rp = (await db.execute(select(RolePermission))).scalars().all()
    up = (await db.execute(select(UserPermission))).scalars().all()
    role_rows = [(r.role, r.page_key, r.granted) for r in rp]
    user_rows = [(u.user_id, u.page_key, u.granted) for u in up]

    user_roles = cur.get("roles") or [cur.get("role", "employee")]
    user_id = cur.get("user_id", "")
    perms = resolve_permissions(user_roles, role_rows, user_rows, user_id)

    if perms.get("performance", False):
        return True

    user_overrides = {pk: g for uid, pk, g in user_rows if uid == user_id}
    if (
        target_user_id
        and target_user_id == user_id
        and user_overrides.get("performance") is not False
    ):
        return True

    raise HTTPException(
        status_code=403,
        detail="Access Denied: Admin has not granted you access to HR Performance Analytics.",
    )


@router.get("/team-summary")
async def team_performance_summary(
    period_type: str = Query("yearly", pattern="^(yearly|quarterly|monthly)$"),
    year: int = Query(2026),
    period: str | None = Query(None),
    db: AsyncSession = Depends(get_db),
    user=Depends(get_current_user),
):
    """Team-wide performance overview across all employees in one page."""
    await _check_performance_access(user, db)
    start_date, end_date, _ = _date_range_for_period(period_type, year, period)

    # Fetch company settings for late threshold & required hours
    cs = (await db.execute(select(CompanySettings))).scalars().first()
    late_thresh = cs.late_threshold if cs and cs.late_threshold else "10:00"
    req_hours = cs.required_hours if cs and cs.required_hours else 8.0

    # Fetch all employees
    profiles_res = await db.execute(
        select(Profile, UserRole.role)
        .outerjoin(UserRole, Profile.user_id == UserRole.user_id)
        .order_by(Profile.full_name)
    )
    emp_rows = profiles_res.all()

    # Pre-fetch tasks in range
    tasks_res = await db.execute(
        select(
            Task.id,
            Task.status,
            Task.due_date,
            Task.created_at,
            Task.updated_at,
            TaskAssignee.user_id,
        )
        .join(TaskAssignee, Task.id == TaskAssignee.task_id)
        .where(
            or_(
                and_(Task.due_date >= start_date, Task.due_date <= end_date),
                and_(
                    func.to_char(Task.created_at, "YYYY-MM-DD") >= start_date,
                    func.to_char(Task.created_at, "YYYY-MM-DD") <= end_date,
                ),
                Task.due_date.is_(None),
            )
        )
    )
    task_rows = tasks_res.all()
    user_tasks: dict[str, list[dict]] = {}
    today_str = datetime.now().strftime("%Y-%m-%d")

    for tid, status, due, _cat, uat, uid in task_rows:
        if not uid:
            continue
        is_done = status == "done"
        is_overdue = bool(due and due < today_str and not is_done)
        is_on_time = bool(
            is_done and (not due or due >= (uat.strftime("%Y-%m-%d") if uat else today_str))
        )
        user_tasks.setdefault(uid, []).append(
            {
                "id": tid,
                "status": status,
                "is_done": is_done,
                "is_overdue": is_overdue,
                "is_on_time": is_on_time,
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

    # Calculate approximate working days in period (excluding weekends)
    d_start = datetime.strptime(start_date, "%Y-%m-%d")
    d_end = min(datetime.now(), datetime.strptime(end_date, "%Y-%m-%d"))
    if d_end >= d_start:
        cur_d = d_start
        working_days_count = 0
        while cur_d <= d_end:
            if cur_d.weekday() < 5:  # Monday to Friday
                working_days_count += 1
            cur_d += timedelta(days=1)
    else:
        working_days_count = 20
    working_days_count = max(1, working_days_count)

    employees_data = []
    total_scores = 0.0
    total_completion_rates = 0.0
    total_punctuality_rates = 0.0
    all_team_hours = 0.0

    for p, role in emp_rows:
        uid = p.user_id
        tasks = user_tasks.get(uid, [])
        assigned_count = len(tasks)
        completed_count = sum(1 for t in tasks if t["is_done"])
        overdue_count = sum(1 for t in tasks if t["is_overdue"])
        on_time_count = sum(1 for t in tasks if t["is_on_time"])

        completion_rate = (
            round((completed_count / assigned_count * 100), 1) if assigned_count > 0 else 100.0
        )
        on_time_rate = (
            round((on_time_count / completed_count * 100), 1) if completed_count > 0 else 100.0
        )

        att_records = user_att.get(uid, [])
        present_count = sum(1 for a in att_records if a["is_present"])
        late_count = sum(1 for a in att_records if a["is_late"])
        wfh_count = sum(1 for a in att_records if a["work_mode"] == "wfh")

        att_rate = round((present_count / working_days_count * 100), 1)
        att_rate = min(100.0, att_rate)
        punctuality_rate = (
            round(((present_count - late_count) / present_count * 100), 1)
            if present_count > 0
            else 100.0
        )

        logged_hours = user_hours.get(uid, 0.0)
        target_hours = round(working_days_count * req_hours, 1)
        hours_fulfillment = (
            round((logged_hours / target_hours * 100), 1) if target_hours > 0 else 100.0
        )

        score, tier = _calc_score(
            completion_rate, on_time_rate, punctuality_rate, hours_fulfillment
        )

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
                "tasks_assigned": assigned_count,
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
            }
        )

    emp_count = len(employees_data) or 1
    team_averages = {
        "avg_score": round(total_scores / emp_count, 1),
        "avg_completion_rate": round(total_completion_rates / emp_count, 1),
        "avg_punctuality_rate": round(total_punctuality_rates / emp_count, 1),
        "total_hours": round(all_team_hours, 1),
        "total_employees": len(employees_data),
        "period_start": start_date,
        "period_end": end_date,
    }

    return {
        "team_averages": team_averages,
        "employees": sorted(employees_data, key=lambda x: x["score"], reverse=True),
    }


@router.get("/employee/{user_id}")
async def employee_performance_detail(
    user_id: str,
    period_type: str = Query("yearly", pattern="^(yearly|quarterly|monthly)$"),
    year: int = Query(2026),
    period: str | None = Query(None),
    db: AsyncSession = Depends(get_db),
    user=Depends(get_current_user),
):
    """Drill-down performance analysis for a single employee."""
    await _check_performance_access(user, db, target_user_id=user_id)
    start_date, end_date, sub_periods = _date_range_for_period(period_type, year, period)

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

    for t, p_name in tasks_all:
        st = t.status or "todo"
        pr = t.priority or "medium"
        status_counts[st] = status_counts.get(st, 0) + 1
        priority_counts[pr] = priority_counts.get(pr, 0) + 1

        is_done = st == "done"
        if is_done:
            completed_tasks += 1
            uat_str = t.updated_at.strftime("%Y-%m-%d") if t.updated_at else today_str
            if not t.due_date or t.due_date >= uat_str:
                on_time_tasks += 1
        elif t.due_date and t.due_date < today_str:
            overdue_tasks += 1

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

    worksheet_highlights = [
        {"date": r[0], "time": r[1], "description": r[2], "duration_minutes": r[3]}
        for r in log_rows[:15]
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
    d_start = datetime.strptime(start_date, "%Y-%m-%d")
    d_end = min(datetime.now(), datetime.strptime(end_date, "%Y-%m-%d"))
    cur_d = d_start
    working_days = 0
    if d_end >= d_start:
        while cur_d <= d_end:
            if cur_d.weekday() < 5:
                working_days += 1
            cur_d += timedelta(days=1)
    working_days = max(1, working_days)

    att_rate = min(100.0, round((present_days / working_days * 100), 1))
    punctuality_rate = (
        round(((present_days - late_days) / present_days * 100), 1) if present_days > 0 else 100.0
    )
    target_hours = round(working_days * req_hours, 1)
    hours_fulfillment = (
        round((total_logged_hours / target_hours * 100), 1) if target_hours > 0 else 100.0
    )

    score, tier = _calc_score(completion_rate, on_time_rate, punctuality_rate, hours_fulfillment)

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
                "period_label": sp["label"],
                "tasks_completed": sp_completed,
                "tasks_assigned": len(sp_tasks),
                "hours_logged": sp_hours,
                "present_days": sp_present,
                "punctuality_rate": sp_punctuality,
            }
        )

    # Automated observations & growth points
    observations = []
    if completion_rate >= 90:
        observations.append(
            f"Exceptional task delivery rate ({completion_rate}%). Consistently finishes assigned projects on time."
        )
    elif completion_rate < 70:
        observations.append(
            f"Task completion rate is below expectations ({completion_rate}%). Consider reviewing task workload or blocker management."
        )

    if punctuality_rate >= 95:
        observations.append(
            f"High punctuality record ({punctuality_rate}% on-time arrivals). Strong workplace discipline."
        )
    elif late_days > 3:
        observations.append(
            f"Noted {late_days} late check-in instances past {late_thresh}. Punctuality improvement recommended."
        )

    if hours_fulfillment >= 95:
        observations.append(
            f"Solid hours logged fulfillment ({hours_fulfillment}% of target hours logged in worksheet)."
        )
    else:
        observations.append(
            f"Worksheet hours logged ({total_logged_hours} hrs) is below target ({target_hours} hrs). Encourage regular daily work logs."
        )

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
        },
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
    }
