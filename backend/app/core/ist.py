from datetime import datetime, timedelta, timezone

IST = timezone(timedelta(hours=5, minutes=30))


def now_ist() -> datetime:
    # Return naive datetime in IST wall time for TIMESTAMP WITHOUT TIME ZONE columns
    return datetime.now(IST).replace(tzinfo=None)


def now_ist_iso() -> str:
    return datetime.now(IST).replace(tzinfo=None).isoformat()
