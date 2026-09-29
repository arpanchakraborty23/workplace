"""Admin-owned performance scoring criteria.

The admin decides score weights, tier cutoffs, and KPI benchmarks via
Settings; HR/managers/employees consume them read-only. Criteria live as
TEXT JSON columns on CompanySettings (portable across SQLite/Postgres) and
are parsed here with safe fallbacks to the defaults below.
"""

import json
from typing import Any

DEFAULT_SCORE_WEIGHTS: dict[str, float] = {
    "completion": 40.0,
    "on_time": 20.0,
    "punctuality": 25.0,
    "hours": 15.0,
}

DEFAULT_TIER_CUTOFFS: dict[str, float] = {
    "outstanding": 90.0,
    "exceeds": 75.0,
    "meets": 60.0,
}

DEFAULT_KPI_TARGETS: dict[str, Any] = {
    "major_priorities": ["urgent", "high"],
    "urgent_multiplier": 2.0,
    "high_multiplier": 1.5,
    # Null = fall back to team median at computation time.
    "target_cycle_days": None,
    "min_consistency_pct": 80.0,
    "max_rework_pct": 10.0,
}


def _as_float(value: Any, fallback: float) -> float:
    try:
        return float(value)
    except (TypeError, ValueError):
        return fallback


def _parse_json_blob(raw: str | None, default: dict) -> dict:
    if not raw:
        return dict(default)
    try:
        parsed = json.loads(raw)
    except (json.JSONDecodeError, TypeError, ValueError):
        return dict(default)
    if not isinstance(parsed, dict):
        return dict(default)
    merged = dict(default)
    for k, v in parsed.items():
        if k in merged:
            merged[k] = v
    return merged


def load_criteria(cs: Any | None) -> dict[str, Any]:
    """Resolve effective criteria from a CompanySettings row (or None).

    Unknown keys are ignored; missing/invalid blobs fall back to defaults
    per-field so a partially saved row never breaks scoring.
    """
    weights = _parse_json_blob(
        getattr(cs, "score_weights_json", None), DEFAULT_SCORE_WEIGHTS
    )
    cutoffs = _parse_json_blob(
        getattr(cs, "tier_cutoffs_json", None), DEFAULT_TIER_CUTOFFS
    )
    targets = _parse_json_blob(
        getattr(cs, "kpi_targets_json", None), DEFAULT_KPI_TARGETS
    )
    # Coerce numerics; fall back per-key on bad values.
    for k, dflt in DEFAULT_SCORE_WEIGHTS.items():
        weights[k] = _as_float(weights.get(k), dflt)
    for k, dflt in DEFAULT_TIER_CUTOFFS.items():
        cutoffs[k] = _as_float(cutoffs.get(k), dflt)
    targets["urgent_multiplier"] = _as_float(
        targets.get("urgent_multiplier"), DEFAULT_KPI_TARGETS["urgent_multiplier"]
    )
    targets["high_multiplier"] = _as_float(
        targets.get("high_multiplier"), DEFAULT_KPI_TARGETS["high_multiplier"]
    )
    targets["min_consistency_pct"] = _as_float(
        targets.get("min_consistency_pct"), DEFAULT_KPI_TARGETS["min_consistency_pct"]
    )
    targets["max_rework_pct"] = _as_float(
        targets.get("max_rework_pct"), DEFAULT_KPI_TARGETS["max_rework_pct"]
    )
    tcd = targets.get("target_cycle_days")
    if tcd is None:
        targets["target_cycle_days"] = None
    else:
        try:
            v = float(tcd)
            targets["target_cycle_days"] = v if v > 0 else None
        except (TypeError, ValueError):
            targets["target_cycle_days"] = None
    if not isinstance(targets.get("major_priorities"), list):
        targets["major_priorities"] = list(DEFAULT_KPI_TARGETS["major_priorities"])
    return {"weights": weights, "cutoffs": cutoffs, "targets": targets}


def validate_criteria(
    weights: dict[str, Any], cutoffs: dict[str, Any], targets: dict[str, Any]
) -> list[str]:
    """Validate admin-submitted criteria. Returns a list of error strings (empty = valid)."""
    errors: list[str] = []

    for key in DEFAULT_SCORE_WEIGHTS:
        if key not in weights:
            errors.append(f"Missing score weight: {key}")
            continue
        try:
            v = float(weights[key])
        except (TypeError, ValueError):
            errors.append(f"Score weight '{key}' must be a number")
            continue
        if v < 0 or v > 100:
            errors.append(f"Score weight '{key}' must be between 0 and 100")
    if not errors:
        total = sum(float(weights[k]) for k in DEFAULT_SCORE_WEIGHTS)
        if abs(total - 100.0) > 0.01:
            errors.append(f"Score weights must sum to 100 (got {round(total, 2)})")

    vals: dict[str, float] = {}
    for key in DEFAULT_TIER_CUTOFFS:
        if key not in cutoffs:
            errors.append(f"Missing tier cutoff: {key}")
            continue
        try:
            v = float(cutoffs[key])
        except (TypeError, ValueError):
            errors.append(f"Tier cutoff '{key}' must be a number")
            continue
        if v < 0 or v > 100:
            errors.append(f"Tier cutoff '{key}' must be between 0 and 100")
        vals[key] = v
    if len(vals) == 3 and not (
        vals["outstanding"] > vals["exceeds"] > vals["meets"]
    ):
        errors.append("Tier cutoffs must be strictly descending: outstanding > exceeds > meets")

    for key in ("urgent_multiplier", "high_multiplier"):
        raw: Any = targets.get(key)
        if raw is None:
            errors.append(f"KPI target '{key}' must be a number")
            continue
        try:
            v = float(raw)
        except (TypeError, ValueError):
            errors.append(f"KPI target '{key}' must be a number")
            continue
        if v <= 0:
            errors.append(f"KPI target '{key}' must be positive")
    for key in ("min_consistency_pct", "max_rework_pct"):
        raw = targets.get(key)
        if raw is None:
            errors.append(f"KPI target '{key}' must be a number")
            continue
        try:
            v = float(raw)
        except (TypeError, ValueError):
            errors.append(f"KPI target '{key}' must be a number")
            continue
        if v < 0 or v > 100:
            errors.append(f"KPI target '{key}' must be between 0 and 100")
    tcd = targets.get("target_cycle_days")
    if tcd is not None:
        try:
            v = float(tcd)
            if v <= 0:
                errors.append("KPI target 'target_cycle_days' must be positive or null")
        except (TypeError, ValueError):
            errors.append("KPI target 'target_cycle_days' must be a number or null")
    mp = targets.get("major_priorities")
    if not isinstance(mp, list) or not mp or not all(isinstance(x, str) for x in mp):
        errors.append("KPI target 'major_priorities' must be a non-empty list of priority names")

    return errors
