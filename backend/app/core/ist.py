from datetime import datetime, timedelta, timezone

IST = timezone(timedelta(hours=5, minutes=30))


def now_ist() -> datetime:
    # Return naive datetime in IST wall time for TIMESTAMP WITHOUT TIME ZONE columns
    return datetime.now(IST).replace(tzinfo=None)


def now_ist_iso() -> str:
    return datetime.now(IST).replace(tzinfo=None).isoformat()


def to_ist_naive(dt_val: str | datetime | None) -> datetime:
    """Parse any datetime string (UTC with Z, offset, or naive) into naive IST wall-clock datetime."""
    if not dt_val:
        return now_ist()
    if isinstance(dt_val, datetime):
        if dt_val.tzinfo is not None:
            return dt_val.astimezone(IST).replace(tzinfo=None)
        return dt_val
    s = str(dt_val).strip()
    if not s:
        return now_ist()
    try:
        if s.endswith("Z"):
            clean = s[:-1] + "+00:00"
            dt = datetime.fromisoformat(clean)
            return dt.astimezone(IST).replace(tzinfo=None)
        dt = datetime.fromisoformat(s)
        if dt.tzinfo is not None:
            return dt.astimezone(IST).replace(tzinfo=None)
        return dt
    except Exception:
        pass
    try:
        if len(s) == 10:
            return datetime.strptime(s, "%Y-%m-%d")
    except Exception:
        pass
    return now_ist()
