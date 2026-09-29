from __future__ import annotations

import shutil
from pathlib import Path

try:
    import imageio_ffmpeg  # type: ignore
except ImportError:  # optional dep (Docker slim) — fall back to system ffmpeg
    imageio_ffmpeg = None  # type: ignore[assignment]
from PIL import ImageFont


def _load_font(size: int):
    """Best-effort truetype font, falling back to PIL's bitmap default."""

    for name in ("arial.ttf", "DejaVuSans-Bold.ttf", "DejaVuSans.ttf"):
        try:
            return ImageFont.truetype(name, size)
        except OSError:
            continue
    return ImageFont.load_default()


def _ffmpeg_exe() -> str | None:
    """imageio-ffmpeg static binary first, then system ffmpeg on PATH."""
    try:
        if imageio_ffmpeg is not None:
            exe = imageio_ffmpeg.get_ffmpeg_exe()
            if exe and Path(exe).is_file():
                return exe
    except Exception:
        pass
    return shutil.which("ffmpeg")
