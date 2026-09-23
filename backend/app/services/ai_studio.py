import base64

import google.auth
from google.auth.transport.requests import Request as GoogleAuthRequest
from google.cloud import storage
from google.oauth2 import service_account

from app.models.workplace import AIUserMemory
from app.utils.ai_studio import (
    BASE_COT_SYSTEM_PROMPT,
    _call_gemini_api_generate,
    _call_vertex_ai_generate,
    _chat_completion,
    _chat_with_policy_rag,
    _chat_with_web_search,
    _check_instant_reply,
    _generate_image,
    _generate_local_chat_reply,
    _generate_video,
    _make_cache_key,
    _perform_web_search,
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

import asyncio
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
from app.services.cache import cache

logger = logging.getLogger("markom")

_cached_creds = None


class AIStudioService:
    @staticmethod
    def AIStudioService.get_gcp_access_token() -> tuple[str | None, str | None]:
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




    # ─── 2. Streaming AI Generator ─────────────────────────────────────────








    # ─── Research Agent (3-parallel search + deep synthesis) ──────────────────────




    @staticmethod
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
        token, project = AIStudioService.get_gcp_access_token()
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




    # ─── 4. Visual Chain of Thought (CoT) Engine ───────────────────────────




    # ─── 5. AI Image Generation + GCS Bucket Storage ──────────────────────




    # ─── 6. AI Video Generation ───────────────────────────────────────────




    # ─── 6. Policy RAG ───────────────────────────────────────────────────




    # ─── 7. Save Markdown Report to GCS Bucket ─────────────────────────────


    @staticmethod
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

            creds_path = settings.resolved_credentials_path
            client_kwargs = {"project": settings.gcp_project_id or None}
            if creds_path and os.path.exists(creds_path):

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


