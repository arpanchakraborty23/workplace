"""Tests for Phase 1 performance helpers: weekly ranges, deltas, KPI math."""

from datetime import datetime

from app.utils.performance import (
    _build_observations,
    _cycle_days,
    _date_range_for_period,
    _impact_for_tasks,
    _previous_range,
    _rates_from_buckets,
    _work_minutes,
    _working_days,
)


def test_weekly_range_w1():
    start, end, subs = _date_range_for_period("weekly", 2026, "9", 1)
    assert (start, end) == ("2026-09-01", "2026-09-07")
    assert len(subs) == 7
    assert subs[0] == {
        "key": "2026-09-01",
        "label": "Tue 1",
        "start": "2026-09-01",
        "end": "2026-09-01",
    }


def test_weekly_range_w5_clamped_to_month_end():
    start, end, subs = _date_range_for_period("weekly", 2026, "2", 9)
    # Feb 2026 has 28 days -> 4 weeks; week clamps to W4 (22-28)
    assert (start, end) == ("2026-02-22", "2026-02-28")
    assert len(subs) == 7


def test_weekly_range_w5_long_month():
    start, end, subs = _date_range_for_period("weekly", 2026, "8", 5)
    assert (start, end) == ("2026-08-29", "2026-08-31")
    assert len(subs) == 3


def test_previous_range_weekly_rollover():
    assert _previous_range("weekly", 2026, "9", 2) == (2026, "9", 1)
    # W1 of March -> last week of Feb 2026 (4 weeks)
    assert _previous_range("weekly", 2026, "3", 1) == (2026, "2", 4)
    # W1 of January -> last week of Dec 2025 (5 weeks: 29-31 + ...)
    assert _previous_range("weekly", 2026, "1", 1) == (2025, "12", 5)


def test_previous_range_monthly_quarterly_yearly():
    assert _previous_range("monthly", 2026, "3") == (2026, "2", None)
    assert _previous_range("monthly", 2026, "1") == (2025, "12", None)
    assert _previous_range("quarterly", 2026, "Q3") == (2026, "Q2", None)
    assert _previous_range("quarterly", 2026, "Q1") == (2025, "Q4", None)
    assert _previous_range("yearly", 2026, None) == (2025, None, None)


def test_work_minutes():
    assert _work_minutes("09:30", "18:30") == 540
    assert _work_minutes("10:00", "10:00") == 0
    assert _work_minutes(None, "18:30") == 0
    assert _work_minutes("bad", "18:30") == 0


def test_cycle_days():
    created = datetime(2026, 9, 1, 10, 0)
    assert _cycle_days(created, "2026-09-04", datetime(2026, 9, 5)) == 3.0
    # Falls back to updated_at when completed_at is missing
    assert _cycle_days(created, None, datetime(2026, 9, 2, 10, 0)) == 1.0
    assert _cycle_days(None, None, None) is None


def test_rates_from_buckets():
    tasks = [
        {"is_done": True, "is_on_time": True, "is_overdue": False},
        {"is_done": True, "is_on_time": False, "is_overdue": False},
        {"is_done": False, "is_on_time": False, "is_overdue": True},
        {"is_done": False, "is_on_time": False, "is_overdue": False},
    ]
    att = [
        {"is_present": True, "is_late": False},
        {"is_present": True, "is_late": True},
    ]
    rates = _rates_from_buckets(tasks, att, 16.0, 2, 8.0)
    assert rates["completion_rate"] == 50.0
    assert rates["on_time_rate"] == 50.0
    assert rates["attendance_rate"] == 100.0
    assert rates["punctuality_rate"] == 50.0
    assert rates["hours_fulfillment"] == 100.0
    assert rates["overdue"] == 1.0


def test_impact_for_tasks():
    targets = {
        "major_priorities": ["urgent", "high"],
        "urgent_multiplier": 2.0,
        "high_multiplier": 1.5,
    }
    count, score = _impact_for_tasks(["urgent", "high", "medium", "urgent"], targets)
    assert count == 3
    assert score == 5.5


def test_build_observations_shape():
    obs = _build_observations(95.0, 98.0, 100.0, 160.0, 160.0, 0, "10:00", "Outstanding")
    assert set(obs.keys()) == {"strengths", "growth_areas", "recommendation"}
    assert len(obs["strengths"]) == 3
    assert obs["growth_areas"] == []
    assert isinstance(obs["recommendation"], str) and obs["recommendation"]

    obs2 = _build_observations(50.0, 80.0, 60.0, 90.0, 160.0, 5, "10:00", "Needs Improvement")
    assert len(obs2["growth_areas"]) == 3
    assert obs2["strengths"] == []


def test_working_days_week():
    # Mon 2026-09-07 .. Sun 2026-09-13 -> 5 weekdays
    assert _working_days("2026-09-07", "2026-09-13") == 5
    assert _working_days("2026-09-13", "2026-09-07") == 1
