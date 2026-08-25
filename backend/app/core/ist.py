from datetime import datetime, timezone, timedelta

IST = timezone(timedelta(hours=5, minutes=30))

def now_ist() -> datetime:
    return datetime.now(IST)

def now_ist_iso() -> str:
    return datetime.now(IST).isoformat()
