AUTO_HOUR = 21
AUTO_MINUTE = 0

from datetime import datetime


def _auto_checkout_iso(work_date: str) -> str:
    """Return ISO string for work_date at 21:00 IST, e.g. 2026-03-10T21:00:00+05:30"""
    return f"{work_date}T{AUTO_HOUR:02d}:{AUTO_MINUTE:02d}:00+05:30"


def _should_auto_checkout(work_date: str, now_aware: datetime) -> bool:
    """True if cutoff (21:00 on work_date) has passed relative to now_aware (IST)."""
    today_str = now_aware.strftime("%Y-%m-%d")
    if work_date > today_str:
        return False
    if work_date < today_str:
        return True
    # same day — only after 21:00
    return now_aware.hour > AUTO_HOUR or (
        now_aware.hour == AUTO_HOUR and now_aware.minute >= AUTO_MINUTE
    )
