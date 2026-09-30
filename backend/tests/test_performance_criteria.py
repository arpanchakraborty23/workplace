"""Tests for admin-owned performance scoring criteria."""

import json

from app.models.hr import CompanySettings
from app.utils.performance import _calc_score
from app.utils.performance_criteria import (
    DEFAULT_KPI_TARGETS,
    DEFAULT_SCORE_WEIGHTS,
    DEFAULT_TIER_CUTOFFS,
    load_criteria,
    validate_criteria,
)


class _FakeSettings:
    def __init__(self, weights=None, cutoffs=None, targets=None):
        self.score_weights_json = weights
        self.tier_cutoffs_json = cutoffs
        self.kpi_targets_json = targets


def test_load_criteria_defaults_when_empty():
    criteria = load_criteria(_FakeSettings())
    assert criteria["weights"] == DEFAULT_SCORE_WEIGHTS
    assert criteria["cutoffs"] == DEFAULT_TIER_CUTOFFS
    assert criteria["targets"]["major_priorities"] == ["urgent", "high"]


def test_load_criteria_merges_partial_json():
    cs = _FakeSettings(weights=json.dumps({"completion": 50.0}))
    criteria = load_criteria(cs)
    assert criteria["weights"]["completion"] == 50.0
    # Other keys fall back to defaults
    assert criteria["weights"]["on_time"] == DEFAULT_SCORE_WEIGHTS["on_time"]


def test_load_criteria_invalid_blob_falls_back():
    cs = _FakeSettings(weights="not-json{{{", cutoffs=None, targets=None)
    criteria = load_criteria(cs)
    assert criteria["weights"] == DEFAULT_SCORE_WEIGHTS


def test_validate_criteria_accepts_defaults():
    errors = validate_criteria(
        dict(DEFAULT_SCORE_WEIGHTS), dict(DEFAULT_TIER_CUTOFFS), dict(DEFAULT_KPI_TARGETS)
    )
    assert errors == []


def test_validate_criteria_rejects_bad_sum():
    errors = validate_criteria(
        {"completion": 50, "on_time": 50, "punctuality": 50, "hours": 50},
        dict(DEFAULT_TIER_CUTOFFS),
        dict(DEFAULT_KPI_TARGETS),
    )
    assert any("sum to 100" in e for e in errors)


def test_validate_criteria_rejects_non_descending_cutoffs():
    errors = validate_criteria(
        dict(DEFAULT_SCORE_WEIGHTS),
        {"outstanding": 70, "exceeds": 75, "meets": 60},
        dict(DEFAULT_KPI_TARGETS),
    )
    assert any("descending" in e for e in errors)


def test_calc_score_default_matches_historical_formula():
    score, tier = _calc_score(100.0, 100.0, 100.0, 100.0)
    assert score == 100.0
    assert tier == "Outstanding"
    score, tier = _calc_score(50.0, 50.0, 50.0, 50.0)
    assert score == 50.0
    assert tier == "Needs Improvement"


def test_calc_score_uses_custom_weights_and_cutoffs():
    weights = {"completion": 100.0, "on_time": 0.0, "punctuality": 0.0, "hours": 0.0}
    cutoffs = {"outstanding": 95.0, "exceeds": 80.0, "meets": 50.0}
    score, tier = _calc_score(80.0, 0.0, 0.0, 0.0, weights, cutoffs)
    assert score == 80.0
    assert tier == "Exceeds Expectations"


def test_company_settings_model_has_criteria_columns():
    cols = {c.name for c in CompanySettings.__table__.columns}
    assert {"score_weights_json", "tier_cutoffs_json", "kpi_targets_json"} <= cols
