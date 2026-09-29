from __future__ import annotations

import logging
import math

logger = logging.getLogger(__name__)

WATERMARK_TEXT = "MARKOM WORKPLACE"
ZOOM_IN = "zoom_in"
ZOOM_OUT = "zoom_out"
PAN_LEFT = "pan_left"
PAN_RIGHT = "pan_right"
TILT_UP = "tilt_up"
TILT_DOWN = "tilt_down"
ORBIT = "orbit"
AERIAL = "aerial"
STATIC = "static"

# Ordered most-specific first: aerial/orbit/static beat generic dolly/pan/tilt
# when a prompt mixes vocab (e.g. "drone shot past skyscrapers" → aerial).
_CAMERA_CUES: list[tuple[tuple[str, ...], str, str]] = [
    (
        ("drone", "aerial", "fly over", "flying", "flyover", "from above", "bird view"),
        AERIAL,
        "High-altitude descending drone move with slow forward glide. 24mm lens.",
    ),
    (
        ("orbit", "around", "360", "circle", "rotate"),
        ORBIT,
        "Slow 120-degree orbital arc around the subject. 50mm lens.",
    ),
    (
        ("static", "tripod", "locked-off", "locked off", "interview", "sitting", "stands still"),
        STATIC,
        "Locked-off tripod shot. 35mm lens. Camera completely stationary.",
    ),
    (
        ("zoom out", "pull back", "pullback", "reveal", "wide shot", "establishing"),
        ZOOM_OUT,
        "Slow dolly backward revealing the wider scene. 35mm lens.",
    ),
    (
        (
            "zoom in",
            "push in",
            "push-in",
            "close up",
            "close-up",
            "macro",
            "dolly forward",
            "walk forward",
            "drive through",
            "flying through",
            "through the",
        ),
        ZOOM_IN,
        "Slow dolly forward. 50mm lens.",
    ),
    (
        ("pan left", "turns left", "look left", "move left"),
        PAN_LEFT,
        "Smooth lateral pan to the left. 35mm lens.",
    ),
    (
        ("pan right", "turns right", "look right", "move right", "follows"),
        PAN_RIGHT,
        "Smooth lateral pan to the right. 35mm lens.",
    ),
    (
        ("tilt up", "look up", "looks up", "rise up", "rising"),
        TILT_UP,
        "Slow upward tilt revealing vertical scale. 24mm lens.",
    ),
    (
        ("tilt down", "look down", "looks down", "descend"),
        TILT_DOWN,
        "Slow downward tilt. 35mm lens.",
    ),
]


import shutil
from pathlib import Path

try:
    import imageio_ffmpeg  # type: ignore
except ImportError:  # optional dep (Docker slim) — fall back to system ffmpeg
    imageio_ffmpeg = None  # type: ignore[assignment]
from PIL import ImageDraw, ImageFont


def _sentences(text: str) -> list[str]:
    parts = [s.strip() for s in text.replace("\n", " ").split(".") if s.strip()]
    return parts or [text.strip()]


def _parse_motion(prompt: str) -> tuple[str, str, list[str]]:
    """Return (motion kind, camera direction text, matched cues). First cue wins."""
    low = prompt.lower()
    for words, kind, camera in _CAMERA_CUES:
        hit = next((w for w in words if w in low), None)
        if hit:
            return kind, camera, [hit]
    return ZOOM_IN, _CAMERA_CUES[1][2], ["default-push-in"]


def _parse_duration(prompt: str) -> int:
    """Clip length 5–8 s: longer when the prompt implies a sequence. Bounded for cost/time."""
    low = prompt.lower()
    if any(w in low for w in ("10 second", "10-second", "10s", "long scene", "timeline")):
        return 8
    if any(w in low for w in ("8 second", "8-second", "8s", "sequence")):
        return 8
    if any(w in low for w in ("6 second", "6-second", "slow")):
        return 6
    return 5


def _find_ffmpeg() -> str | None:
    try:
        if imageio_ffmpeg is not None:
            exe = imageio_ffmpeg.get_ffmpeg_exe()
            if exe and Path(exe).is_file():
                return exe
    except Exception:
        pass
    return shutil.which("ffmpeg")


def _load_font(size: int):

    for name in ("arial.ttf", "DejaVuSans-Bold.ttf", "DejaVuSans.ttf"):
        try:
            return ImageFont.truetype(name, size)
        except OSError:
            continue
    return ImageFont.load_default()


def _draw_watermark(frame) -> None:
    """Burn the Markom Production pill into a frame (in place)."""

    w, h = frame.size
    draw = ImageDraw.Draw(frame)
    font = _load_font(max(18, w // 52))
    bbox = draw.textbbox((0, 0), WATERMARK_TEXT, font=font)
    tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
    m = 18
    draw.rounded_rectangle(
        [w - tw - m * 2, h - th - m, w - m // 2, h - m // 2],
        radius=10,
        fill=(0, 0, 0, 110),
    )
    draw.text((w - tw - m * 1.5, h - th - m + 2), WATERMARK_TEXT, font=font, fill=(255, 255, 255))


def _crop_window(kind: str, cover, w: int, h: int, t: float, frame_idx: int):
    """Compute the (left, top) crop for frame progress t in [0, 1]."""

    cw, ch = cover.size
    if kind == ZOOM_IN:
        zoom = 1.0 + 0.14 * t
        fw, fh = int(w * zoom), int(h * zoom)
        frame = cover.resize((fw, fh))
        return frame.crop(
            (
                (fw - w) // 2,
                int((fh - h) * (0.55 - 0.10 * t)),
                (fw - w) // 2 + w,
                int((fh - h) * (0.55 - 0.10 * t)) + h,
            )
        )
    if kind == ZOOM_OUT:
        zoom = 1.14 - 0.14 * t
        fw, fh = int(w * zoom), int(h * zoom)
        frame = cover.resize((fw, fh))
        return frame.crop(((fw - w) // 2, (fh - h) // 2, (fw - w) // 2 + w, (fh - h) // 2 + h))
    if kind in (PAN_LEFT, PAN_RIGHT):
        zoom, fw, fh = 1.18, int(w * 1.18), int(h * 1.18)
        frame = cover.resize((fw, fh))
        span_x = fw - w
        # pan_right: window travels left→right (camera sweeps right); pan_left: reverse.
        x = int(span_x * (t if kind == PAN_RIGHT else 1 - t))
        return frame.crop((x, (fh - h) // 2, x + w, (fh - h) // 2 + h))
    if kind in (TILT_UP, TILT_DOWN):
        zoom, fw, fh = 1.18, int(w * 1.18), int(h * 1.18)
        frame = cover.resize((fw, fh))
        span_y = fh - h
        # tilt_up: window travels bottom→top (camera tilts up); tilt_down: reverse.
        y = int(span_y * (1 - t if kind == TILT_UP else t))
        return frame.crop(((fw - w) // 2, y, (fw - w) // 2 + w, y + h))
    if kind == ORBIT:
        zoom, fw, fh = 1.15, int(w * 1.15), int(h * 1.15)
        frame = cover.resize((fw, fh))
        sway = math.sin(t * math.pi * 2) * 0.5 + 0.5  # 0→1→0 arc
        x = int((fw - w) * sway)
        y = int((fh - h) * (0.5 + 0.15 * math.sin(t * math.pi)))
        return frame.crop((x, y, x + w, y + h))
    if kind == AERIAL:
        zoom = 1.16 - 0.10 * t  # descending reveal
        fw, fh = int(w * zoom), int(h * zoom)
        frame = cover.resize((fw, fh))
        return frame.crop(((fw - w) // 2, 0, (fw - w) // 2 + w, h))
    # STATIC: locked tripod with imperceptible breathing so the clip stays alive.
    zoom = 1.0 + 0.015 * math.sin(frame_idx * 0.15)
    fw, fh = int(w * zoom), int(h * zoom)
    frame = cover.resize((fw, fh))
    return frame.crop(((fw - w) // 2, (fh - h) // 2, (fw - w) // 2 + w, (fh - h) // 2 + h))


WATERMARK_TEXT = "Markom Production"
