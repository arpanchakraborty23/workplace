from calendar import monthrange
from datetime import datetime, timedelta

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.roles import resolve_permissions
from app.models.user import RolePermission, UserPermission


def _weeks_in_month(year: int, month: int) -> int:
    """Number of calendar-day weeks (W1: 1-7 … W5: 29+) in a month."""
    _, last_day = monthrange(year, month)
    return (last_day + 6) // 7


def _week_bounds(year: int, month: int, week: int) -> tuple[str, str]:
    _, last_day = monthrange(year, month)
    w = max(1, min(_weeks_in_month(year, month), week))
    start_day = (w - 1) * 7 + 1
    end_day = min(start_day + 6, last_day)
    return f"{year}-{month:02d}-{start_day:02d}", f"{year}-{month:02d}-{end_day:02d}"


def _date_range_for_period(
    period_type: str, year: int, period: str | None, week: int | None = None
) -> tuple[str, str, list[dict[str, str]]]:
    """Returns (start_date_str, end_date_str, sub_periods_list).

    weekly: `period` is the month number, `week` the week index within the
    month (W1: days 1-7 … W5: days 29+); sub-periods are the 7 single days
    for day-level drilldown.
    """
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

    if period_type == "monthly":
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

    # weekly (standalone week picker inside a month)
    if period_type == "weekly":
        try:
            m = int(period) if period else datetime.now().month
        except Exception:
            m = datetime.now().month
        m = max(1, min(12, m))
        try:
            w = int(week) if week else 1
        except Exception:
            w = 1
        start_d, end_d = _week_bounds(year, m, w)
        sub_periods = []
        cur = datetime.strptime(start_d, "%Y-%m-%d")
        end = datetime.strptime(end_d, "%Y-%m-%d")
        while cur <= end:
            d = cur.strftime("%Y-%m-%d")
            sub_periods.append(
                {
                    "key": d,
                    "label": f"{cur.strftime('%a')} {cur.day}",
                    "start": d,
                    "end": d,
                }
            )
            cur += timedelta(days=1)
        return start_d, end_d, sub_periods

    # yearly (default)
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
    completion_rate: float,
    on_time_rate: float,
    punctuality_rate: float,
    hours_fulfillment: float,
    weights: dict | None = None,
    cutoffs: dict | None = None,
) -> tuple[float, str]:
    """Composite score from admin-owned criteria.

    weights: {"completion","on_time","punctuality","hours"} summing to 100.
    cutoffs: {"outstanding","exceeds","meets"} strictly descending.
    Defaults preserve the historical 40/20/25/15 + 90/75/60 formula.
    """
    w = weights or {}
    c = cutoffs or {}
    w_completion = float(w.get("completion", 40.0))
    w_on_time = float(w.get("on_time", 20.0))
    w_punctuality = float(w.get("punctuality", 25.0))
    w_hours = float(w.get("hours", 15.0))
    score = round(
        (completion_rate * w_completion / 100.0)
        + (on_time_rate * w_on_time / 100.0)
        + (punctuality_rate * w_punctuality / 100.0)
        + (min(100.0, hours_fulfillment) * w_hours / 100.0),
        1,
    )
    t_outstanding = float(c.get("outstanding", 90.0))
    t_exceeds = float(c.get("exceeds", 75.0))
    t_meets = float(c.get("meets", 60.0))
    if score >= t_outstanding:
        tier = "Outstanding"
    elif score >= t_exceeds:
        tier = "Exceeds Expectations"
    elif score >= t_meets:
        tier = "Meets Expectations"
    else:
        tier = "Needs Improvement"
    return score, tier


def _working_days(start_date: str, end_date: str) -> int:
    """Weekday count in [start, end], capped at today, minimum 1."""
    d_start = datetime.strptime(start_date, "%Y-%m-%d")
    d_end = min(datetime.now(), datetime.strptime(end_date, "%Y-%m-%d"))
    count = 0
    if d_end >= d_start:
        cur = d_start
        while cur <= d_end:
            if cur.weekday() < 5:
                count += 1
            cur += timedelta(days=1)
    return max(1, count)


def _previous_range(
    period_type: str, year: int, period: str | None, week: int | None = None
) -> tuple[int, str | None, int | None]:
    """Returns (prev_year, prev_period, prev_week) for the equivalent previous period.

    Used for period-over-period deltas (current value minus previous value).
    """
    if period_type == "weekly":
        try:
            m = int(period) if period else datetime.now().month
        except Exception:
            m = datetime.now().month
        m = max(1, min(12, m))
        try:
            w = int(week) if week else 1
        except Exception:
            w = 1
        if w > 1:
            return year, str(m), w - 1
        pm, py = (12, year - 1) if m == 1 else (m - 1, year)
        return py, str(pm), _weeks_in_month(py, pm)
    if period_type == "monthly":
        try:
            m = int(period) if period else datetime.now().month
        except Exception:
            m = datetime.now().month
        m = max(1, min(12, m))
        if m > 1:
            return year, str(m - 1), None
        return year - 1, "12", None
    if period_type == "quarterly":
        q = (period or "Q1").upper()
        order = ["Q1", "Q2", "Q3", "Q4"]
        idx = order.index(q) if q in order else 0
        if idx > 0:
            return year, order[idx - 1], None
        return year - 1, "Q4", None
    return year - 1, None, None


def _work_minutes(check_in: str | None, check_out: str | None) -> int:
    """Minutes between HH:MM check-in/out strings; 0 when unparseable."""
    try:
        if not check_in or not check_out:
            return 0
        cin = datetime.strptime(check_in.strip()[:5], "%H:%M")
        cout = datetime.strptime(check_out.strip()[:5], "%H:%M")
        mins = int((cout - cin).total_seconds() // 60)
        return max(0, mins)
    except Exception:
        return 0


def _cycle_days(created_at, completed_at_str: str | None, updated_at) -> float | None:
    """Days from task creation to completion (completed_at, else updated_at)."""
    try:
        if created_at is None:
            return None
        start = (
            created_at.strftime("%Y-%m-%d")
            if hasattr(created_at, "strftime")
            else str(created_at)[:10]
        )
        done_raw = (completed_at_str or "").strip()
        if done_raw:
            end = done_raw[:10]
        elif updated_at is not None:
            end = (
                updated_at.strftime("%Y-%m-%d")
                if hasattr(updated_at, "strftime")
                else str(updated_at)[:10]
            )
        else:
            return None
        delta = datetime.strptime(end, "%Y-%m-%d") - datetime.strptime(start, "%Y-%m-%d")
        return max(0.0, round(delta.total_seconds() / 86400.0, 1))
    except Exception:
        return None


def _rates_from_buckets(
    tasks: list[dict], att: list[dict], logged_hours: float, working_days: int, req_hours: float
) -> dict[str, float]:
    """Pure aggregation of per-user buckets into rates + counts.

    tasks: dicts with is_done / is_on_time. att: dicts with is_present / is_late.
    Shared by the current-period loop and the previous-period delta pass.
    """
    working_days = max(1, working_days)
    assigned = len(tasks)
    completed = sum(1 for t in tasks if t.get("is_done"))
    on_time = sum(1 for t in tasks if t.get("is_on_time"))
    overdue = sum(1 for t in tasks if t.get("is_overdue"))
    present = sum(1 for a in att if a.get("is_present"))
    late = sum(1 for a in att if a.get("is_late"))
    completion_rate = round((completed / assigned * 100), 1) if assigned > 0 else 100.0
    on_time_rate = round((on_time / completed * 100), 1) if completed > 0 else 100.0
    att_rate = min(100.0, round((present / working_days * 100), 1))
    punctuality_rate = round(((present - late) / present * 100), 1) if present > 0 else 100.0
    target_hours = round(working_days * req_hours, 1)
    hours_fulfillment = round((logged_hours / target_hours * 100), 1) if target_hours > 0 else 100.0
    return {
        "assigned": float(assigned),
        "completed": float(completed),
        "overdue": float(overdue),
        "on_time": float(on_time),
        "present": float(present),
        "late": float(late),
        "completion_rate": completion_rate,
        "on_time_rate": on_time_rate,
        "attendance_rate": att_rate,
        "punctuality_rate": punctuality_rate,
        "target_hours": target_hours,
        "hours_fulfillment": hours_fulfillment,
    }


def _impact_for_tasks(completed_priorities: list[str], targets: dict) -> tuple[int, float]:
    """High-impact delivery from completed-task priorities.

    Returns (high_impact_count, impact_score) using the admin's
    major_priorities list and urgent/high multipliers; any other listed
    priority counts with a 1.0 multiplier.
    """
    try:
        majors = targets.get("major_priorities") or []
        u_mult = float(targets.get("urgent_multiplier", 2.0))
        h_mult = float(targets.get("high_multiplier", 1.5))
    except (TypeError, ValueError):
        majors, u_mult, h_mult = [], 2.0, 1.5
    count = 0
    score = 0.0
    for pr in completed_priorities:
        if pr not in majors:
            continue
        count += 1
        if pr == "urgent":
            score += u_mult
        elif pr == "high":
            score += h_mult
        else:
            score += 1.0
    return count, round(score, 1)


def _build_observations(
    completion_rate: float,
    punctuality_rate: float,
    hours_fulfillment: float,
    total_logged_hours: float,
    target_hours: float,
    late_days: int,
    late_thresh: str,
    tier: str,
) -> dict[str, list[str] | str]:
    """Rule-based strengths / growth areas / recommendation object."""
    strengths: list[str] = []
    growth: list[str] = []
    if completion_rate >= 90:
        strengths.append(
            f"Exceptional task delivery rate ({completion_rate}%). Consistently finishes assigned work."
        )
    elif completion_rate < 70:
        growth.append(
            f"Task completion rate is below expectations ({completion_rate}%). Review workload or blocker management."
        )
    if punctuality_rate >= 95:
        strengths.append(
            f"High punctuality record ({punctuality_rate}% on-time arrivals). Strong workplace discipline."
        )
    elif late_days > 3:
        growth.append(
            f"Noted {late_days} late check-in instances past {late_thresh}. Punctuality improvement recommended."
        )
    if hours_fulfillment >= 95:
        strengths.append(
            f"Solid hours fulfillment ({hours_fulfillment}% of target hours logged in worksheet)."
        )
    else:
        growth.append(
            f"Worksheet hours logged ({total_logged_hours} hrs) is below target ({target_hours} hrs). Encourage regular daily work logs."
        )
    if tier == "Outstanding":
        recommendation = "Sustain this trajectory. Candidate for expanded ownership and mentoring responsibilities."
    elif tier == "Exceeds Expectations":
        recommendation = "Strong performance. Focus on consistency to reach the Outstanding band."
    elif tier == "Meets Expectations":
        recommendation = (
            "Solid baseline. Target one growth area above to move into Exceeds Expectations."
        )
    else:
        recommendation = (
            "Prioritize the growth areas above with manager support; review progress next period."
        )
    return {"strengths": strengths, "growth_areas": growth, "recommendation": recommendation}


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
