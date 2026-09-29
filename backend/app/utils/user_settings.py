import json

from app.models.user_settings import UserSettings


def _row_to_resp(row: UserSettings) -> dict:
    prefs = None
    if row.preferences:
        try:
            prefs = json.loads(row.preferences)
        except Exception:
            prefs = None
    return {
        "user_id": row.user_id,
        "data_saver": bool(row.data_saver),
        "preferences": prefs,
        "updated_at": row.updated_at,
    }
