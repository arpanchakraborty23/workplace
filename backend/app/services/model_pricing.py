"""Static INR price book for AI Studio — single source of truth for cost tracing.

Every AI request is billed from this table (see :func:`calculate_cost`) and the
same table is served to Settings → AI Usage & Cost so admins always see the
exact rate card behind the audit numbers. Amounts are in **Indian Rupees**.

Token models bill per 1M tokens (input + output separately) plus an optional
flat per-call fee (e.g. live-search grounding). Media models bill a flat
per-generation fee. Tweak the numbers here — no other file needs to change.
"""

from __future__ import annotations

CURRENCY = "INR"
CURRENCY_SYMBOL = "₹"
PRICING_VERSION = "2026-09-v1"

#: Hard budget — no single AI request may bill above this (enforced in
#: :func:`calculate_cost`). Keeps video experiments safely under ₹20.
MAX_COST_PER_REQUEST_INR = 20.0

# key → rates. Keys match the normalized display names in routers/ai.py.
MODEL_PRICING: dict[str, dict[str, float | str]] = {
    "Gemini 3.6 Flash": {
        "input_per_1m_inr": 7.50,
        "output_per_1m_inr": 30.00,
        "per_call_inr": 0.0,
        "unit": "per 1M tokens",
        "notes": "Primary chat/code engine (Gemini Developer API + Vertex AI).",
    },
    "Gemini Flash Latest": {
        "input_per_1m_inr": 9.00,
        "output_per_1m_inr": 36.00,
        "per_call_inr": 0.0,
        "unit": "per 1M tokens",
        "notes": "Frontier flash release; billed at latest-model rates.",
    },
    "Gemini 2.5 Flash": {
        "input_per_1m_inr": 6.00,
        "output_per_1m_inr": 24.00,
        "per_call_inr": 0.0,
        "unit": "per 1M tokens",
        "notes": "Enterprise-stable Vertex AI endpoint.",
    },
    "Research Agent": {
        "input_per_1m_inr": 9.00,
        "output_per_1m_inr": 36.00,
        "per_call_inr": 0.50,
        "unit": "per 1M tokens + search fee",
        "notes": "Deep research: 4 parallel live searches + synthesis.",
    },
    "Google Search Grounding": {
        "input_per_1m_inr": 9.00,
        "output_per_1m_inr": 36.00,
        "per_call_inr": 0.25,
        "unit": "per 1M tokens + grounding fee",
        "notes": "Live Google Search grounding with cited sources.",
    },
    "Policy & HR RAG": {
        "input_per_1m_inr": 6.00,
        "output_per_1m_inr": 24.00,
        "per_call_inr": 0.0,
        "unit": "per 1M tokens",
        "notes": "Internal policy retrieval over company handbook.",
    },
    "Imagen 3 Studio": {
        "input_per_1m_inr": 0.0,
        "output_per_1m_inr": 0.0,
        "per_call_inr": 3.00,
        "unit": "flat per image",
        "notes": "One watermarked Ultra-HD render incl. storage.",
    },
    "Veo 2 Video Studio": {
        "input_per_1m_inr": 0.0,
        "output_per_1m_inr": 0.0,
        "per_call_inr": 15.00,
        "unit": "flat per video",
        "notes": "5–8 s HD clip + watermarked poster, rendered per prompt. Inside the ₹20 budget.",
    },
}

# mode → pricing key fallback when the display name is unfamiliar.
_MODE_TO_KEY: dict[str, str] = {
    "chat": "Gemini 3.6 Flash",
    "latest": "Gemini Flash Latest",
    "gemini-2.5": "Gemini 2.5 Flash",
    "research": "Research Agent",
    "web": "Google Search Grounding",
    "image": "Imagen 3 Studio",
    "video": "Veo 2 Video Studio",
    "policy": "Policy & HR RAG",
}


def pricing_key_for(model: str, mode: str = "") -> str:
    """Resolve any model display string / mode to a MODEL_PRICING key."""
    m = (model or "").lower()
    for key in MODEL_PRICING:
        if key.lower() in m:
            return key
    return _MODE_TO_KEY.get((mode or "").lower(), "Gemini 3.6 Flash")


def calculate_cost(
    model: str,
    mode: str = "",
    prompt_tokens: int = 0,
    completion_tokens: int = 0,
) -> float:
    """Real per-request cost in INR, rounded to 6 decimals, hard-capped at the
    ₹20 budget — a request can never bill above ``MAX_COST_PER_REQUEST_INR``."""
    key = pricing_key_for(model, mode)
    rates = MODEL_PRICING[key]
    cost = (
        prompt_tokens * float(rates["input_per_1m_inr"]) / 1_000_000
        + completion_tokens * float(rates["output_per_1m_inr"]) / 1_000_000
        + float(rates["per_call_inr"])
    )
    return round(min(cost, MAX_COST_PER_REQUEST_INR), 6)


def pricing_table() -> list[dict[str, object]]:
    """Rate card for the Settings audit UI (one row per model)."""
    rows: list[dict[str, object]] = []
    for name, rates in MODEL_PRICING.items():
        rows.append({"model": name, **rates, "currency": CURRENCY})
    return rows
