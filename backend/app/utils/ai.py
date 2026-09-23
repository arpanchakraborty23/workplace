import json
import logging

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.roles import resolve_permissions
from app.db.session import async_session
from app.models.user import RolePermission, UserPermission
from app.models.workplace import AIUserMemory
from app.services.ai_studio import (
    _call_gemini_api_generate,
)


async def _extract_memory_background(user_id: str, history_json: str):
    """Run an LLM extraction to pull key facts from the conversation history."""
    try:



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

        logging.getLogger("markom").warning(f"Memory extraction failed: {e}")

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
    if "admin" in (roles or []) or "hr" in (roles or []):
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
