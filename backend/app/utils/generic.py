import json
from typing import Any

from fastapi import Request

from app.models.audit import AuditLog


def _audit(
    request: Request,
    user: dict,
    action: str,
    entity_type: str,
    entity_id: str | None,
    details: dict | None = None,
):
    try:
        ip = request.client.host if request.client else None
    except Exception:
        ip = None
    return AuditLog(
        user_id=user.get("user_id", "unknown"),
        user_email=getattr(user.get("profile"), "email", None) if user.get("profile") else None,
        user_name=getattr(user.get("profile"), "full_name", None) if user.get("profile") else None,
        action=action,
        entity_type=entity_type,
        entity_id=entity_id,
        details=json.dumps(details, default=str) if details else None,
        ip_address=ip,
    )

def _serialize_row(obj: Any, model: Any) -> dict[str, Any]:
    return {column.name: getattr(obj, column.name) for column in model.__table__.columns}

def _coerce(colattr, v):
    """Best-effort coercion of a query-string value to the column's Python type
    so numeric/boolean comparisons work (URL params arrive as strings)."""
    pytype = getattr(getattr(colattr, "type", None), "python_type", None)
    if pytype is bool:
        return v in (True, "true", "True", "1", 1)
    if pytype in (int, float):
        try:
            return pytype(v)
        except (TypeError, ValueError):
            return v
    return v

def _apply_filters(stmt, model, params: dict):
    # Canonical forms: `col=val` (eq) or `op__col=val` where op in
    # eq/neq/gt/gte/lt/lte/in/ilike. `in` values are comma-separated.
    # `ilike` does case-insensitive pattern match (%val%).
    for k, v in params.items():
        if k in ("order", "limit", "offset", "single", "select"):
            continue
        if "__" in k:
            op, col = k.split("__", 1)
        else:
            op, col = "eq", k
        if not hasattr(model, col):
            continue
        colattr = getattr(model, col)
        if op == "in":
            vals = v.split(",") if isinstance(v, str) else (v if isinstance(v, list) else [v])
            vals = [_coerce(colattr, x) for x in vals]
            stmt = stmt.where(colattr.in_(vals))
        elif op == "eq":
            stmt = stmt.where(colattr == _coerce(colattr, v))
        elif op == "neq":
            stmt = stmt.where(colattr != _coerce(colattr, v))
        elif op == "gt":
            stmt = stmt.where(colattr > _coerce(colattr, v))
        elif op == "gte":
            stmt = stmt.where(colattr >= _coerce(colattr, v))
        elif op == "lt":
            stmt = stmt.where(colattr < _coerce(colattr, v))
        elif op == "lte":
            stmt = stmt.where(colattr <= _coerce(colattr, v))
        elif op == "ilike":
            stmt = stmt.where(colattr.ilike(f"%{v}%"))
    return stmt
