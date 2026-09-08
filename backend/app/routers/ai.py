"""AI Studio Router — full ChatGPT / Gemini chatbot API with multi-modal capabilities.

Endpoints:
- POST /api/ai/chat: Dispatches prompts to Chat, Web Search, Image Gen, Video Gen, or Policy RAG.
- GET /api/ai/models: List of selectable models and their descriptions.
- GET /api/ai/sessions: List user's past chat sessions.
- DELETE /api/ai/sessions/{id}: Delete an AI session.
"""

import logging
import uuid
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import get_current_user
from app.db.session import get_db
from app.services.ai_studio import execute_ai_request

logger = logging.getLogger("markom")

router = APIRouter(prefix="/api/ai", tags=["ai"])


class ChatMessage(BaseModel):
    role: str = "user"
    content: str


class AIChatRequest(BaseModel):
    message: str = Field(min_length=1)
    model_mode: str = "chat"  # "chat" | "web" | "image" | "video" | "policy"
    session_id: Optional[str] = None
    history: Optional[List[ChatMessage]] = None
    policy_id: Optional[str] = None


AVAILABLE_MODELS = [
    {
        "id": "chat",
        "name": "Gemini 2.5 Flash",
        "badge": "⚡ Fast Chat",
        "provider": "Google DeepMind",
        "category": "Reasoning & Code",
        "description": "High-speed conversational intelligence for coding, brainstorming, and writing.",
        "placeholder": "Ask anything, brainstorm ideas, or debug code...",
        "icon": "Sparkles",
    },
    {
        "id": "web",
        "name": "Web Search Agent",
        "badge": "🌐 Live Web",
        "provider": "Web Grounding",
        "category": "Search & Research",
        "description": "Searches the live internet to answer with real-time citations and source links.",
        "placeholder": "Search the web for news, facts, research papers, or live data...",
        "icon": "Globe",
    },
    {
        "id": "image",
        "name": "Imagen 3 Studio",
        "badge": "🎨 AI Image",
        "provider": "Google Imagen 3",
        "category": "Visual Generation",
        "description": "Generates photorealistic images, digital illustrations, and UI graphics from text prompts.",
        "placeholder": "Describe an image to generate (e.g. Modern glass skyscraper at twilight, 8k)...",
        "icon": "Image",
    },
    {
        "id": "video",
        "name": "Veo 2 Video Studio",
        "badge": "🎬 AI Video",
        "provider": "Google Veo 2",
        "category": "Motion Generation",
        "description": "Generates cinematic AI video clips, motion camera moves, and storyboards.",
        "placeholder": "Describe a video scene (e.g. Drone flight through a neon cyberpunk city at 60fps)...",
        "icon": "Video",
    },
    {
        "id": "policy",
        "name": "Policy & HR RAG",
        "badge": "📋 Workplace AI",
        "provider": "Internal Knowledge",
        "category": "Knowledge Retrieval",
        "description": "Answers company queries grounded in corporate policies, leaves, and attendance handbooks.",
        "placeholder": "Ask about company policies, leave rules, attendance hours, or allowances...",
        "icon": "FileText",
    },
]


@router.get("/models")
async def list_models(user=Depends(get_current_user)):
    """Return all selectable AI models and capabilities."""
    return AVAILABLE_MODELS


@router.post("/chat")
async def ai_chat(
    payload: AIChatRequest,
    db: AsyncSession = Depends(get_db),
    user=Depends(get_current_user),
):
    """Execute AI prompt across text, web, image, video, or policy modalities."""
    try:
        session_id = payload.session_id or str(uuid.uuid4())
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
        )

        return {
            "session_id": session_id,
            "success": True,
            **result,
        }
    except Exception as e:
        logger.error("AI chat error: %s", e, exc_info=True)
        raise HTTPException(status_code=500, detail=f"AI generation failed: {str(e)}")
