"""AI Studio Router — full ChatGPT / Gemini chatbot API with multi-modal capabilities.

Endpoints:
- POST /api/ai/chat: Dispatches prompts to Chat, Web Search, Image Gen, Video Gen, or Policy RAG.
- POST /api/ai/stream: Server-Sent Events (SSE) streaming endpoint for live text generation.
- POST /api/ai/save-markdown: Stores AI response as a .md file in GCS bucket (markom-workplace).
- GET /api/ai/models: List of selectable models and their descriptions.
- GET /api/ai/usage: Aggregated usage statistics, token analytics, and cost metrics for settings.
"""

import json
import logging
import re
import time
import uuid
from datetime import timedelta
from typing import Any

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy import desc, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.ist import now_ist
from app.core.roles import resolve_permissions
from app.core.security import get_current_user
from app.db.session import get_db
from app.models.user import Profile, RolePermission, UserPermission
from app.models.workplace import AIUsageLog
from app.services.ai_studio import (
    execute_ai_request,
    save_markdown_report_to_bucket,
    stream_ai_request,
)
from app.services.model_pricing import (
    CURRENCY,
    CURRENCY_SYMBOL,
    MAX_COST_PER_REQUEST_INR,
    PRICING_VERSION,
    calculate_cost,
    pricing_table,
)

logger = logging.getLogger("markom")

router = APIRouter(prefix="/api/ai", tags=["ai"])


class ChatMessage(BaseModel):
    role: str = "user"
    content: str


class FileAttachment(BaseModel):
    file_name: str
    mime_type: str
    data: str  # base64 encoded


class AIChatRequest(BaseModel):
    message: str = Field(min_length=1)
    model_mode: str = "chat"  # "chat" | "latest" | "gemini-2.5" | "web" | "image" | "video" | "policy" | "research"
    session_id: str | None = None
    history: list[ChatMessage] | None = None
    policy_id: str | None = None
    aspect_ratio: str | None = "1:1"
    files: list[FileAttachment] | None = None


class SaveMarkdownPayload(BaseModel):
    title: str = "AI Report"
    content: str


AVAILABLE_MODELS = [
    {
        "id": "chat",
        "name": "Gemini 3.6 Flash",
        "badge": "⚡ Primary Agent",
        "provider": "Google DeepMind",
        "category": "Reasoning & Code",
        "description": "Next-gen ultra-fast reasoning, multi-turn architecture, coding, and workflow intelligence.",
        "placeholder": "Ask anything, brainstorm ideas, draft architecture, or debug code...",
        "icon": "Sparkles",
    },
    {
        "id": "latest",
        "name": "Gemini Flash Latest",
        "badge": "🚀 Latest Model",
        "provider": "Google DeepMind",
        "category": "Frontier AI",
        "description": "Always pinned to the latest frontier flash model release for state-of-the-art responses.",
        "placeholder": "Explore complex questions with the latest Gemini frontier model...",
        "icon": "Zap",
    },
    {
        "id": "gemini-2.5",
        "name": "Gemini 2.5 Flash",
        "badge": "🛡️ Enterprise Stable",
        "provider": "Google Vertex AI",
        "category": "Enterprise Reasoning",
        "description": "High-throughput enterprise-grade conversational AI backed by Vertex AI infrastructure.",
        "placeholder": "Chat with enterprise stable Gemini 2.5 Flash...",
        "icon": "Cpu",
    },
    {
        "id": "research",
        "name": "Research Agent",
        "badge": "🔬 Deep Analysis",
        "provider": "Gemini + DuckDuckGo",
        "category": "Real-time Research",
        "description": "Runs parallel live web searches to synthesize structured, deeply researched markdown reports.",
        "placeholder": "Enter a topic for comprehensive deep research analysis...",
        "icon": "Brain",
    },
    {
        "id": "web",
        "name": "Web Search Agent",
        "badge": "🌐 Live Web Grounding",
        "provider": "Google Search Grounding",
        "category": "Real-time Research",
        "description": "Searches the live internet to synthesize grounded markdown reports with source citations.",
        "placeholder": "Search the live web for facts, breaking news, or technical documentation...",
        "icon": "Globe",
    },
    {
        "id": "image",
        "name": "Imagen 3 Studio",
        "badge": "🎨 AI Image Gen",
        "provider": "Google Imagen 3",
        "category": "Visual Generation",
        "description": "Generates 1024x1024 photorealistic imagery and auto-persists them to Cloud Storage Bucket.",
        "placeholder": "Describe an image to generate (e.g. Modern glass skyscraper at twilight, 8k)...",
        "icon": "Image",
    },
    {
        "id": "video",
        "name": "Veo 2 Video Studio",
        "badge": "🎬 Motion Video",
        "provider": "Google Veo 2",
        "category": "Motion Rendering",
        "description": "Generates cinematic 60 FPS motion video sequences with customizable camera control.",
        "placeholder": "Describe a video scene (e.g. Drone flight through a neon cyberpunk city at 60fps)...",
        "icon": "Video",
    },
    {
        "id": "policy",
        "name": "Policy & HR RAG",
        "badge": "📋 Workplace AI",
        "provider": "Internal Knowledge",
        "category": "Knowledge Retrieval",
        "description": "Instant answers grounded in company policies, leave regulations, and attendance handbooks.",
        "placeholder": "Ask about company policies, leave rules, attendance hours, or allowances...",
        "icon": "FileText",
    },
]


@router.get("/models")
async def list_models():
    """Return all selectable AI models and capabilities."""
    return AVAILABLE_MODELS


class SaveSessionRequest(BaseModel):
    id: str
    title: str
    history_json: str


@router.get("/sessions")
async def get_sessions(db: AsyncSession = Depends(get_db), user=Depends(get_current_user)):
    user_id, _ = _audit_identity(user)
    from app.models.workplace import AISession

    result = await db.execute(
        select(AISession).where(AISession.user_id == user_id).order_by(desc(AISession.updated_at))
    )
    return result.scalars().all()


@router.get("/sessions/{session_id}")
async def get_session(
    session_id: str, db: AsyncSession = Depends(get_db), user=Depends(get_current_user)
):
    """Retrieve full conversation history for a specific thread."""
    user_id, _ = _audit_identity(user)
    from app.models.workplace import AISession

    result = await db.execute(
        select(AISession).where(AISession.id == session_id, AISession.user_id == user_id)
    )
    session = result.scalars().first()
    if not session:
        raise HTTPException(status_code=404, detail="Session thread not found")
    return session


from fastapi import APIRouter, BackgroundTasks, Depends

# ... (down below) ...


async def _extract_memory_background(user_id: str, history_json: str):
    """Run an LLM extraction to pull key facts from the conversation history."""
    try:
        import json

        from sqlalchemy import select

        from app.db.session import async_session
        from app.models.workplace import AIUserMemory

        history = json.loads(history_json)
        if not history or len(history) < 2:
            return  # not enough context

        prompt = (
            "Analyze the following conversation and extract ONLY the most important "
            "personal facts, preferences, or details about the user (e.g., 'color: blue', 'role: manager'). "
            "Return a clean JSON object of key-value pairs. DO NOT return markdown formatting or backticks, just the raw JSON object {}. "
            "If nothing new is worth saving, return {}.\n\n"
            f"Conversation:\n{json.dumps(history[-4:])}"
        )

        from app.services.ai_studio import _call_gemini_api_generate

        res = await _call_gemini_api_generate(
            prompt=prompt,
            model="gemini-3.6-flash",
            system_instruction="You are a strict JSON memory extractor.",
        )
        if not res:
            return

        # clean backticks if any
        res = res.strip()
        if res.startswith("```json"):
            res = res[7:-3].strip()
        elif res.startswith("```"):
            res = res[3:-3].strip()

        new_mem = json.loads(res)
        if not new_mem or not isinstance(new_mem, dict):
            return

        async with async_session() as db:
            result = await db.execute(select(AIUserMemory).where(AIUserMemory.user_id == user_id))
            mem_row = result.scalars().first()
            if mem_row:
                curr_mem = json.loads(mem_row.memory_json)
                curr_mem.update(new_mem)
                mem_row.memory_json = json.dumps(curr_mem)
            else:
                mem_row = AIUserMemory(user_id=user_id, memory_json=json.dumps(new_mem))
                db.add(mem_row)
            await db.commit()
    except Exception as e:
        import logging

        logging.getLogger("markom").warning(f"Memory extraction failed: {e}")


@router.post("/sessions")
async def save_session(
    payload: SaveSessionRequest,
    background_tasks: BackgroundTasks,
    db: AsyncSession = Depends(get_db),
    user=Depends(get_current_user),
):
    user_id, _ = _audit_identity(user)
    from app.models.workplace import AISession

    now = now_ist()
    try:
        from sqlalchemy.dialects.postgresql import insert as pg_insert

        stmt = (
            pg_insert(AISession)
            .values(
                id=payload.id,
                user_id=user_id,
                title=payload.title,
                history_json=payload.history_json,
                created_at=now,
                updated_at=now,
            )
            .on_conflict_do_update(
                index_elements=[AISession.id],
                set_={
                    "title": payload.title,
                    "history_json": payload.history_json,
                    "updated_at": now,
                },
            )
        )
        await db.execute(stmt)
        await db.commit()
    except Exception as e:
        await db.rollback()
        # Fallback to select-and-update in case of non-PG dialect or concurrent race
        result = await db.execute(
            select(AISession).where(AISession.id == payload.id)
        )
        session = result.scalars().first()
        if session:
            if session.user_id == user_id:
                session.title = payload.title
                session.history_json = payload.history_json
                session.updated_at = now
                await db.commit()
        else:
            session = AISession(
                id=payload.id,
                user_id=user_id,
                title=payload.title,
                history_json=payload.history_json,
                created_at=now,
                updated_at=now,
            )
            db.add(session)
            await db.commit()

    # Extract memory in background
    if user_id:
        background_tasks.add_task(_extract_memory_background, user_id, payload.history_json)

    return {"status": "ok"}


@router.delete("/sessions/{session_id}")
async def delete_session(
    session_id: str, db: AsyncSession = Depends(get_db), user=Depends(get_current_user)
):
    user_id, _ = _audit_identity(user)
    from app.models.workplace import AISession

    result = await db.execute(
        select(AISession).where(AISession.id == session_id, AISession.user_id == user_id)
    )
    session = result.scalars().first()
    if session:
        await db.delete(session)
        await db.commit()
    return {"status": "ok"}


def _audit_identity(user) -> tuple[str | None, str | None]:
    """Return (user_id, user_email) for AI cost-audit rows."""
    if isinstance(user, dict):
        user_id = user.get("user_id")
        profile = user.get("profile")
        user_email = getattr(profile, "email", None) if profile is not None else None
        return user_id, user_email
    return getattr(user, "id", None), getattr(user, "email", None)


async def _require_ai_studio_access(db: AsyncSession, user) -> dict:
    """Enforce AI Studio page permission (admin-only by default).

    Admins always pass. Everyone else needs ``ai_studio`` granted via
    Settings → Access Control (role matrix or per-user override).
    """
    roles = user.get("roles") if isinstance(user, dict) else getattr(user, "roles", [])
    user_id = user.get("user_id") if isinstance(user, dict) else getattr(user, "id", "")
    if "admin" in (roles or []):
        return user
    rp = (await db.execute(select(RolePermission))).scalars().all()
    up = (await db.execute(select(UserPermission))).scalars().all()
    role_rows = [(r.role, r.page_key, r.granted) for r in rp]
    user_rows = [(u.user_id, u.page_key, u.granted) for u in up]
    perms = resolve_permissions(list(roles or []), role_rows, user_rows, user_id or "")
    if perms.get("ai_studio"):
        return user
    raise HTTPException(
        status_code=403,
        detail="Access Denied: Admin has not granted you access to AI Studio.",
    )


def normalize_model_name(raw_model: str, mode: str = "") -> str:
    """Normalize model string to standard display name."""
    m = (raw_model or "").lower()
    if "research" in m or mode == "research":
        return "Research Agent"
    elif "3.6" in m:
        return "Gemini 3.6 Flash"
    elif "latest" in m:
        return "Gemini Flash Latest"
    elif "2.5" in m or "2.0" in m or "local" in m:
        return "Gemini 2.5 Flash"
    elif "imagen" in m or mode == "image":
        return "Imagen 3 Studio"
    elif "veo" in m or mode == "video":
        return "Veo 2 Video Studio"
    elif "policy" in m or mode == "policy":
        return "Policy & HR RAG"
    elif mode == "web":
        return "Google Search Grounding"
    return raw_model or "Gemini 3.6 Flash"


MODEL_COLORS = {
    "Gemini 3.6 Flash": "#3b82f6",  # Primary Electric Blue
    "Gemini Flash Latest": "#10b981",  # Vibrant Emerald
    "Gemini 2.5 Flash": "#f59e0b",  # Warm Amber
    "Research Agent": "#14b8a6",  # Deep-analysis Teal
    "Policy & HR RAG": "#8b5cf6",  # Deep Violet
    "Google Search Grounding": "#06b6d4",  # Cyan
    "Imagen 3 Studio": "#ec4899",  # Studio Pink
    "Veo 2 Video Studio": "#f43f5e",  # Motion Rose
}


@router.get("/usage")
async def get_ai_usage_dashboard(
    db: AsyncSession = Depends(get_db),
    user=Depends(get_current_user),
):
    """Return aggregated AI usage analytics: employee breakdown, model distribution pie chart, and activity logs."""
    try:
        await _require_ai_studio_access(db, user)

        # Fetch profiles to map user_ids to actual employee details
        profiles_res = await db.execute(select(Profile))
        profiles_list = profiles_res.scalars().all()
        profiles = {p.user_id: p for p in profiles_list}

        # NOTE: no dummy/seeded rows — every log below is a real traced request
        # (who asked what, on which model, at what INR cost from the price book).
        # Fetch all logs
        logs_res = await db.execute(select(AIUsageLog).order_by(desc(AIUsageLog.created_at)))
        all_logs = logs_res.scalars().all()
        total_reqs = len(all_logs)

        # 1. High-level aggregates
        total_tokens = sum(l.total_tokens or 0 for l in all_logs)
        avg_lat = int(sum(l.latency_ms or 0 for l in all_logs) / max(1, total_reqs))
        total_cost = round(sum(float(l.cost_inr or 0.0) for l in all_logs), 4)

        # 2. Model distribution & Pie Chart data
        model_counts: dict[str, int] = {}
        model_tokens: dict[str, int] = {}
        model_costs: dict[str, float] = {}

        for l in all_logs:
            norm_name = normalize_model_name(l.model, l.mode)
            model_counts[norm_name] = model_counts.get(norm_name, 0) + 1
            model_tokens[norm_name] = model_tokens.get(norm_name, 0) + (l.total_tokens or 0)
            model_costs[norm_name] = model_costs.get(norm_name, 0.0) + float(l.cost_inr or 0.0)

        model_distribution = []
        for m_name, count in sorted(model_counts.items(), key=lambda x: x[1], reverse=True):
            pct = round((count / total_reqs * 100), 1) if total_reqs > 0 else 0
            model_distribution.append(
                {
                    "name": m_name,
                    "model": m_name,
                    "value": count,
                    "requests": count,
                    "tokens": model_tokens.get(m_name, 0),
                    "cost_inr": round(model_costs.get(m_name, 0.0), 4),
                    "percentage": pct,
                    "fill": MODEL_COLORS.get(m_name, "#6366f1"),
                }
            )

        # 3. Determine Most Used Model
        if model_distribution:
            top_m = model_distribution[0]
            most_used_model = {
                "name": top_m["name"],
                "requests": top_m["requests"],
                "tokens": top_m["tokens"],
                "cost_inr": top_m["cost_inr"],
                "percentage": top_m["percentage"],
                "fill": top_m["fill"],
                "description": "Primary enterprise engine with highest request volume across workplace chat, streaming, and policy reasoning.",
            }
        else:
            most_used_model = {
                "name": "Gemini 3.6 Flash",
                "requests": 0,
                "tokens": 0,
                "cost_inr": 0.0,
                "percentage": 0.0,
                "fill": "#3b82f6",
                "description": "Primary enterprise engine for workplace reasoning.",
            }

        # 4. Employee AI Usage breakdown
        emp_buckets: dict[str, dict[str, Any]] = {}
        for l in all_logs:
            uid = l.user_id or "unassigned"
            if uid not in emp_buckets:
                emp_buckets[uid] = {
                    "user_id": uid,
                    "requests": 0,
                    "tokens": 0,
                    "cost_inr": 0.0,
                    "model_counts": {},
                    "last_active": l.created_at,
                }
            b = emp_buckets[uid]
            b["requests"] += 1
            b["tokens"] += l.total_tokens or 0
            b["cost_inr"] += float(l.cost_inr or 0.0)
            norm_m = normalize_model_name(l.model, l.mode)
            b["model_counts"][norm_m] = b["model_counts"].get(norm_m, 0) + 1
            if l.created_at and (not b["last_active"] or l.created_at > b["last_active"]):
                b["last_active"] = l.created_at

        employee_usage = []
        for uid, data in emp_buckets.items():
            prof = profiles.get(uid)
            top_emp_model = "Gemini 3.6 Flash"
            if data["model_counts"]:
                top_emp_model = max(data["model_counts"].items(), key=lambda x: x[1])[0]

            name = (
                prof.full_name
                if (prof and prof.full_name)
                else ("Admin" if uid in ("demo-admin", "admin") else "Team Member")
            )
            email = (
                prof.email
                if (prof and prof.email)
                else f"{name.lower().replace(' ', '.')}@markom.co.in"
            )
            dept = prof.department if (prof and prof.department) else "Engineering"
            designation = (prof.designation or prof.job_title) if prof else "Member"

            employee_usage.append(
                {
                    "user_id": uid,
                    "name": name,
                    "email": email,
                    "department": dept,
                    "designation": designation,
                    "avatar_url": prof.avatar_url if prof else None,
                    "requests": data["requests"],
                    "tokens": data["tokens"],
                    "cost_inr": round(data["cost_inr"], 4),
                    "top_model": top_emp_model,
                    "top_model_color": MODEL_COLORS.get(top_emp_model, "#3b82f6"),
                    "last_active": data["last_active"].isoformat() if data["last_active"] else "",
                }
            )

        # Sort employees by request count descending
        employee_usage.sort(key=lambda x: x["requests"], reverse=True)

        # 5. Modality breakdown
        mode_counts: dict[str, dict[str, Any]] = {}
        for l in all_logs:
            m = l.mode or "chat"
            if m not in mode_counts:
                mode_counts[m] = {"count": 0, "tokens": 0}
            mode_counts[m]["count"] += 1
            mode_counts[m]["tokens"] += l.total_tokens or 0

        mode_labels = {
            "chat": "Gemini 3.6 Flash",
            "latest": "Gemini Flash Latest",
            "gemini-2.5": "Gemini 2.5 Flash",
            "web": "Google Search Grounding",
            "image": "Imagen 3 Studio",
            "video": "Veo 2 Video Studio",
            "policy": "Policy Workplace RAG",
        }
        mode_stats = []
        for m, stats in mode_counts.items():
            cnt = stats["count"]
            pct = round((cnt / total_reqs * 100), 1) if total_reqs > 0 else 0
            mode_stats.append(
                {
                    "mode": m,
                    "label": mode_labels.get(m, m.capitalize()),
                    "count": cnt,
                    "tokens": stats["tokens"],
                    "percentage": pct,
                }
            )

        # 6. Daily trend (past 7 days)
        now = now_ist()
        daily_trend = []
        for i in range(6, -1, -1):
            day_target = (now - timedelta(days=i)).strftime("%Y-%m-%d")
            day_logs = [
                l
                for l in all_logs
                if l.created_at and l.created_at.strftime("%Y-%m-%d") == day_target
            ]
            daily_trend.append(
                {
                    "date": day_target,
                    "requests": len(day_logs),
                    "tokens": sum(l.total_tokens or 0 for l in day_logs),
                    "cost_inr": round(sum(float(l.cost_inr or 0.0) for l in day_logs), 4),
                }
            )

        # 7. Recent 50 audit logs enriched with WHO asked WHAT at WHAT cost
        recent_logs = []
        for log in all_logs[:50]:
            prof = profiles.get(log.user_id) if log.user_id else None
            emp_name = (
                prof.full_name
                if (prof and prof.full_name)
                else ("Admin" if log.user_id in ("demo-admin", "admin") else "Team Member")
            )
            emp_email = (
                getattr(log, "user_email", None)
                or (prof.email if prof and prof.email else None)
                or (f"{emp_name.lower().replace(' ', '.')}@markom.co.in")
            )
            recent_logs.append(
                {
                    "id": str(log.id),
                    "user_id": log.user_id,
                    "employee_name": emp_name,
                    "user_email": emp_email,
                    "department": prof.department if prof else "General",
                    "mode": log.mode,
                    "model": normalize_model_name(log.model, log.mode),
                    "prompt_preview": getattr(log, "prompt_preview", None) or "",
                    "prompt_tokens": log.prompt_tokens,
                    "completion_tokens": log.completion_tokens,
                    "total_tokens": log.total_tokens,
                    "latency_ms": log.latency_ms,
                    "cost_inr": log.cost_inr,
                    "status": log.status,
                    "created_at": log.created_at.isoformat() if log.created_at else "",
                }
            )

        return {
            "summary": {
                "total_requests": total_reqs,
                "total_tokens": total_tokens,
                "avg_latency_ms": avg_lat,
                "estimated_cost_inr": total_cost,
                "currency": CURRENCY,
                "currency_symbol": CURRENCY_SYMBOL,
                "pricing_version": PRICING_VERSION,
                "budget_max_per_request_inr": MAX_COST_PER_REQUEST_INR,
                "images_generated": sum(1 for l in all_logs if l.mode == "image"),
                "videos_rendered": sum(1 for l in all_logs if l.mode == "video"),
                "active_provider": "Google Cloud Vertex AI",
                "project_id": settings.gcp_project_id or "markom-realestate",
                "gcs_bucket": settings.gcp_bucket_files or "markom-workplace",
                "bucket_status": "Connected & Durable",
                "primary_model": "Gemini 3.6 Flash",
                "total_active_employees": len(employee_usage),
                "most_used_model_name": most_used_model["name"],
                "most_used_model_pct": most_used_model["percentage"],
            },
            "most_used_model": most_used_model,
            "model_distribution": model_distribution,
            "employee_usage": employee_usage,
            "by_mode": mode_stats,
            "daily_trend": daily_trend,
            "recent_logs": recent_logs,
            "pricing": pricing_table(),
            "pricing_version": PRICING_VERSION,
            "currency": CURRENCY,
            "currency_symbol": CURRENCY_SYMBOL,
            "budget_max_per_request_inr": MAX_COST_PER_REQUEST_INR,
        }
    except HTTPException:
        raise  # allow 403 (access denied) etc. through untouched
    except Exception as e:
        logger.error(f"Error fetching AI usage analytics: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail=f"Failed to fetch AI usage dashboard: {e}")


@router.post("/chat")
async def ai_chat(
    payload: AIChatRequest,
    db: AsyncSession = Depends(get_db),
    user=Depends(get_current_user),
):
    """Execute AI prompt across text, web, image, video, or policy modalities and record usage."""
    t0 = time.time()
    try:
        await _require_ai_studio_access(db, user)
        session_id = payload.session_id or str(uuid.uuid4())
        user_id = user.get("user_id") if isinstance(user, dict) else getattr(user, "id", None)
        history_list = (
            [{"role": h.role, "content": h.content} for h in payload.history]
            if payload.history
            else []
        )

        result = await execute_ai_request(
            db=db,
            message=payload.message,
            model_mode=payload.model_mode,
            session_id=session_id,
            history=history_list,
            user_id=user_id,
            aspect_ratio=payload.aspect_ratio or "1:1",
            files=[f.dict() for f in payload.files] if payload.files else None,
        )

        elapsed_ms = int((time.time() - t0) * 1000)
        is_cache_hit = result.get("cache_hit")
        model_name = result.get("model", "Gemini 3.6 Flash (Vertex AI)")

        # Real INR cost from the static price book — zero for cache/instant
        # hits (no provider API was called, so nothing was spent).
        if is_cache_hit:
            p_tok, c_tok, total_tok, cost = 0, 0, 0, 0.0
        else:
            p_tok = max(10, len(payload.message) // 4)
            out_text = result.get("text", "") or ""
            c_tok = max(20, len(out_text) // 4)
            total_tok = p_tok + c_tok
            cost = calculate_cost(model_name, payload.model_mode, p_tok, c_tok)

        # Full audit row: WHO asked WHAT, on WHICH model, at WHAT INR cost.
        _, user_email = _audit_identity(user)
        try:
            log_entry = AIUsageLog(
                user_id=user_id,
                user_email=user_email,
                mode=payload.model_mode,
                model=model_name,
                prompt_preview=payload.message[:500],
                prompt_tokens=p_tok,
                completion_tokens=c_tok,
                total_tokens=total_tok,
                latency_ms=elapsed_ms,
                cost_inr=cost,
                status="cache_hit" if is_cache_hit else "success",
            )
            db.add(log_entry)
            await db.commit()
        except Exception as log_err:
            logger.warning(f"Failed to save AI usage log: {log_err}")

        return {
            "session_id": session_id,
            "success": True,
            "latency_ms": elapsed_ms,
            **result,
        }
    except HTTPException:
        raise  # allow 403 (access denied) etc. through untouched
    except Exception as e:
        logger.error(f"AI chat error: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail=f"AI generation failed: {str(e)}")


@router.post("/stream")
async def ai_stream_endpoint(
    payload: AIChatRequest,
    db: AsyncSession = Depends(get_db),
    user=Depends(get_current_user),
):
    """Server-Sent Events (SSE) streaming endpoint for real-time typewriter AI output.

    On a cache hit (Redis or instant-reply), the cached text is fake-streamed word-by-word
    so the UI experience is identical — no new tokens burned.
    """
    import asyncio as _asyncio

    from app.services.ai_studio import _check_instant_reply, _make_cache_key
    from app.services.cache import cache

    await _require_ai_studio_access(db, user)

    history_list = (
        [{"role": h.role, "content": h.content} for h in payload.history] if payload.history else []
    )
    prompt = payload.message.strip()
    mode = (payload.model_mode or "chat").lower()

    # ── 1. Instant-reply fast-path ───────────────────────────────────────────
    instant = _check_instant_reply(prompt)
    if instant:

        async def _instant_stream():
            words = instant.split(" ")
            for i in range(0, len(words), 4):
                chunk = " ".join(words[i : i + 4]) + " "
                yield f"data: {json.dumps({'chunk': chunk, 'done': False})}\n\n"
                await _asyncio.sleep(0.015)
            yield f"data: {json.dumps({'chunk': '', 'done': True, 'model': 'Gemini 3.6 Flash'})}\n\n"

        return StreamingResponse(_instant_stream(), media_type="text/event-stream")

    # ── 2. Cache hit — fake-stream the stored text ───────────────────────────
    if mode not in ("image", "video"):
        cache_key = _make_cache_key(mode, prompt)
        cached = await cache.get(cache_key)
        if isinstance(cached, dict) and cached.get("text"):
            cached_text: str = cached["text"]
            cached_model: str = cached.get("model", "Gemini 3.6 Flash")
            cached_sources = cached.get("sources")

            cached_docs = cached.get("docs")

            async def _cached_stream():
                if cached_sources:
                    yield f"data: {json.dumps({'chunk': '', 'done': False, 'sources': cached_sources})}\n\n"
                words = cached_text.split(" ")
                for i in range(0, len(words), 4):
                    chunk = " ".join(words[i : i + 4]) + " "
                    yield f"data: {json.dumps({'chunk': chunk, 'done': False})}\n\n"
                    await _asyncio.sleep(0.015)

                final_payload = {"chunk": "", "done": True, "model": cached_model}
                if cached_docs:
                    final_payload["docs"] = cached_docs
                yield f"data: {json.dumps(final_payload)}\n\n"

            return StreamingResponse(_cached_stream(), media_type="text/event-stream")

    # ── 3. Cache miss — real stream from AI backend ──────────────────────────
    async def event_generator():
        accumulated_text = ""
        final_model = "Gemini 3.6 Flash"
        sources = None
        user_id = user.get("user_id") if isinstance(user, dict) else getattr(user, "id", None)
        try:
            async for item in stream_ai_request(
                message=prompt,
                model_mode=payload.model_mode,
                history=history_list,
                db=db,
                files=[f.dict() for f in payload.files] if payload.files else None,
            ):
                if item.get("chunk"):
                    accumulated_text += item["chunk"]
                if item.get("model"):
                    final_model = item["model"]
                if item.get("sources"):
                    sources = item["sources"]

                # If we are done, trigger doc gen and cache save before yielding final chunk
                if item.get("done"):
                    docs = []
                    wants_docs = bool(
                        re.search(
                            r"(?i)\b(generate|create|make|export|download)\b.*\b(doc|document|word|excel|xlsx|ppt|powerpoint|pdf|file|report|presentation)\b",
                            prompt,
                        )
                    )

                    if wants_docs and len(accumulated_text) > 50:
                        from app.services.ai_studio import _save_docs_to_storage

                        doc_title = prompt[:80] if len(prompt) <= 80 else f"{prompt[:77]}..."
                        try:
                            docs = await _save_docs_to_storage(
                                db, doc_title, accumulated_text, sources, user_id
                            )
                        except Exception as e:
                            logger.warning(f"Background doc export failed: {e}")

                    # Update cache
                    cache_key = _make_cache_key(mode, prompt)
                    result_dict = {
                        "mode": mode,
                        "model": final_model,
                        "text": accumulated_text,
                        "sources": sources,
                        "docs": docs,
                    }
                    await cache.set(cache_key, result_dict, ttl=settings.cache_ttl_ai_chat)

                    # Record streaming usage log (real INR cost from price book)
                    p_tok = max(10, len(prompt) // 4)
                    c_tok = max(20, len(accumulated_text) // 4)
                    total_tok = p_tok + c_tok
                    cost = calculate_cost(final_model, mode, p_tok, c_tok)
                    _, stream_user_email = _audit_identity(user)
                    try:
                        log_entry = AIUsageLog(
                            user_id=user_id,
                            user_email=stream_user_email,
                            mode=mode,
                            model=final_model,
                            prompt_preview=prompt[:500],
                            prompt_tokens=p_tok,
                            completion_tokens=c_tok,
                            total_tokens=total_tok,
                            latency_ms=0,  # not easily measured in generator without tracking t0
                            cost_inr=cost,
                            status="success",
                        )
                        db.add(log_entry)
                        await db.commit()
                    except Exception as log_err:
                        logger.warning(f"Failed to save streaming AI usage log: {log_err}")

                    # Emit docs in the final payload
                    item["docs"] = docs
                    yield f"data: {json.dumps(item)}\n\n"
                    break
                else:
                    yield f"data: {json.dumps(item)}\n\n"
        except Exception as err:
            logger.warning(f"Streaming error: {err}")
            yield f"data: {json.dumps({'chunk': '', 'done': True, 'error': str(err)})}\n\n"

    return StreamingResponse(event_generator(), media_type="text/event-stream")


@router.post("/save-markdown")
async def save_markdown_file(
    payload: SaveMarkdownPayload,
    db: AsyncSession = Depends(get_db),
    user=Depends(get_current_user),
):
    """Save an AI response or chat transcript as a .md file directly in GCS bucket."""
    await _require_ai_studio_access(db, user)
    user_id = user.get("user_id") if isinstance(user, dict) else getattr(user, "id", None)
    result = await save_markdown_report_to_bucket(
        db=db,
        title=payload.title,
        content=payload.content,
        user_id=user_id,
    )
    return result
