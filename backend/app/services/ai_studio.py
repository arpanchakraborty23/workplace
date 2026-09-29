from __future__ import annotations

from typing import Any

from langchain_core.callbacks import AsyncCallbackHandler

from app.utils.prompts import (
    BASE_SYSTEM_PROMPT,
    build_structured_user_prompt,
)


class ObservabilityMiddleware(AsyncCallbackHandler):
    async def on_llm_start(  # type: ignore[override]
        self, serialized: dict[str, Any], _prompts: list[str], **_kwargs: Any
    ) -> None:
        logger.info(f"Agent Action Started: {serialized.get('id', ['Unknown'])[-1]}")

    async def on_llm_end(self, _response: Any, **_kwargs: Any) -> None:  # type: ignore[override]
        logger.info("Agent Action Completed.")


import google.auth
from google.auth.transport.requests import Request as GoogleAuthRequest

from app.models.workplace import AIUserMemory, WorkplaceFile
from app.utils.ai_studio import (
    _call_gemini_api_generate,
    _chat_completion,
    _chat_with_policy_rag,
    _chat_with_web_search,
    _check_instant_reply,
    _generate_image,
    _generate_video,
    _make_cache_key,
    _research_agent,
    _save_docs_to_storage,
)

"""AI Studio Service — powers multi-modal chat, web search, image, and video generation.

Supports:
1. Chat mode: Fast reasoning, text generation, and coding using Gemini 3.6 Flash / Gemini Flash Latest / Gemini 2.5 Flash.
2. Web mode: Grounded chat with real-time Google Search grounding and cited sources.
3. Image mode: AI image generation with instant rendering and persistent GCS bucket storage.
4. Video mode: AI video generation with playable MP4 clips, camera motion, and storyboard.
5. Policy mode: Grounded Q&A against company corporate policies using Vertex AI.
6. Real-time Streaming: Token-by-token streaming response generator.
7. Cloud Storage: Automatic persistence of generated assets and markdown files in GCS bucket.
"""

import logging
import os
import re
import urllib.parse
import uuid
from pathlib import Path

from google.cloud import storage
from google.oauth2 import service_account
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.services.cache import cache

logger = logging.getLogger("markom")

_cached_creds = None


class AIStudioService:
    @staticmethod
    def get_gcp_access_token() -> tuple[str | None, str | None]:
        """Obtain valid OAuth2 access token and project ID using GCP service account credentials or ADC."""
        global _cached_creds
        try:
            creds_path = settings.resolved_credentials_path
            if creds_path and os.path.exists(creds_path):
                if _cached_creds is None:
                    _cached_creds, project = google.auth.load_credentials_from_file(
                        creds_path,
                        scopes=["https://www.googleapis.com/auth/cloud-platform"],
                    )
            else:
                if "GOOGLE_APPLICATION_CREDENTIALS" in os.environ and not os.path.exists(
                    os.environ["GOOGLE_APPLICATION_CREDENTIALS"]
                ):
                    del os.environ["GOOGLE_APPLICATION_CREDENTIALS"]
                if _cached_creds is None:
                    _cached_creds, project = google.auth.default(
                        scopes=["https://www.googleapis.com/auth/cloud-platform"]
                    )

            if _cached_creds is not None:
                if not _cached_creds.valid:
                    _cached_creds.refresh(GoogleAuthRequest())
                project = settings.gcp_project_id or getattr(
                    _cached_creds, "project_id", "markom-realestate"
                )
                return _cached_creds.token, project
            return None, None
        except Exception as e:
            logger.warning(f"Error obtaining GCP OAuth token: {e}")
            return None, None

    BASE_SYSTEM_PROMPT = """You are MarKom Workplace AI Studio — an intelligent, direct, and helpful workplace assistant.
    CRITICAL INSTRUCTIONS:
    - Directly output only the final result or answer requested by the user.
    - DO NOT output any chain of thought (CoT), internal thoughts, reasoning steps, analysis, planning notes, or director commentary.
    - When generating images, videos, code, or answers, do NOT explain how you thought about it or show intermediate reasoning. The user only needs the clean result (image, video, or answer) without extra thoughts.
    - Deliver direct, clean, concise responses without unnecessary preamble or meta-commentary.
    """

    # ─── Cache Helpers ────────────────────────────────────────────────────────────

    # Hardcoded instant-reply table for ultra-common conversational turns.
    # These bypass Redis AND the Gemini API entirely, returning in < 1 ms.
    # Add/extend as needed; matched by "any of these tokens in the cleaned prompt".

    # ─── File Persistence Helpers ─────────────────────────────────────────────────

    # Storage-router-aligned dir: served via /api/storage/workplace-files/content
    # as <LOCAL_FALLBACK>/files/ai_generated/... (prefix "files" is added by the router).

    @staticmethod
    async def execute_ai_request(
        db: AsyncSession,
        message: str,
        model_mode: str = "chat",
        session_id: str | None = None,  # noqa: ARG004 - kept for API compat (callers pass session_id=)
        history: list[dict[str, str]] | None = None,
        user_id: str | None = None,
        aspect_ratio: str = "1:1",
        files: list[Any] | None = None,
    ) -> dict[str, Any]:
        """Route AI prompt to the corresponding modality engine with cache-aside, doc export, and file saving."""
        mode = (model_mode or "chat").lower()
        prompt = message.strip()
        low_prompt = prompt.lower()
        # ── Media prompt expansion (for files) ───────────────────────────────────
        if files and (
            mode in ("image", "video")
            or "generate image" in low_prompt
            or "generate video" in low_prompt
        ):
            # Extract visual prompt from uploaded context files
            context_prompt = await _call_gemini_api_generate(
                f"Based on these attached files and the user's request: '{prompt}', write a highly detailed visual description suitable for an AI image/video generator. Do not include conversational text, just the prompt.",
                files=files,
            )
            if context_prompt:
                prompt = context_prompt
                low_prompt = prompt.lower()
        # ── Image generation (persists watermarked file + Files record itself) ──
        if mode == "image":
            return await _generate_image(db, prompt, user_id, aspect_ratio=aspect_ratio)

        # ── Video generation (persists watermarked MP4 + poster + records itself) ─
        if mode == "video":
            return await _generate_video(db, prompt, user_id)

        # ── Keyword-triggered media in chat mode ─────────────────────────────────
        if mode not in ("web", "policy", "research"):
            img_keywords = (
                "generate image",
                "create image",
                "generate an image",
                "make an image",
                "draw an image",
                "draw image",
                "generate picture",
                "create picture",
            )
            vid_keywords = (
                "generate video",
                "create video",
                "generate a video",
                "make a video",
                "render video",
                "render a video",
                "create animation",
            )
            if (
                any(low_prompt.startswith(kw) for kw in img_keywords)
                or "generate image of" in low_prompt
                or "generate an image of" in low_prompt
            ):
                return await _generate_image(db, prompt, user_id, aspect_ratio=aspect_ratio)
            if (
                any(low_prompt.startswith(kw) for kw in vid_keywords)
                or "generate video of" in low_prompt
                or "generate a video of" in low_prompt
            ):
                return await _generate_video(db, prompt, user_id)

        # ── Fast-path: instant reply — skip cache + API entirely ─────────────────
        instant = _check_instant_reply(prompt)
        if instant:
            return {
                "mode": mode,
                "model": "Gemini 3.6 Flash",
                "text": instant,
                "cache_hit": "instant",
                "docs": [],
                "files_saved": False,
            }

        # ── Inject User Memory ───────────────────────────────────────────────────
        if user_id:
            res_mem = await db.execute(select(AIUserMemory).where(AIUserMemory.user_id == user_id))
            mem = res_mem.scalars().first()
            if mem and mem.memory_json and mem.memory_json != "{}" and mem.memory_json != "[]":
                prompt = f"{prompt}\n\n[System Note - User Memory Context: {mem.memory_json}]"

        # ── Cache-aside: L1 + L2 Redis (TTL 1 h) ─────────────────────────────────
        cache_key = _make_cache_key(mode, prompt)
        if not files:
            cached = await cache.get(cache_key)
            if isinstance(cached, dict):
                logger.debug("AI cache hit: key=%s mode=%s", cache_key, mode)
                return {**cached, "cache_hit": True}

        # ── Cache miss → call AI engine ──────────────────────────────────────────

        # --- Dispatch via Map ---
        dispatch_map = {
            "research": lambda: _research_agent(prompt, history),
            "web": lambda: _chat_with_web_search(prompt, history),
            "policy": lambda: _chat_with_policy_rag(db, prompt),
        }

        handler = dispatch_map.get(mode)
        if handler:
            result = await handler()
        else:
            result = await _chat_completion(prompt, history, model_preference=mode, files=files)

        # ── Generate + save DOCX/XLSX/PPTX/TXT for all text responses ────────────
        text_content = result.get("text", "")
        sources = result.get("sources")
        doc_title = prompt[:80] if len(prompt) <= 80 else f"{prompt[:77]}..."

        exported_docs: list[dict] = []
        wants_docs = bool(
            re.search(
                r"(?i)\b(generate|create|make|export|download)\b.*\b(doc|document|word|excel|xlsx|ppt|powerpoint|pdf|file|report|presentation)\b",
                prompt,
            )
        )

        if wants_docs and text_content and len(text_content) > 50:
            try:
                exported_docs = await _save_docs_to_storage(
                    db, doc_title, text_content, sources, user_id
                )
            except Exception as de:
                logger.warning("Doc export error: %s", de)

        result["docs"] = exported_docs
        result["files_saved"] = len(exported_docs) > 0

        # Store in cache (TTL 1 hour)
        await cache.set(cache_key, result, ttl=settings.cache_ttl_ai_chat)
        return result

    @staticmethod
    async def save_markdown_report_to_bucket(
        db: AsyncSession,
        title: str,
        content: str,
        user_id: str | None = None,
    ) -> dict[str, Any]:
        """Save an AI generated response or transcript as a .md file directly into GCS bucket."""
        file_id = uuid.uuid4().hex[:10]
        safe_slug = re.sub(r"[^a-zA-Z0-9_-]", "_", title.lower())[:30].strip("_") or "ai_report"
        filename = f"{safe_slug}_{file_id}.md"
        rel_path = f"files/ai-reports/{filename}"

        data_bytes = content.encode("utf-8")
        stored = False

        try:
            creds_path = settings.resolved_credentials_path
            client_kwargs: dict[str, Any] = {"project": settings.gcp_project_id or None}
            if creds_path and os.path.exists(creds_path):
                client_kwargs["credentials"] = (
                    service_account.Credentials.from_service_account_file(creds_path)
                )
            storage_client = storage.Client(**client_kwargs)
            bucket = storage_client.bucket(settings.gcp_bucket_files or "markom-workplace")
            blob = bucket.blob(rel_path)
            blob.upload_from_string(data_bytes, content_type="text/markdown")
            stored = True
            logger.info("Markdown report uploaded to GCS bucket: %s", rel_path)
        except Exception as e:
            logger.warning("GCS markdown upload failed, using local storage: %s", e)
            local_dir = Path(__file__).resolve().parents[2] / "uploads" / "files" / "ai-reports"
            local_dir.mkdir(parents=True, exist_ok=True)
            (local_dir / filename).write_bytes(data_bytes)
            stored = True

        # Record in workplace_files table so user can access it in Files page
        try:
            wf = WorkplaceFile(
                id=file_id,
                file_name=filename,
                file_path=rel_path,
                file_size=len(data_bytes),
                mime_type="text/markdown",
                uploaded_by=user_id or "system",
                visibility="public",
            )
            db.add(wf)
            await db.commit()
        except Exception as db_err:
            logger.warning("Failed to record workplace markdown file: %s", db_err)

        proxy_url = (
            f"/api/storage/workplace-files/content?path={urllib.parse.quote(rel_path, safe='')}"
        )
        return {
            "file_name": filename,
            "file_path": rel_path,
            "file_size": len(data_bytes),
            "url": proxy_url,
            "bucket": settings.gcp_bucket_files or "markom-workplace",
            "stored": stored,
        }

    # ─── 1. General Chat (Gemini 3.6 Flash / Latest / Vertex AI) ──────────

    # ─── 2. Streaming AI Generator ─────────────────────────────────────────

    # ─── Research Agent (3-parallel search + deep synthesis) ──────────────────────

    @staticmethod
    async def stream_ai_request(
        message: str,
        model_mode: str = "chat",
        _history: list[dict[str, str]] | None = None,
        _db: AsyncSession | None = None,
        _files: list[Any] | None = None,
        user_id: str | None = None,
    ):
        prompt = message.strip()
        _mode = (model_mode or "chat").lower()
        display_model = "Gemini 2.5 Flash Agent"

        db_url_raw = getattr(settings, "database_url", None) or os.getenv(
            "DATABASE_URL", "postgresql://postgres:postgres@localhost:5432/markom"
        )
        db_url = str(db_url_raw).replace("+asyncpg", "")

        try:
            from langchain_core.messages import HumanMessage
            from langchain_google_genai import ChatGoogleGenerativeAI
            from langgraph.checkpoint.postgres.aio import AsyncPostgresSaver
            from langgraph.prebuilt import create_react_agent
            from psycopg_pool import AsyncConnectionPool

            llm = ChatGoogleGenerativeAI(model="gemini-2.5-flash", streaming=True)
            tools: list[Any] = []

            async with AsyncConnectionPool(conninfo=db_url) as pool:
                checkpointer = AsyncPostgresSaver(pool)  # type: ignore[arg-type]
                await checkpointer.setup()

                agent = create_react_agent(
                    llm, tools=tools, checkpointer=checkpointer, state_modifier=BASE_SYSTEM_PROMPT
                )

                thread_id = user_id if user_id else "anonymous_thread"
                config = {
                    "configurable": {"thread_id": thread_id},
                    "callbacks": [ObservabilityMiddleware()],
                }

                # Wrap the raw prompt into a structured format for better LLM performance
                structured_prompt = build_structured_user_prompt(prompt)
                inputs = {"messages": [HumanMessage(content=structured_prompt)]}

                async for event in agent.astream_events(  # type: ignore[call-overload]
                    inputs, config=config, version="v1"
                ):
                    if event["event"] == "on_chat_model_stream":
                        chunk_text = event["data"]["chunk"].content
                        if chunk_text:
                            yield {"chunk": chunk_text, "done": False}

            yield {"chunk": "", "done": True, "model": display_model}

        except Exception as e:
            logger.error(f"LangGraph streaming failed: {e}")
            yield {
                "chunk": "An error occurred with the AI agent stream.",
                "done": True,
                "model": "Error",
            }


# Module-level alias for backwards compat (routers import save_markdown_report_to_bucket directly).
save_markdown_report_to_bucket = AIStudioService.save_markdown_report_to_bucket

# --- MIGRATED FROM services/video_engine.py ---


from PIL import Image

from app.utils.video_engine import (
    _crop_window,
    _draw_watermark,
    _find_ffmpeg,
    _parse_duration,
    _parse_motion,
    _sentences,
)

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


import io
import logging
import shutil
import subprocess
import tempfile
from dataclasses import dataclass, field

logger = logging.getLogger("markom")

# ─── Budget ────────────────────────────────────────────────────────────────
BUDGET_MAX_INR = 20.0  #: hard cap — no single video request may bill above this.
VIDEO_FLAT_COST_INR = 15.0  #: billed per clip (must stay <= BUDGET_MAX_INR).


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


class VideoEngineService:
    @staticmethod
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
        environment = (
            " ".join(env_bits) or "The environment exactly as described in the subject."
        )[:300]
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
        audio += "Specific object sounds synced to the action. Natural spatial audio. No background music."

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

    @staticmethod
    def render_video(poster_bytes: bytes, plan: MotionPlan) -> bytes:
        """Render the poster into a real H.264 MP4 following the motion plan.

        Raises RuntimeError instead of ever returning a stock/sample clip.
        """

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
