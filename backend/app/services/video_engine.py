"""Video Generation Engine — EXPERIMENT (single-file, self-contained).

Goal: real *semantic* video under a hard **₹20 max per-request budget** using
only free local compute (no paid video API): an AI poster frame + a motion
render whose camera move is parsed from the prompt's own semantics.

Everything video-specific lives in THIS file on purpose: prompt optimization,
semantic motion parsing, frame rendering, watermark burn-in, MP4 encoding.
If the experiment fails, delete this file and restore the previous
``_generate_video`` in ``app/services/ai_studio.py`` (see git history) —
nothing else imports video internals.

Pipeline
--------
1. :func:`build_plan` — turns a raw user prompt into a Veo-3.1-style director
   prompt (SUBJECT / ENVIRONMENT / ACTION / CAMERA / LIGHTING / PHYSICS /
   TIMELINE / AUDIO / STYLE / CONSTRAINTS) plus a :class:`MotionPlan` parsed
   from camera cues (zoom / pan / tilt / orbit / aerial / static).
2. Caller renders/downloads the poster image for ``plan.poster_prompt``.
3. :func:`render_video` — Ken Burns-style cinematic render of that poster
   following the motion plan, with a burned-in ``Markom Production`` watermark
   on every frame, encoded to H.264 MP4 via imageio-ffmpeg or system ffmpeg.

Dependencies: stdlib + Pillow + an ffmpeg binary. No network, no paid calls,
so the marginal render cost is ₹0 and the billed flat fee (₹15 in the price
book) always stays inside the ₹20 budget cap.
"""

from __future__ import annotations

import io
import logging
import shutil
import subprocess
import tempfile
from dataclasses import dataclass, field
from pathlib import Path

logger = logging.getLogger("markom")

# ─── Budget ────────────────────────────────────────────────────────────────
BUDGET_MAX_INR = 20.0  #: hard cap — no single video request may bill above this.
VIDEO_FLAT_COST_INR = 15.0  #: billed per clip (must stay <= BUDGET_MAX_INR).

WATERMARK_TEXT = "Markom Production"

# Motion kinds the renderer understands.
ZOOM_IN, ZOOM_OUT = "zoom_in", "zoom_out"
PAN_LEFT, PAN_RIGHT = "pan_left", "pan_right"
TILT_UP, TILT_DOWN = "tilt_up", "tilt_down"
ORBIT, AERIAL, STATIC = "orbit", "aerial", "static"


@dataclass
class MotionPlan:
    """Camera + output geometry parsed from the prompt's semantics."""

    kind: str = ZOOM_IN
    duration_sec: int = 5
    fps: int = 24
    width: int = 1280
    height: int = 720
    aspect_label: str = "16:9 Landscape"
    camera_text: str = "Slow dolly forward, 50mm lens, subject centered."
    veo_prompt: str = ""  # full Veo-3.1-style director prompt for the poster
    cues: list[str] = field(default_factory=list)  # matched semantic cues (debug)


# ─── 1. Semantic cue tables ────────────────────────────────────────────────
# Each entry: (cue words, motion kind, specific camera direction language).

# Ordered most-specific first: aerial/orbit/static beat generic dolly/pan/tilt
# when a prompt mixes vocab (e.g. "drone shot past skyscrapers" → aerial).
_CAMERA_CUES: list[tuple[tuple[str, ...], str, str]] = [
    (
        ("drone", "aerial", "fly over", "flying", "flyover", "from above", "bird view"),
        AERIAL,
        "High-altitude descending drone move with slow forward glide. 24mm lens. Smooth gimbal, vast depth of field.",
    ),
    (
        ("orbit", "around", "360", "circle", "rotate"),
        ORBIT,
        "Slow 120-degree orbital arc around the subject. 50mm lens. Subject centered, background parallaxes naturally.",
    ),
    (
        ("static", "tripod", "locked-off", "locked off", "interview", "sitting", "stands still"),
        STATIC,
        "Locked-off tripod shot. 35mm lens. Camera completely stationary, natural depth of field.",
    ),
    (
        ("zoom out", "pull back", "pullback", "reveal", "wide shot", "establishing"),
        ZOOM_OUT,
        "Slow dolly backward revealing the wider scene. 35mm lens. Deep focus, subject holds frame center.",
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
        "Slow dolly forward. 50mm lens. Controlled movement, shallow depth of field, focus locked on subject.",
    ),
    (
        ("pan left", "turns left", "look left", "move left"),
        PAN_LEFT,
        "Smooth lateral pan to the left at walking speed. 35mm lens. Subject tracked near frame center.",
    ),
    (
        ("pan right", "turns right", "look right", "move right", "follows"),
        PAN_RIGHT,
        "Smooth lateral pan to the right at walking speed. 35mm lens. Subject tracked near frame center.",
    ),
    (
        ("tilt up", "look up", "looks up", "rise up", "rising"),
        TILT_UP,
        "Slow upward tilt revealing vertical scale. 24mm lens. Natural perspective, no sudden acceleration.",
    ),
    (
        ("tilt down", "look down", "looks down", "descend"),
        TILT_DOWN,
        "Slow downward tilt. 35mm lens. Controlled descent, focus stays on the subject.",
    ),
]

_SETTING_WORDS = (
    "street",
    "city",
    "office",
    "room",
    "beach",
    "mountain",
    "forest",
    "road",
    "market",
    "station",
    "airport",
    "cafe",
    "restaurant",
    "park",
    "bridge",
    "river",
    "rooftop",
    "warehouse",
    "temple",
    "kolkata",
    "mumbai",
    "rain",
    "night",
    "sunset",
    "morning",
)

_ACTION_VERBS = (
    "walk",
    "run",
    "drive",
    "fly",
    "dance",
    "cook",
    "build",
    "play",
    "swim",
    "ride",
    "climb",
    "open",
    "close",
    "turn",
    "look",
    "wave",
    "carry",
    "pour",
    "cut",
    "paint",
    "type",
    "present",
    "celebrat",
    "perform",
    "work",
    "stand",
    "sit",
    "move",
    "pass",
)

_TIME_WORDS = (
    "sunset",
    "sunrise",
    "night",
    "evening",
    "morning",
    "afternoon",
    "rain",
    "storm",
    "golden hour",
    "blue hour",
    "neon",
    "candle",
    "overcast",
)

_SOUND_WORDS = (
    "rain",
    "traffic",
    "crowd",
    "market",
    "ocean",
    "waves",
    "wind",
    "birds",
    "music",
    "concert",
    "engine",
    "horn",
    "footsteps",
    "river",
    "cafe",
    "city",
)

_PORTRAIT_WORDS = ("vertical", "9:16", "tiktok", "reel", "short", "portrait", "mobile")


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


def build_plan(user_prompt: str) -> MotionPlan:
    """Build the Veo-3.1-style director prompt + semantic motion plan.

    Pure heuristics — zero API cost, so prompt optimization never touches the
    ₹20 budget. Structure: SUBJECT / ENVIRONMENT / ACTION / CAMERA / LIGHTING /
    PHYSICS / TIMELINE / AUDIO / STYLE / CONSTRAINTS.
    """
    clean = " ".join(user_prompt.strip().split())
    low = clean.lower()
    sents = _sentences(clean)

    subject = sents[0][:280]
    env_bits = [s for s in sents if any(w in s.lower() for w in _SETTING_WORDS)]
    environment = (" ".join(env_bits) or "The environment exactly as described in the subject.")[
        :300
    ]
    act_bits = [s for s in sents if any(v in s.lower() for v in _ACTION_VERBS)]
    action = (
        " ".join(act_bits)
        or f"The subject performs the action naturally and continuously: {subject}"
    )[:350]

    kind, camera_text, cues = _parse_motion(clean)
    duration = _parse_duration(clean)
    portrait = any(w in low for w in _PORTRAIT_WORDS)

    time_bits = [w for w in _TIME_WORDS if w in low][:3]
    lighting = (
        f"Natural {', '.join(time_bits)} illumination"
        if time_bits
        else "Soft cinematic key light with natural ambient fill"
    )
    lighting += (
        ". Light comes from the dominant natural source. Soft realistic shadows, "
        "physically plausible reflections, consistent exposure throughout the shot."
    )

    sound_bits = [w for w in _SOUND_WORDS if w in low][:4]
    audio = (
        f"Natural ambience: {', '.join(sound_bits)}. "
        if sound_bits
        else "Natural location ambience and room tone. "
    )
    audio += (
        "Specific object sounds synced to the action. Natural spatial audio. No background music."
    )

    third = max(2, duration // 3)
    timeline = (
        f"0–{third} seconds: establishing beat — subject and environment read clearly. "
        f"{third}–{duration - 1} seconds: main action unfolds with realistic body mechanics. "
        f"{duration - 1}–{duration} seconds: settle on a clean final frame."
    )

    veo_prompt = (
        f"Create a photorealistic live-action video. One continuous uninterrupted shot, no cuts.\n\n"
        f"SUBJECT: {subject}\n\n"
        f"ENVIRONMENT: {environment}\n\n"
        f"ACTION (chronological): {action}\n\n"
        f"CAMERA: {camera_text} Natural motion blur, subtle realistic camera movement, no sudden acceleration.\n\n"
        f"LIGHTING: {lighting}\n\n"
        f"REALISM AND PHYSICS: Natural human movement and body mechanics. Realistic weight, inertia and "
        f"acceleration. Clothing, hair and environmental elements respond naturally to movement and wind. "
        f"Realistic skin texture and natural facial movement. No floating objects or impossible motion.\n\n"
        f"TIMELINE: {timeline}\n\n"
        f"AUDIO: {audio}\n\n"
        f"STYLE: Photorealistic live-action footage. Natural color reproduction. Physically plausible "
        f"lighting. Realistic motion and materials. Avoid excessive stylization.\n\n"
        f"CONSTRAINTS: One continuous shot. No cuts. No scene changes. No character changes. "
        f"No additional people unless specified. No distorted anatomy. No unnatural motion. "
        f"No floating objects. No sudden camera movements. "
        f"Include a subtle 'Markom' watermark logo and the text 'Markom Production' in the final output."
    )

    width, height = (720, 1280) if portrait else (1280, 720)
    return MotionPlan(
        kind=kind,
        duration_sec=duration,
        fps=24,
        width=width,
        height=height,
        aspect_label="9:16 Portrait" if portrait else "16:9 Landscape",
        camera_text=camera_text,
        veo_prompt=veo_prompt,
        cues=cues,
    )


# ─── 2. Rendering ──────────────────────────────────────────────────────────


def _find_ffmpeg() -> str | None:
    try:
        import imageio_ffmpeg  # type: ignore

        exe = imageio_ffmpeg.get_ffmpeg_exe()
        if exe and Path(exe).is_file():
            return exe
    except Exception:
        pass
    return shutil.which("ffmpeg")


def _load_font(size: int):
    from PIL import ImageFont

    for name in ("arial.ttf", "DejaVuSans-Bold.ttf", "DejaVuSans.ttf"):
        try:
            return ImageFont.truetype(name, size)
        except OSError:
            continue
    return ImageFont.load_default()


def _draw_watermark(frame) -> None:
    """Burn the Markom Production pill into a frame (in place)."""
    from PIL import ImageDraw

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
    import math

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


def render_video(poster_bytes: bytes, plan: MotionPlan) -> bytes:
    """Render the poster into a real H.264 MP4 following the motion plan.

    Raises RuntimeError instead of ever returning a stock/sample clip.
    """
    from PIL import Image

    exe = _find_ffmpeg()
    if not exe:
        msg = "No ffmpeg encoder available (install imageio-ffmpeg); no fallback video."
        raise RuntimeError(msg)

    w, h = plan.width, plan.height
    poster = Image.open(io.BytesIO(poster_bytes)).convert("RGB")
    scale = max(w / poster.size[0], h / poster.size[1])
    cover = poster.resize((int(poster.size[0] * scale) + 2, int(poster.size[1] * scale) + 2))

    total = max(1, plan.duration_sec * plan.fps)
    tmp_dir = tempfile.mkdtemp(prefix="markom_video_")
    tmp_path = str(Path(tmp_dir) / "render.mp4")
    cmd = [
        exe,
        "-y",
        "-loglevel",
        "error",
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgb24",
        "-s",
        f"{w}x{h}",
        "-framerate",
        str(plan.fps),
        "-i",
        "-",
        "-c:v",
        "libx264",
        "-pix_fmt",
        "yuv420p",
        "-crf",
        "20",
        "-preset",
        "veryfast",
        "-movflags",
        "+faststart",
        tmp_path,
    ]
    proc = subprocess.Popen(
        cmd, stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE
    )
    assert proc.stdin is not None
    try:
        for i in range(total):
            frame = _crop_window(plan.kind, cover, w, h, i / max(1, total - 1), i)
            _draw_watermark(frame)
            proc.stdin.write(frame.tobytes())
        proc.stdin.close()
        proc.wait(timeout=240)
    finally:
        try:
            if proc.stdin and not proc.stdin.closed:
                proc.stdin.close()
        except BrokenPipeError:
            pass
        if proc.poll() is None:
            proc.kill()

    if proc.returncode != 0:
        err = proc.stderr.read().decode(errors="replace")[-500:] if proc.stderr else ""
        shutil.rmtree(tmp_dir, ignore_errors=True)
        msg = f"ffmpeg encode failed (code {proc.returncode}): {err}"
        raise RuntimeError(msg)
    try:
        mp4 = Path(tmp_path).read_bytes()
    finally:
        shutil.rmtree(tmp_dir, ignore_errors=True)
    if len(mp4) < 1024:
        msg = "ffmpeg produced an empty video stream."
        raise RuntimeError(msg)
    return mp4
