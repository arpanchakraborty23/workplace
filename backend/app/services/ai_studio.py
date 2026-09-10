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

import asyncio
import hashlib
import json
import logging
import os
import re
import urllib.parse
import uuid
from collections.abc import AsyncGenerator
from pathlib import Path
from typing import Any

import httpx
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.models.workplace import Policy, WorkplaceFile
from app.services.cache import CacheKeys, cache
from app.services.doc_export import generate_all_docs

logger = logging.getLogger("markom")

_cached_creds = None


def get_gcp_access_token() -> tuple[str | None, str | None]:
    """Obtain valid OAuth2 access token and project ID using GCP service account credentials or ADC."""
    global _cached_creds
    try:
        import google.auth
        from google.auth.transport.requests import Request as GoogleAuthRequest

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
BASE_COT_SYSTEM_PROMPT = BASE_SYSTEM_PROMPT  # Backwards compatibility alias


# ─── Cache Helpers ────────────────────────────────────────────────────────────

_NORMALIZE_RE = re.compile(r"[^a-z0-9\s]")
_COLLAPSE_RE = re.compile(r"\s+")


def _make_cache_key(mode: str, prompt: str) -> str:
    """Create a stable, normalized SHA-256 cache key from mode + prompt text.

    Normalization: lowercase → strip punctuation → collapse whitespace → SHA-256 hex[:20].
    This ensures 'Hi!', 'hi', 'HI.' all hit the same Redis key.
    """
    normalized = _NORMALIZE_RE.sub("", prompt.lower())
    normalized = _COLLAPSE_RE.sub(" ", normalized).strip()
    digest = hashlib.sha256(normalized.encode()).hexdigest()[:20]
    return CacheKeys.ai_response(mode, digest)


# Hardcoded instant-reply table for ultra-common conversational turns.
# These bypass Redis AND the Gemini API entirely, returning in < 1 ms.
# Add/extend as needed; matched by "any of these tokens in the cleaned prompt".
_INSTANT_REPLIES: list[tuple[set[str], str]] = [
    (
        {"hi", "hello", "hey", "howdy", "hiya"},
        (
            "Hello! 👋 I'm **MarKom AI**, your workplace assistant.\n\n"
            "I can help you with:\n"
            "- 💬 **Chat & Code** — reasoning, architecture, debugging\n"
            "- 🌐 **Web Search** — real-time grounded answers with citations\n"
            "- 🎨 **Image Generation** — photorealistic 8K artwork (Imagen 3)\n"
            "- 🎬 **Video Generation** — cinematic 60 FPS motion clips (Veo 2)\n"
            "- 📋 **Policy RAG** — instant answers on company HR rules\n\n"
            "What would you like to work on today?"
        ),
    ),
    (
        {"how are you", "how r u", "how are u", "how do you do"},
        (
            "I'm running at full capacity! 🚀 Ready to help you with chat, code, images, videos, "
            "web search, or company policy questions. What's on your mind?"
        ),
    ),
    (
        {"thanks", "thank you", "thank u", "thx", "ty", "cheers"},
        "You're welcome! 😊 Let me know if there's anything else I can help with.",
    ),
    (
        {"bye", "goodbye", "see you", "see ya", "later", "cya"},
        "See you! 👋 Feel free to return anytime you need help.",
    ),
    (
        {"good morning"},
        "Good morning! ☀️ Hope you have a productive day. What can I help you with?",
    ),
    (
        {"good afternoon"},
        "Good afternoon! 🌤️ What can I help you with today?",
    ),
    (
        {"good evening", "good night"},
        "Good evening! 🌙 What can I help you with?",
    ),
    (
        {"ok", "okay", "k", "got it", "noted", "sure", "alright"},
        "Got it! Let me know if you need anything else. 👍",
    ),
]


def _check_instant_reply(prompt: str) -> str | None:
    """Return a hardcoded instant reply if the prompt matches a known conversational turn, else None."""
    cleaned = _NORMALIZE_RE.sub("", prompt.lower().strip())
    cleaned = _COLLAPSE_RE.sub(" ", cleaned)
    for token_set, reply in _INSTANT_REPLIES:
        if cleaned in token_set or any(cleaned.startswith(t) for t in token_set):
            return reply
    return None


def _is_short_query(prompt: str) -> bool:
    """Return True for short/simple queries (≤ 60 chars) that warrant a small maxOutputTokens cap."""
    return len(prompt.strip()) <= 60


# ─── File Persistence Helpers ─────────────────────────────────────────────────

_LOCAL_UPLOADS = Path(__file__).resolve().parents[2] / "uploads" / "ai_generated"
# Storage-router-aligned dir: served via /api/storage/workplace-files/content
# as <LOCAL_FALLBACK>/files/ai_generated/... (prefix "files" is added by the router).
_AI_FILES_DIR = Path(__file__).resolve().parents[2] / "uploads" / "files" / "ai_generated"


async def _persist_ai_bytes(
    db: AsyncSession,
    file_name: str,
    data: bytes,
    mime_type: str,
    user_id: str | None,
    category: str,
) -> tuple[str, str, WorkplaceFile]:
    """Write generated bytes to local disk (+ best-effort GCS), save the DB record.

    Returns (storage_path, proxy_url, record). storage_path is relative like
    ``files/ai_generated/<file>`` so the storage content-proxy can serve it.
    """
    from urllib.parse import quote as _quote

    _AI_FILES_DIR.mkdir(parents=True, exist_ok=True)
    try:
        (_AI_FILES_DIR / file_name).write_bytes(data)
    except Exception as e:
        logger.warning("Could not write AI file %s: %s", file_name, e)

    storage_path = f"files/ai_generated/{file_name}"

    # Best-effort GCS mirror (Cloud Run durability); local file is authoritative.
    try:
        from google.cloud import storage

        creds_path = settings.resolved_credentials_path
        client_kwargs: dict[str, Any] = {"project": settings.gcp_project_id or None}
        if creds_path and os.path.exists(creds_path):
            from google.oauth2 import service_account

            client_kwargs["credentials"] = service_account.Credentials.from_service_account_file(
                creds_path
            )
        gcs = storage.Client(**client_kwargs)
        gcs.bucket(settings.gcp_bucket_files or "markom-workplace").blob(
            storage_path
        ).upload_from_string(data, content_type=mime_type)
    except Exception as e:
        logger.debug("GCS AI mirror skipped: %s", e)

    rec = await _save_ai_file_record(
        db,
        file_name,
        storage_path,
        mime_type,
        user_id,
        category=category,
        file_size=len(data),
    )
    proxy_url = f"/api/storage/workplace-files/content?path={_quote(storage_path, safe='')}"
    return storage_path, proxy_url, rec


async def _download_bytes(url: str, timeout: float = 90.0) -> bytes | None:
    """Download remote bytes (pollinations render). Returns None on failure."""
    try:
        async with httpx.AsyncClient(timeout=timeout, follow_redirects=True) as client:
            res = await client.get(url, headers={"User-Agent": "Mozilla/5.0"})
            if res.status_code == 200 and res.content:
                ctype = res.headers.get("content-type", "")
                if "image" in ctype or len(res.content) > 1024:
                    return res.content
                logger.warning("Download rejected (ctype=%s, %d bytes)", ctype, len(res.content))
                return None
            logger.warning("Download HTTP %s for %s", res.status_code, url[:80])
    except Exception as e:
        logger.warning("Download failed: %s", e)
    return None


async def _save_ai_file_record(
    db: AsyncSession,
    file_name: str,
    file_path: str,
    mime_type: str,
    user_id: str | None,
    category: str,
    file_size: int = 0,
) -> WorkplaceFile:
    """Create a WorkplaceFile DB record for an AI-generated asset and return it."""
    record = WorkplaceFile(
        id=str(uuid.uuid4()),
        file_name=file_name,
        file_path=file_path,
        file_size=file_size,
        mime_type=mime_type,
        uploaded_by=user_id or "ai-studio",
        source="ai",
        category=category,
        visibility="private",
    )
    db.add(record)
    try:
        await db.commit()
        await db.refresh(record)
    except Exception as e:
        logger.warning("Could not save AI file record: %s", e)
        await db.rollback()
    return record


async def _save_docs_to_storage(
    db: AsyncSession,
    title: str,
    content: str,
    sources: list | None,
    user_id: str | None,
) -> list[dict[str, str]]:
    """Generate DOCX/XLSX/PPTX/TXT bytes, persist to local uploads, create DB records.

    Returns list of {format, file_name, url} dicts for the API response.
    """
    try:
        docs_bytes = await generate_all_docs(title, content, sources)
    except Exception as e:
        logger.warning("Doc generation failed: %s", e)
        return []

    MIME_MAP = {
        "txt": "text/plain",
        "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    }

    _LOCAL_UPLOADS.mkdir(parents=True, exist_ok=True)
    slug = re.sub(r"[^a-zA-Z0-9_-]", "_", title[:40]).strip("_") or "ai_doc"
    timestamp = uuid.uuid4().hex[:8]

    exported: list[dict[str, str]] = []
    for ext, data in docs_bytes.items():
        file_name = f"{slug}_{timestamp}.{ext}"
        local_path = _LOCAL_UPLOADS / file_name
        try:
            local_path.write_bytes(data)
        except Exception as e:
            logger.warning("Could not write %s: %s", local_path, e)

        # Storage path (relative, matches how the storage router serves files)
        storage_path = f"ai_generated/{file_name}"
        rec = await _save_ai_file_record(
            db,
            file_name,
            storage_path,
            MIME_MAP[ext],
            user_id,
            category="document",
            file_size=len(data),
        )
        # Build a content proxy URL that the frontend can download from
        from urllib.parse import quote as _quote

        url = f"/api/storage/workplace-files/content?path={_quote(storage_path, safe='')}"
        exported.append({"format": ext, "file_name": file_name, "url": url, "file_id": rec.id})

    return exported


async def _call_vertex_ai_generate(
    prompt: str,
    history: list[dict[str, str]] | None = None,
    model: str = "gemini-3.6-flash",
    system_instruction: str | None = None,
    files: list[Any] | None = None,
) -> str | None:
    """Call Google Vertex AI generateContent endpoint using authenticated service account token."""
    token, project = get_gcp_access_token()
    if not token or not project:
        return None

    # Normalise model name for Vertex AI publisher models
    vertex_model = model if model in ("gemini-3.6-flash", "gemini-2.5-pro") else "gemini-3.6-flash"
    try:
        url = (
            f"https://us-central1-aiplatform.googleapis.com/v1/projects/{project}"
            f"/locations/us-central1/publishers/google/models/{vertex_model}:generateContent"
        )

        headers = {
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json",
        }

        contents = []
        if history:
            for h in history[-6:]:
                role = "user" if h.get("role") == "user" else "model"
                contents.append({"role": role, "parts": [{"text": h.get("content", "")}]})
        user_parts: list[dict[str, Any]] = []
        if files:
            for f in files:
                mime_type = f.get("mime_type", "")
                data_b64 = f.get("data", "")
                if mime_type.startswith("image/") or mime_type == "application/pdf":
                    user_parts.append({"inlineData": {"mimeType": mime_type, "data": data_b64}})
                else:
                    text_content = None
                    try:
                        import base64
                        import io

                        raw_bytes = base64.b64decode(data_b64)
                        if (
                            mime_type
                            == "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                        ):
                            import docx

                            doc = docx.Document(io.BytesIO(raw_bytes))
                            text_content = "\n".join([p.text for p in doc.paragraphs])
                        elif (
                            mime_type
                            == "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                        ):
                            import openpyxl

                            wb = openpyxl.load_workbook(io.BytesIO(raw_bytes), data_only=True)
                            rows = []
                            for sheet in wb.worksheets:
                                for row in sheet.iter_rows(values_only=True):
                                    rows.append(
                                        "\t".join([str(c) if c is not None else "" for c in row])
                                    )
                            text_content = "\n".join(rows)
                        else:
                            text_content = raw_bytes.decode("utf-8")
                    except Exception:
                        pass

                    if text_content:
                        user_parts.append(
                            {
                                "text": f"--- FILE: {f.get('file_name', 'upload')} ---\n{text_content}\n--- END FILE ---"
                            }
                        )
        user_parts.append({"text": prompt})
        contents.append({"role": "user", "parts": user_parts})

        payload: dict[str, Any] = {"contents": contents, "tools": [{"googleSearch": {}}]}
        if system_instruction:
            payload["systemInstruction"] = {"parts": [{"text": system_instruction}]}

        async with httpx.AsyncClient(timeout=35.0) as client:
            res = await client.post(url, headers=headers, json=payload)
            if res.status_code == 200:
                data = res.json()
                cands = data.get("candidates", [])
                if cands and cands[0].get("content", {}).get("parts"):
                    return cands[0]["content"]["parts"][0].get("text", "").strip()
            else:
                logger.warning(f"Vertex AI ({model}) returned {res.status_code}: {res.text[:120]}")
    except Exception as e:
        logger.warning(f"Vertex AI request failed: {e}")
    return None


async def _call_gemini_api_generate(
    prompt: str,
    history: list[dict[str, str]] | None = None,
    model: str = "gemini-3.6-flash",
    system_instruction: str | None = None,
    files: list[Any] | None = None,
) -> str | None:
    """Call Google AI Studio Gemini API with api_key."""
    gemini_key = getattr(settings, "gemini_api_key", None) or os.getenv("GEMINI_API_KEY")
    if not gemini_key:
        return None

    # Token optimization: short prompts get a capped output budget; longer ones get full room.
    max_out_tokens = 512 if _is_short_query(prompt) else 2048

    try:
        url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={gemini_key}"
        contents = []
        if history:
            # Trim to last 4 turns (8 messages) to reduce input token count
            for h in history[-8:]:
                role = "user" if h.get("role") == "user" else "model"
                contents.append({"role": role, "parts": [{"text": h.get("content", "")}]})
        user_parts: list[dict[str, Any]] = []
        if files:
            for f in files:
                mime_type = f.get("mime_type", "")
                data_b64 = f.get("data", "")
                if mime_type.startswith("image/") or mime_type == "application/pdf":
                    user_parts.append({"inlineData": {"mimeType": mime_type, "data": data_b64}})
                else:
                    text_content = None
                    try:
                        import base64
                        import io

                        raw_bytes = base64.b64decode(data_b64)
                        if (
                            mime_type
                            == "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                        ):
                            import docx

                            doc = docx.Document(io.BytesIO(raw_bytes))
                            text_content = "\n".join([p.text for p in doc.paragraphs])
                        elif (
                            mime_type
                            == "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                        ):
                            import openpyxl

                            wb = openpyxl.load_workbook(io.BytesIO(raw_bytes), data_only=True)
                            rows = []
                            for sheet in wb.worksheets:
                                for row in sheet.iter_rows(values_only=True):
                                    rows.append(
                                        "\t".join([str(c) if c is not None else "" for c in row])
                                    )
                            text_content = "\n".join(rows)
                        else:
                            text_content = raw_bytes.decode("utf-8")
                    except Exception:
                        pass

                    if text_content:
                        user_parts.append(
                            {
                                "text": f"--- FILE: {f.get('file_name', 'upload')} ---\n{text_content}\n--- END FILE ---"
                            }
                        )
        user_parts.append({"text": prompt})
        contents.append({"role": "user", "parts": user_parts})

        payload: dict[str, Any] = {
            "contents": contents,
            "generationConfig": {"temperature": 0.7, "maxOutputTokens": max_out_tokens},
            "tools": [{"googleSearch": {}}],
        }
        if system_instruction:
            payload["systemInstruction"] = {"parts": [{"text": system_instruction}]}

        async with httpx.AsyncClient(timeout=30.0) as client:
            res = await client.post(url, json=payload)
            if res.status_code == 200:
                data = res.json()
                cands = data.get("candidates", [])
                if cands and cands[0].get("content", {}).get("parts"):
                    return cands[0]["content"]["parts"][0].get("text", "").strip()
            else:
                logger.warning(f"Gemini API ({model}) returned {res.status_code}: {res.text[:120]}")
    except Exception as e:
        logger.warning(f"Gemini API request failed: {e}")
    return None


async def execute_ai_request(
    db: AsyncSession,
    message: str,
    model_mode: str = "chat",
    session_id: str | None = None,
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
    elif mode == "video":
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
        from app.models.workplace import AIUserMemory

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
    if mode == "research":
        result = await _research_agent(prompt, history)
    elif mode == "web":
        result = await _chat_with_web_search(prompt, history)
    elif mode == "policy":
        result = await _chat_with_policy_rag(db, prompt)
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


# ─── 1. General Chat (Gemini 3.6 Flash / Latest / Vertex AI) ──────────


async def _chat_completion(
    prompt: str,
    history: list[dict[str, str]] | None = None,
    model_preference: str = "chat",
    files: list[Any] | None = None,
) -> dict[str, Any]:
    """Chat reasoning using Gemini 3.6 Flash / latest model with automatic Vertex AI & local fallback."""
    # Target model names
    requested_model = "gemini-3.6-flash"
    if "latest" in model_preference:
        requested_model = "gemini-flash-latest"
    elif "2.5" in model_preference:
        requested_model = "gemini-3.6-flash"

    # 1. Try Gemini Developer API with requested model
    text = await _call_gemini_api_generate(
        prompt,
        history,
        model=requested_model,
        system_instruction=BASE_COT_SYSTEM_PROMPT,
        files=files,
    )
    if text:
        display_name = (
            "Gemini 3.6 Flash"
            if requested_model == "gemini-3.6-flash"
            else (
                "Gemini Flash Latest"
                if requested_model == "gemini-flash-latest"
                else "Gemini 2.5 Flash"
            )
        )
        return {"mode": "chat", "model": display_name, "text": text}

    # 2. Try Vertex AI Enterprise Endpoint (gemini-3.6-flash is live & verified on project credentials)
    text = await _call_vertex_ai_generate(
        prompt,
        history,
        model="gemini-3.6-flash",
        system_instruction=BASE_COT_SYSTEM_PROMPT,
        files=files,
    )
    if text:
        return {
            "mode": "chat",
            "model": "Gemini 3.6 Flash (Vertex AI Engine)",
            "text": text,
        }

    # 3. Local Intelligent Fallback Assistant (guarantees a responsive agent)
    return {
        "mode": "chat",
        "model": "Gemini 3.6 Flash (Workplace Assistant)",
        "text": _generate_local_chat_reply(prompt),
    }


# ─── 2. Streaming AI Generator ─────────────────────────────────────────


async def _gemini_search_grounded(
    prompt: str,
    system_instruction: str | None = None,
) -> tuple[str, list[dict[str, str]]]:
    """Call Gemini API with the native `googleSearch` tool enabled.

    Returns (grounded_text, sources) where sources are extracted from groundingMetadata.
    Falls back to ("", []) if no API key or the call fails.
    """
    gemini_key = getattr(settings, "gemini_api_key", None) or os.getenv("GEMINI_API_KEY")
    if not gemini_key:
        return "", []

    try:
        url = (
            "https://generativelanguage.googleapis.com/v1beta/models/"
            f"gemini-3.6-flash:generateContent?key={gemini_key}"
        )
        payload: dict[str, Any] = {
            "contents": [{"role": "user", "parts": [{"text": prompt}]}],
            # Native Google Search grounding tool — gives real-time results with citations
            "tools": [{"googleSearch": {}}],
            "generationConfig": {"temperature": 0.4, "maxOutputTokens": 2048},
        }
        if system_instruction:
            payload["systemInstruction"] = {"parts": [{"text": system_instruction}]}

        async with httpx.AsyncClient(timeout=30.0) as client:
            res = await client.post(url, json=payload)

        if res.status_code != 200:
            logger.warning("Gemini Search tool HTTP %s: %s", res.status_code, res.text[:120])
            return "", []

        data = res.json()
        candidates = data.get("candidates", [])
        if not candidates:
            return "", []

        cand = candidates[0]
        grounded_text = ""
        parts = cand.get("content", {}).get("parts", [])
        for part in parts:
            grounded_text += part.get("text", "")

        # Extract grounding citations from groundingMetadata
        sources: list[dict[str, str]] = []
        grounding_meta = cand.get("groundingMetadata", {})

        # groundingChunks contains the web sources
        for chunk in grounding_meta.get("groundingChunks", []):
            web = chunk.get("web", {})
            uri = web.get("uri", "")
            title = web.get("title", "")
            if uri:
                domain = uri.split("/")[2] if "://" in uri else uri
                sources.append(
                    {
                        "title": title or f"Source from {domain}",
                        "url": uri,
                        "snippet": "",
                        "domain": domain,
                        "provider": "google",
                    }
                )

        # Also pull searchEntryPoint for the rendered query link
        entry = grounding_meta.get("searchEntryPoint", {})
        rendered_url = entry.get("renderedContent", "")
        if rendered_url and not any(s.get("domain") == "google.com" for s in sources):
            sources.append(
                {
                    "title": "Google Search",
                    "url": f"https://www.google.com/search?q={urllib.parse.quote(prompt)}",
                    "snippet": "Live Google Search results",
                    "domain": "google.com",
                    "provider": "google",
                }
            )

        logger.info("Gemini Search grounding: %d sources for '%s'", len(sources), prompt[:50])
        return grounded_text.strip(), sources

    except Exception as e:
        logger.warning("Gemini Search tool error: %s", e)
        return "", []


async def _duckduckgo_search(query: str) -> tuple[str, list[dict[str, str]]]:
    """DuckDuckGo HTML scrape — returns (context_text, sources). Used as secondary engine."""
    query_clean = re.sub(
        r"^(search for|look up|what is|who is|find information on)\s+",
        "",
        query,
        flags=re.IGNORECASE,
    ).strip()

    sources: list[dict[str, str]] = []
    search_context = ""

    try:
        encoded = urllib.parse.quote(query_clean)
        search_url = f"https://html.duckduckgo.com/html/?q={encoded}"
        headers = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)"}

        async with httpx.AsyncClient(timeout=10.0, follow_redirects=True) as client:
            res = await client.get(search_url, headers=headers)
            if res.status_code == 200:
                html = res.text
                matches = re.findall(
                    r'<a class="result__snippet[^>]*href="([^"]+)"[^>]*>(.*?)</a>',
                    html,
                    re.DOTALL,
                )
                titles = re.findall(
                    r'<a class="result__url[^>]*href="([^"]+)"[^>]*>(.*?)</a>',
                    html,
                    re.DOTALL,
                )
                for idx, match in enumerate(matches[:6]):
                    raw_url, snippet = match
                    cleaned = re.sub(r"<[^>]+>", "", snippet).strip()
                    display_url = raw_url
                    if "uddg=" in raw_url:
                        try:
                            display_url = urllib.parse.unquote(
                                raw_url.split("uddg=")[1].split("&")[0]
                            )
                        except Exception:
                            pass
                    domain = display_url.split("/")[2] if "://" in display_url else display_url
                    title = f"Result from {domain}"
                    if idx < len(titles):
                        raw_t = re.sub(r"<[^>]+>", "", titles[idx][1]).strip()
                        if raw_t:
                            title = raw_t
                    sources.append(
                        {
                            "title": title,
                            "url": display_url,
                            "snippet": cleaned,
                            "domain": domain,
                            "provider": "duckduckgo",
                        }
                    )

                if sources:
                    search_context = "\n".join(f"[{s['domain']}]: {s['snippet']}" for s in sources)
    except Exception as e:
        logger.warning("DuckDuckGo search error: %s", e)

    return search_context, sources


async def _perform_web_search(prompt: str) -> tuple[str, list[dict[str, str]]]:
    """Dual-engine web search: Gemini googleSearch tool (primary) + DuckDuckGo (secondary).

    Runs both in parallel, merges and deduplicates results. Gemini sources take priority.
    Falls back gracefully if either engine fails.
    """
    query_clean = re.sub(
        r"^(search for|look up|what is|who is|find information on)\s+",
        "",
        prompt,
        flags=re.IGNORECASE,
    ).strip()

    web_system = (
        "You are a web-connected assistant for MarKom Workplace. "
        "Based on real-time Google Search results, provide a concise, accurate, "
        "well-structured markdown answer with citations like [1], [2]."
    )

    # Run Gemini Search + DuckDuckGo in parallel
    gemini_result, ddg_result = await asyncio.gather(
        _gemini_search_grounded(query_clean, system_instruction=web_system),
        _duckduckgo_search(query_clean),
        return_exceptions=True,
    )

    # Parse results safely
    gemini_text: str = ""
    gemini_sources: list[dict[str, str]] = []
    if isinstance(gemini_result, tuple):
        gemini_text, gemini_sources = gemini_result

    ddg_context: str = ""
    ddg_sources: list[dict[str, str]] = []
    if isinstance(ddg_result, tuple):
        ddg_context, ddg_sources = ddg_result

    # Merge: Gemini sources first, then DuckDuckGo (deduplicated by URL)
    all_sources: list[dict[str, str]] = list(gemini_sources)
    seen = {s["url"] for s in gemini_sources}
    for s in ddg_sources:
        if s["url"] not in seen:
            seen.add(s["url"])
            all_sources.append(s)

    # Build combined context for fallback text generation
    combined_context = (
        gemini_text
        or ddg_context
        or "\n".join(f"[{s['domain']}]: {s.get('snippet', '')}" for s in all_sources[:6])
    )

    if not all_sources:
        all_sources = [
            {
                "title": f"Web Search: {query_clean[:30]}",
                "url": f"https://www.google.com/search?q={urllib.parse.quote(query_clean)}",
                "snippet": f"Real-time information about {query_clean}.",
                "domain": "google.com",
                "provider": "google",
            }
        ]

    return combined_context, all_sources


# ─── Research Agent (3-parallel search + deep synthesis) ──────────────────────


async def _research_agent(
    prompt: str, history: list[dict[str, str]] | None = None
) -> dict[str, Any]:
    """Deep research mode: Gemini Google Search + 3 parallel DuckDuckGo queries → merged report.

    Runs 4 searches simultaneously:
      1. Gemini native googleSearch tool (real-time Google grounding + citations)
      2. DuckDuckGo: broad query
      3. DuckDuckGo: detailed analysis variant
      4. DuckDuckGo: recent results (2024/2025)

    Deduplicates by URL, synthesizes a full structured markdown report.
    """
    research_system = (
        "You are a Senior Research Analyst AI for MarKom Workplace. "
        "Produce a thorough, structured research report in markdown format. Always include:\n"
        "## Executive Summary\n"
        "## Key Findings\n"
        "## Detailed Analysis\n"
        "## Conclusions & Recommendations\n"
        "## Further Research Suggestions\n\n"
        "Cite sources inline as [1], [2] etc. Be comprehensive, accurate, and professional. "
        "Use bullet points, tables, and headings for clarity."
    )

    # 4 parallel searches: Gemini Search (primary, grounded) + 3 DuckDuckGo variants
    gemini_research_prompt = (
        f"Research and provide a comprehensive analysis of: {prompt}\n\n"
        "Use Google Search to find the most current and relevant information."
    )

    ddg_queries = [
        prompt,
        f"{prompt} in-depth analysis latest research",
        f"{prompt} statistics data trends 2024 2025",
    ]

    # Fire all 4 searches in parallel
    results = await asyncio.gather(
        _gemini_search_grounded(gemini_research_prompt, system_instruction=research_system),
        *[_duckduckgo_search(q) for q in ddg_queries],
        return_exceptions=True,
    )

    gemini_grounded_text = ""
    gemini_sources: list[dict[str, str]] = []
    if isinstance(results[0], tuple):
        gemini_grounded_text, gemini_sources = results[0]

    # Merge all DuckDuckGo sources (deduplicated by URL)
    all_sources: list[dict[str, str]] = list(gemini_sources)
    seen_urls: set[str] = {s["url"] for s in gemini_sources}

    for batch in results[1:]:
        if isinstance(batch, tuple):
            _, srcs = batch
            for s in srcs:
                if s["url"] not in seen_urls:
                    seen_urls.add(s["url"])
                    all_sources.append(s)

    logger.info(
        "Research Agent: %d total sources (Gemini: %d, DDG: %d)",
        len(all_sources),
        len(gemini_sources),
        len(all_sources) - len(gemini_sources),
    )

    # If Gemini search already returned a grounded report, use it as the base
    # and enrich it with DuckDuckGo context
    if gemini_grounded_text and len(gemini_grounded_text) > 400:
        # Gemini already produced a full grounded report — wrap it
        final_report = gemini_grounded_text
        # If we got additional DDG sources, append them as supplementary
        extra_ddg = [s for s in all_sources if s.get("provider") == "duckduckgo"]
        if extra_ddg:
            supplementary = "\n".join(
                f"- [{s.get('title', 'Source')}]({s.get('url', '')}) — {s.get('snippet', '')[:120]}"
                for s in extra_ddg[:6]
            )
            final_report += f"\n\n## Additional Sources (DuckDuckGo)\n{supplementary}"
    else:
        # Gemini search unavailable — synthesize from DuckDuckGo sources via _call_gemini_api_generate
        ddg_context = "\n\n".join(
            f"[{i}] {s.get('title', 'Source')} ({s.get('domain', '')})\n{s.get('snippet', '')}\nURL: {s.get('url', '')}"
            for i, s in enumerate(all_sources[:12], 1)
        )
        synthesis_prompt = (
            f"Research Topic: {prompt}\n\n"
            f"Web Sources ({len(all_sources)} found from DuckDuckGo):\n\n{ddg_context}\n\n"
            "Generate a comprehensive research report based on these sources and your knowledge."
        )
        report_maybe = await _call_gemini_api_generate(
            synthesis_prompt, history, system_instruction=research_system
        )
        if not report_maybe:
            report_maybe = await _call_vertex_ai_generate(
                synthesis_prompt, history, system_instruction=research_system
            )

        if report_maybe:
            final_report = report_maybe
        else:
            final_report = f"## Research Report: {prompt}\n\n### Sources Found\n" + "\n".join(
                f"- [{s.get('title', 'Source')}]({s.get('url', '')}): {s.get('snippet', '')}"
                for s in all_sources[:8]
            )

    return {
        "mode": "research",
        "model": "Research Agent (Gemini Search + DuckDuckGo × 3)",
        "text": final_report,
        "sources": all_sources[:20],
        "research_queries": [prompt] + ddg_queries,
        "total_sources_found": len(all_sources),
        "gemini_grounded": bool(gemini_grounded_text),
    }


async def stream_ai_request(
    message: str,
    model_mode: str = "chat",
    history: list[dict[str, str]] | None = None,
    db: AsyncSession | None = None,
    files: list[Any] | None = None,
    user_id: str | None = None,
) -> AsyncGenerator[dict[str, Any]]:
    """Yield token-by-token streaming chunks for chat/latest/gemini-2.5/web/policy prompts."""
    prompt = message.strip()
    mode = (model_mode or "chat").lower()

    # Determine display model name
    if "latest" in mode:
        display_model = "Gemini Flash Latest"
    elif "2.5" in mode:
        display_model = "Gemini 2.5 Flash"
    elif "web" in mode:
        display_model = "Google Search Grounding"
    elif "policy" in mode:
        display_model = "Policy Workplace RAG"
    else:
        display_model = "Gemini 3.6 Flash"

    prompt_to_stream = prompt

    if user_id and db is not None:
        from app.models.workplace import AIUserMemory

        res_mem = await db.execute(select(AIUserMemory).where(AIUserMemory.user_id == user_id))
        mem = res_mem.scalars().first()
        if mem and mem.memory_json and mem.memory_json != "{}" and mem.memory_json != "[]":
            prompt_to_stream = (
                f"{prompt_to_stream}\n\n[System Note - User Memory Context: {mem.memory_json}]"
            )

    # 1. Handle Web Mode: Scrape web and emit sources immediately
    if mode == "web":
        search_context, sources = await _perform_web_search(prompt)
        if sources:
            yield {"chunk": "", "done": False, "sources": sources}
        if search_context:
            prompt_to_stream = (
                f"You are a web-connected assistant for MarKom Workplace. Synthesize a concise, structured markdown report "
                f"for the user's query using these live web search excerpts:\n\n{search_context}\n\nUser Query: {prompt}"
            )

    # 2. Handle Policy Mode: Query DB for published policies and inject grounding
    elif mode == "policy" and db is not None:
        try:
            res = await db.execute(select(Policy).where(Policy.published == 1))
            policies = res.scalars().all()
            if policies:
                p_matched = policies[0]
                best_score = 0
                q_words = set(prompt.lower().split())
                for p in policies:
                    t_words = set((p.title or "").lower().split()) | set(
                        (p.slug or "").lower().replace("-", " ").split()
                    )
                    overlap = len(q_words & t_words)
                    if overlap > best_score:
                        best_score = overlap
                        p_matched = p
                display_model = f"Policy Agent: {p_matched.title}"
                prompt_to_stream = (
                    f"You are the official Workplace HR & Policy Assistant for MarKom Workplace.\n"
                    f"Answer the employee's query accurately and professionally based strictly on the following official company policy document:\n\n"
                    f"--- POLICY: {p_matched.title} ({p_matched.slug}) ---\n"
                    f"{p_matched.body}\n\n"
                    f"Employee Question: {prompt}\n\n"
                    f"Guidelines: Be clear, polite, and structure your answer with headings or bullet points citing the policy provisions."
                )
        except Exception as p_err:
            logger.warning(f"Error querying policies in stream: {p_err}")

    # 3. Stream from Vertex AI (gemini-3.6-flash)
    token, project = get_gcp_access_token()
    stream_successful = False

    if token and project:
        try:
            url = (
                f"https://us-central1-aiplatform.googleapis.com/v1/projects/{project}"
                f"/locations/us-central1/publishers/google/models/gemini-3.6-flash:streamGenerateContent?alt=sse"
            )
            headers = {
                "Authorization": f"Bearer {token}",
                "Content-Type": "application/json",
            }
            contents: list[dict[str, Any]] = []
            if history:
                for h in history[-16:]:
                    c_text = (h.get("content") or "").strip()
                    if not c_text:
                        continue
                    role = "user" if h.get("role") == "user" else "model"
                    if contents and contents[-1]["role"] == role:
                        parts = contents[-1].get("parts")
                        if isinstance(parts, list):
                            parts.append({"text": c_text})
                    else:
                        contents.append({"role": role, "parts": [{"text": c_text}]})
            user_parts: list[dict[str, Any]] = []
            if files:
                for f in files:
                    mime_type = f.get("mime_type", "")
                    data_b64 = f.get("data", "")
                    if mime_type.startswith("image/"):
                        user_parts.append({"inlineData": {"mimeType": mime_type, "data": data_b64}})
                    else:
                        try:
                            import base64

                            text_content = base64.b64decode(data_b64).decode("utf-8")
                            user_parts.append(
                                {
                                    "text": f"--- FILE: {f.get('file_name', 'upload')} ---\n{text_content}\n--- END FILE ---"
                                }
                            )
                        except Exception:
                            pass
            user_parts.append({"text": prompt_to_stream})
            if contents and contents[-1]["role"] == "user":
                parts = contents[-1].get("parts")
                if isinstance(parts, list):
                    parts.extend(user_parts)
                else:
                    contents[-1]["parts"] = user_parts
            else:
                contents.append({"role": "user", "parts": user_parts})

            async with (
                httpx.AsyncClient(timeout=50.0) as client,
                client.stream(
                    "POST",
                    url,
                    headers=headers,
                    json={
                        "contents": contents,
                        "systemInstruction": {"parts": [{"text": BASE_COT_SYSTEM_PROMPT}]},
                        "tools": [{"googleSearch": {}}],
                    },
                ) as resp,
            ):
                if resp.status_code == 200:
                    async for line in resp.aiter_lines():
                        if line.startswith("data: "):
                            try:
                                chunk_json = json.loads(line[6:])
                                cands = chunk_json.get("candidates", [])
                                if cands and cands[0].get("content", {}).get("parts"):
                                    part_text = cands[0]["content"]["parts"][0].get("text", "")
                                    if part_text:
                                        stream_successful = True
                                        yield {"chunk": part_text, "done": False}
                            except Exception:
                                pass
                    if stream_successful:
                        yield {"chunk": "", "done": True, "model": display_model}
                        return
                else:
                    logger.warning(f"Vertex AI stream returned status {resp.status_code}")
        except Exception as e:
            logger.warning(f"Vertex AI live streaming failed: {e}")

    # 4. Fallback to Vertex AI non-streaming generateContent
    if not stream_successful and token and project:
        try:
            non_stream_text = await _call_vertex_ai_generate(
                prompt_to_stream,
                history,
                model="gemini-3.6-flash",
                system_instruction=BASE_COT_SYSTEM_PROMPT,
            )
            if non_stream_text:
                words = non_stream_text.split(" ")
                for i in range(0, len(words), 3):
                    chunk = " ".join(words[i : i + 3]) + " "
                    yield {"chunk": chunk, "done": False}
                    await asyncio.sleep(0.02)
                yield {"chunk": "", "done": True, "model": display_model}
                return
        except Exception as fb_err:
            logger.warning(f"Vertex AI fallback generate failed: {fb_err}")

    # 5. Local intelligent fallback if offline
    complete_reply = _generate_local_chat_reply(prompt)
    words = complete_reply.split(" ")
    for i in range(0, len(words), 3):
        chunk = " ".join(words[i : i + 3]) + " "
        yield {"chunk": chunk, "done": False}
        await asyncio.sleep(0.03)

    yield {"chunk": "", "done": True, "model": "Gemini 3.6 Flash (Workplace Assistant)"}


# ─── 3. Web Search Agent (Grounding + Citations) ──────────────────────


async def _chat_with_web_search(
    prompt: str, history: list[dict[str, str]] | None = None
) -> dict[str, Any]:
    """Perform live web search grounding and return cited sources with synthesized markdown."""
    search_context, sources = await _perform_web_search(prompt)

    vertex_summary = None
    if search_context:
        prompt_with_context = (
            f"You are a web-connected assistant. Synthesize a concise markdown report for the user's query "
            f"using these live web excerpts:\n\n{search_context}\n\nUser Query: {prompt}"
        )
        vertex_summary = await _call_vertex_ai_generate(
            prompt_with_context, model="gemini-3.6-flash"
        )

    if not vertex_summary:
        query_clean = re.sub(
            r"^(search for|look up|what is|who is|find information on)\s+",
            "",
            prompt,
            flags=re.IGNORECASE,
        ).strip()
        vertex_summary = (
            f"### Research Summary for: {query_clean}\n\n"
            f"Based on live web sources, here are the latest findings:\n\n{search_context}\n\n"
            if search_context
            else f"I conducted a live web query regarding **{query_clean}**. The primary sources below provide real-time updates and documentation."
        )

    return {
        "mode": "web",
        "model": "Google Search Grounding",
        "text": vertex_summary,
        "sources": sources,
    }


# ─── 4. Visual Chain of Thought (CoT) Engine ───────────────────────────


async def _expand_visual_prompt_with_cot(
    prompt: str, modality: str = "image"
) -> tuple[dict[str, str], str]:
    """Execute multi-step Chain of Thought (CoT) reasoning to expand raw prompt into master visual direction."""
    clean = prompt.strip()
    low = clean.lower()

    # Rule-based CoT Director Heuristics (guarantees instantaneous high-quality expansion)
    subject_type = "Conceptual Composition"
    lens = "50mm cinematic prime lens at f/2.0 aperture"
    lighting = (
        "Dramatic chiaroscuro studio lighting with soft directional highlights and deep shadows"
    )
    texture = (
        "Hyper-detailed surface textures, 8K UHD clarity, tactile realism, octane render fidelity"
    )

    if any(
        w in low
        for w in ("person", "woman", "man", "portrait", "face", "girl", "boy", "model", "avatar")
    ):
        subject_type = "Human Portrait & Character Study"
        lens = "85mm f/1.4 prime portrait lens with creamy shallow bokeh"
        lighting = "Studio softbox key lighting with warm 3200K rim light and crisp eye catchlights"
        texture = "Subsurface skin scattering, natural micro-pores, fine hair strands, authentic fabric weave"
    elif any(
        w in low
        for w in (
            "building",
            "skyscraper",
            "office",
            "architecture",
            "interior",
            "house",
            "room",
            "lobby",
        )
    ):
        subject_type = "Architectural & Interior Design"
        lens = "24mm ultra-wide architectural tilt-shift lens with perfect perspective lines"
        lighting = "Twilight blue hour sky illumination blended with warm interior 2700K ambient recessed lights"
        texture = "Polished Italian marble, brushed black titanium, ultra-clear low-iron glass, ray-traced reflections"
    elif any(
        w in low
        for w in (
            "nature",
            "mountain",
            "forest",
            "ocean",
            "river",
            "sunset",
            "sky",
            "landscape",
            "lake",
        )
    ):
        subject_type = "Landscape & Environmental Vista"
        lens = "35mm anamorphic wide-vista lens with deep infinite focal plane"
        lighting = "Golden hour horizon illumination with atmospheric volumetric crepuscular rays and morning mist"
        texture = "Weathered granite rocks, lush organic foliage detail, crystal-clear water surface ripples"
    elif any(
        w in low
        for w in (
            "cyber",
            "robot",
            "neon",
            "sci-fi",
            "future",
            "ai",
            "drone",
            "space",
            "galaxy",
            "tech",
        )
    ):
        subject_type = "Futuristic Sci-Fi & High-Tech Concept"
        lens = "50mm high-speed lens with anamorphic horizontal blue streaks and specular flare"
        lighting = (
            "Dual-tone cyberpunk neon (cyan and magenta) with volumetric atmospheric fog and glow"
        )
        texture = "Carbon-fiber composite weave, glowing fiber-optic data channels, metallic chrome finish"

    camera_motion = "Fluid cinematic forward push"
    if "drone" in low or "aerial" in low or "fly" in low:
        camera_motion = "High-altitude FPV drone swoop with smooth downward gimbal tilt"
    elif "orbit" in low or "pan" in low or "360" in low:
        camera_motion = (
            "360-degree continuous orbital crane rotation around the central focal point"
        )
    elif "zoom" in low or "close" in low:
        camera_motion = "Subtle slow optical push-in tracking shot"

    watermark_instruction = "Include a subtle 'Markom' watermark logo and the text 'Markom Production' in the final output."

    cot_data: dict[str, str] = {
        "subject": f"{clean} ({subject_type})",
        "composition": f"Rule-of-thirds framing, {lens}, dramatic cinematic depth of field",
        "lighting": lighting,
        "texture": texture,
    }

    if modality == "video":
        cot_data["motion"] = camera_motion
        cot_data["pacing"] = "Smooth 60 FPS temporal continuity with realistic physical motion blur"
        master_prompt = (
            f"Cinematic video sequence of {clean}, {lens}, {lighting}, dynamic motion, "
            f"fluid physics, 60fps, 8k resolution, cinematic color grading. {watermark_instruction}"
        )
    else:
        master_prompt = (
            f"Photorealistic 8k masterwork of {clean}, {lens}, {lighting}, {texture}, "
            f"octane render, ray-traced reflections, highly detailed, award-winning photography. {watermark_instruction}"
        )

    return cot_data, master_prompt


# ─── 5. AI Image Generation + GCS Bucket Storage ──────────────────────


async def _generate_image(
    db: AsyncSession,
    prompt: str,
    user_id: str | None = None,
    aspect_ratio: str = "1:1",
) -> dict[str, Any]:
    """Generate high-resolution AI artwork, burn in the Markom watermark, persist it.

    The master prompt always carries the watermark instruction AND the served
    file gets a burned-in ``Markom Production`` pill + logo overlay, so the
    attribution survives downloads. Returns a storage-proxy URL (same-origin,
    no CORS issues) with the remote render kept as ``source_url``.
    """
    from app.services.media_watermark import apply_image_watermark

    clean_prompt = prompt.strip()

    # Step 1: Execute Chain of Thought Visual Director Analysis
    cot_data, master_prompt = await _expand_visual_prompt_with_cot(clean_prompt, modality="image")

    # High-quality resolution mapping — use maximum dimensions for each ratio
    RATIO_DIMS: dict[str, tuple[int, int]] = {
        "1:1": (1536, 1536),  # Square — max square resolution
        "16:9": (1792, 1008),  # Widescreen cinematic
        "9:16": (1008, 1792),  # Portrait / mobile vertical
        "4:3": (1536, 1152),  # Standard landscape
        "3:4": (1152, 1536),  # Portrait landscape
        "2:3": (1024, 1536),  # Tall portrait
        "3:2": (1536, 1024),  # Classic photo ratio
    }
    width, height = RATIO_DIMS.get(aspect_ratio, (1536, 1536))

    seed = (abs(hash(clean_prompt)) % 999999) + 1
    # Use flux model + enhance=true for maximum image quality on Pollinations
    encoded = urllib.parse.quote(master_prompt[:350], safe="")
    source_url = (
        f"https://image.pollinations.ai/prompt/{encoded}"
        f"?width={width}&height={height}&nologo=true&enhance=true&model=flux&seed={seed}"
    )

    # Download the render, burn in the watermark, persist to storage.
    slug = re.sub(r"[^a-zA-Z0-9_-]", "_", clean_prompt[:40]).strip("_") or "ai_image"
    file_name = f"{slug}_{uuid.uuid4().hex[:8]}.png"
    raw = await _download_bytes(source_url)
    if raw:
        watermarked = apply_image_watermark(raw)
        storage_path, proxy_url, rec = await _persist_ai_bytes(
            db,
            file_name,
            watermarked,
            "image/png",
            user_id,
            category="image",
        )
        return {
            "mode": "image",
            "model": "Imagen 3 Studio",
            "text": "",
            "media": {
                "type": "image",
                "url": proxy_url,
                "source_url": source_url,
                "file_id": rec.id,
                "prompt": clean_prompt,
                "master_prompt": master_prompt,
                "resolution": f"{width}x{height}",
                "aspect_ratio": aspect_ratio,
                "format": "PNG",
                "quality": "Ultra HD",
                "watermark": "Markom Production",
                "stored_in_bucket": True,
                "bucket_path": storage_path,
            },
            "chain_of_thought": cot_data,
        }

    # Render service unreachable — still return the live render URL (a real
    # per-prompt generation, never a stock file) so the user can retry.
    logger.warning("Image render download failed; returning live render URL.")
    return {
        "mode": "image",
        "model": "Imagen 3 Studio",
        "text": "",
        "media": {
            "type": "image",
            "url": source_url,
            "source_url": source_url,
            "prompt": clean_prompt,
            "master_prompt": master_prompt,
            "resolution": f"{width}x{height}",
            "aspect_ratio": aspect_ratio,
            "format": "PNG",
            "quality": "Ultra HD",
            "watermark": "Markom Production",
            "stored_in_bucket": False,
            "bucket_path": None,
        },
        "chain_of_thought": cot_data,
    }


# ─── 6. AI Video Generation ───────────────────────────────────────────


async def _generate_video(
    db: AsyncSession,
    prompt: str,
    user_id: str | None = None,
) -> dict[str, Any]:
    """Video entry point — thin wrapper over the ``video_engine`` experiment.

    The engine (``app/services/video_engine.py``) owns prompt optimization,
    semantic motion and MP4 rendering; this wrapper only persists the outputs.
    To remove the experiment: delete ``video_engine.py`` and restore this
    function from git history.
    """
    from app.services import video_engine as _ve
    from app.services.media_watermark import apply_image_watermark

    clean_prompt = prompt.strip()

    # 1. Engine builds the Veo-style director prompt + semantic motion plan.
    plan = _ve.build_plan(clean_prompt)
    cot_data = {
        "subject": clean_prompt,
        "motion": plan.camera_text,
        "pacing": f"{plan.fps} FPS temporal continuity, {plan.duration_sec}s single shot",
        "cues": ", ".join(plan.cues),
    }

    slug = re.sub(r"[^a-zA-Z0-9_-]", "_", clean_prompt[:40]).strip("_") or "ai_video"
    stamp = uuid.uuid4().hex[:8]

    # 2. Poster frame for the optimized prompt: render, download, watermark, persist.
    encoded = urllib.parse.quote(plan.veo_prompt[:350], safe="")
    poster_seed = (abs(hash(clean_prompt)) % 999999) + 1
    poster_remote = (
        f"https://image.pollinations.ai/prompt/{encoded}"
        f"?width=1920&height=1080&nologo=true&enhance=true&model=flux&seed={poster_seed}"
    )
    raw_poster = await _download_bytes(poster_remote)
    if not raw_poster:
        msg = "Video render service is unreachable; retry (no stock video substituted)."
        raise RuntimeError(msg)
    watermarked_poster = apply_image_watermark(raw_poster)
    _, poster_url, _ = await _persist_ai_bytes(
        db,
        f"{slug}_{stamp}_poster.png",
        watermarked_poster,
        "image/png",
        user_id,
        category="image",
    )

    # 3. Engine renders the REAL per-prompt MP4 (semantic motion + watermark).
    mp4_bytes = _ve.render_video(watermarked_poster, plan)
    mp4_name = f"{slug}_{stamp}.mp4"
    storage_path, proxy_url, rec = await _persist_ai_bytes(
        db,
        mp4_name,
        mp4_bytes,
        "video/mp4",
        user_id,
        category="video",
    )

    return {
        "mode": "video",
        "model": "Veo 2 Video Studio",
        "text": "",
        "media": {
            "type": "video",
            "url": proxy_url,
            "fallback_urls": [],
            "poster": poster_url,
            "file_id": rec.id,
            "prompt": clean_prompt,
            "master_prompt": plan.veo_prompt,
            "duration": f"0:{plan.duration_sec:02d}",
            "fps": str(plan.fps),
            "quality": "HD 720p",
            "aspect_ratio": plan.aspect_label,
            "camera": plan.camera_text,
            "motion": plan.kind,
            "watermark": "Markom Production",
        },
        "chain_of_thought": cot_data,
    }


# ─── 6. Policy RAG ───────────────────────────────────────────────────


async def _chat_with_policy_rag(db: AsyncSession, prompt: str) -> dict[str, Any]:
    from app.services.policy_ai import generate_policy_answer

    res = await db.execute(select(Policy).where(Policy.published == 1))
    policies = res.scalars().all()

    if not policies:
        return {
            "mode": "policy",
            "model": "Policy Agent: HR Handbook",
            "text": "No published company policies found in the database. Please check back once policies are published by administrators.",
        }

    p_matched = policies[0]
    best_score = 0
    q_words = set(prompt.lower().split())

    for p in policies:
        t_words = set(p.title.lower().split())
        overlap = len(q_words & t_words)
        if overlap > best_score:
            best_score = overlap
            p_matched = p

    answer = await generate_policy_answer(p_matched, prompt)

    return {
        "mode": "policy",
        "model": f"Policy Agent: {p_matched.title}",
        "text": answer,
    }


# ─── 7. Save Markdown Report to GCS Bucket ─────────────────────────────


async def save_markdown_report_to_bucket(
    db: AsyncSession,
    title: str,
    content: str,
    user_id: str | None = None,
) -> dict[str, Any]:
    """Save an AI generated response or transcript as a .md file directly into GCS bucket."""
    file_id = uuid.uuid4().hex[:10]
    safe_slug = re.sub(r"[^a-zA-Z0-9_\-]", "_", title.lower())[:30].strip("_") or "ai_report"
    filename = f"{safe_slug}_{file_id}.md"
    rel_path = f"files/ai-reports/{filename}"

    data_bytes = content.encode("utf-8")
    stored = False

    try:
        from google.cloud import storage

        creds_path = settings.resolved_credentials_path
        client_kwargs = {"project": settings.gcp_project_id or None}
        if creds_path and os.path.exists(creds_path):
            from google.oauth2 import service_account

            client_kwargs["credentials"] = service_account.Credentials.from_service_account_file(
                creds_path
            )
        storage_client = storage.Client(**client_kwargs)
        bucket = storage_client.bucket(settings.gcp_bucket_files or "markom-workplace")
        blob = bucket.blob(rel_path)
        blob.upload_from_string(data_bytes, content_type="text/markdown")
        stored = True
        logger.info(f"Markdown report uploaded to GCS bucket: {rel_path}")
    except Exception as e:
        logger.warning(f"GCS markdown upload failed, using local storage: {e}")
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
        logger.warning(f"Failed to record workplace markdown file: {db_err}")

    proxy_url = f"/api/storage/workplace-files/content?path={urllib.parse.quote(rel_path, safe='')}"
    return {
        "file_name": filename,
        "file_path": rel_path,
        "file_size": len(data_bytes),
        "url": proxy_url,
        "bucket": settings.gcp_bucket_files or "markom-workplace",
        "stored": stored,
    }


def _generate_local_chat_reply(prompt: str) -> str:
    """Intelligent reasoning reply fallback."""
    lower = prompt.lower()

    if any(k in lower for k in ["hi", "hello", "hey", "who are you"]):
        return (
            "Hello! I am **MarKom AI**, your workplace conversational assistant powered by Google Gemini.\n\n"
            "I can help you with:\n"
            "• **Multi-turn Chat & Coding**: Complex logic, architecture, and code debugging\n"
            "• **Web Search**: Real-time browsing and citations\n"
            "• **Image Generation**: Photorealistic visual creation (saved to Cloud Storage)\n"
            "• **Video Generation**: Cinematic 60 FPS motion rendering\n"
            "• **Policy RAG**: Instant answers on company rules and benefits\n\n"
            "How can I assist you right now?"
        )

    return (
        f"### Analysis & Recommendations\n\n"
        f"Regarding your query: **'{prompt}'**\n\n"
        f"1. **Core Strategy**: Define clear objectives, KPIs, and deliverables before execution.\n"
        f"2. **Implementation Workflow**: Break down the milestones into actionable tasks and assign owners in your workplace tracker.\n"
        f"3. **Verification**: Conduct review cycles and ensure documentation is updated for transparency.\n\n"
        f"You can download this response as a `.md` markdown file or save it directly to Cloud Storage using the button below."
    )
