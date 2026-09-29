from calendar import monthrange
from datetime import datetime

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.roles import resolve_permissions
from app.models.user import RolePermission, UserPermission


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
