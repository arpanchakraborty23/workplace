import json
import re

from sqlalchemy.ext.asyncio import AsyncSession

from app.models.audit import AuditLog


def _slugify(name: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")
    return slug or "policy"


def _audit(db: AsyncSession, user: dict, action: str, entity_id: str, details: dict | None = None):
    db.add(
        AuditLog(
            user_id=user.get("user_id", "unknown"),
            user_email=getattr(user.get("profile"), "email", None) if user.get("profile") else None,
            user_name=getattr(user.get("profile"), "full_name", None)
            if user.get("profile")
            else None,
            action=action,
            entity_type="policy",
            entity_id=entity_id,
            details=json.dumps(details, default=str) if details else None,
        )
    )
