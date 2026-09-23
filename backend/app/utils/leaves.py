from datetime import datetime


def _days(a: str, b: str) -> int:
    try:
        d1 = datetime.strptime(a, "%Y-%m-%d")
        d2 = datetime.strptime(b, "%Y-%m-%d")
        return max(1, (d2 - d1).days + 1)
    except Exception:
        return 1
