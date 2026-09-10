"""Tests for the video_engine experiment + INR budget guard."""

import io

from PIL import Image

from app.services import video_engine as ve
from app.services.model_pricing import MAX_COST_PER_REQUEST_INR


def _poster(w: int = 480, h: int = 270) -> bytes:
    img = Image.new("RGB", (w, h), (25, 50, 80))
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def test_motion_parsing_aerial_beats_generic_nouns():
    plan = ve.build_plan("Cinematic drone shot soaring past glass skyscrapers at golden hour")
    assert plan.kind == ve.AERIAL
    assert "drone" in plan.cues


def test_motion_parsing_orbit_static_zoom():
    assert ve.build_plan("Orbit around a vintage car on a rainy street").kind == ve.ORBIT
    assert ve.build_plan("Static interview, tripod shot in an office").kind == ve.STATIC
    assert ve.build_plan("Zoom out reveal of a mountain valley").kind == ve.ZOOM_OUT
    assert ve.build_plan("Macro push in on a watch").kind == ve.ZOOM_IN
    assert ve.build_plan("Camera follows the man, panning right").kind == ve.PAN_RIGHT


def test_motion_default_and_portrait():
    plan = ve.build_plan("A cat sleeps on a sofa")
    assert plan.kind == ve.ZOOM_IN
    portrait = ve.build_plan("Vertical tiktok dance reel with neon lights")
    assert (portrait.width, portrait.height) == (720, 1280)
    assert portrait.aspect_label == "9:16 Portrait"


def test_duration_bounded_5_to_8():
    assert ve.build_plan("A man walks").duration_sec == 5
    assert ve.build_plan("A 10 second sequence across the market timeline").duration_sec == 8
    for raw in ["walk", "drone flight over the city at dusk", "static interview"]:
        d = ve.build_plan(raw).duration_sec
        assert 5 <= d <= 8


def test_veo_prompt_has_director_structure():
    text = ve.build_plan("A businessman walking in Kolkata during rain").veo_prompt
    for section in (
        "SUBJECT:",
        "ENVIRONMENT:",
        "ACTION",
        "CAMERA:",
        "LIGHTING:",
        "PHYSICS:",
        "TIMELINE:",
        "AUDIO:",
        "STYLE:",
        "CONSTRAINTS:",
    ):
        assert section in text, f"missing {section}"
    assert "Markom" in text  # watermark instruction stays in the prompt


def test_video_flat_cost_inside_budget():
    from app.services.model_pricing import MODEL_PRICING, calculate_cost

    assert ve.VIDEO_FLAT_COST_INR <= ve.BUDGET_MAX_INR
    assert MAX_COST_PER_REQUEST_INR == 20.0
    assert MODEL_PRICING["Veo 2 Video Studio"]["per_call_inr"] == ve.VIDEO_FLAT_COST_INR
    assert calculate_cost("Veo 2 Video Studio", "video", 140, 0) == 15.0
    # Even absurd token counts can never breach the per-request cap.
    assert calculate_cost("Gemini 3.6 Flash", "chat", 10_000_000, 10_000_000) == 20.0


def test_render_produces_real_mp4():
    plan = ve.MotionPlan(kind=ve.ZOOM_IN, duration_sec=1, fps=8, width=320, height=180)
    mp4 = ve.render_video(_poster(), plan)
    assert len(mp4) > 1024
    assert mp4[4:8] == b"ftyp"
