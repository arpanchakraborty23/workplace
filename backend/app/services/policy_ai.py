"""Policy AI Service — powers conversational Q&A for policy channels.

Supports:
1. Automatic channel creation and welcome message seeding for policies.
2. Answering employee questions in policy channels.
3. Hooked into Google Gemini API via REST (when GEMINI_API_KEY is configured).
4. Intelligent local grounding fallback for immediate responses.
"""

import logging
import os
import re

import httpx
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.events import event_bus
from app.models.workplace import Channel, Message, Policy

logger = logging.getLogger("markom")


async def ensure_policy_channel(db: AsyncSession, policy: Policy) -> Channel:
    """Ensure a dedicated chat channel exists for this policy."""
    channel_id = f"policy:{policy.id}"
    ch = (await db.execute(select(Channel).where(Channel.id == channel_id))).scalars().first()

    if not ch:
        ch = Channel(
            id=channel_id,
            name=f"📋 {policy.title}",
            type="policy",
            project_id=None,
        )
        db.add(ch)
        await db.flush()

        # Seed welcome message from AI Agent
        welcome_msg = Message(
            channel_id=channel_id,
            sender_id="agent:policy-ai",
            content=(
                f"👋 **Welcome to the {policy.title} Channel!**\n\n"
                f"I am your **Policy AI Assistant**. You can ask me any questions about this policy, "
                f"including rules, work timings, leave eligibility, procedures, and allowances.\n\n"
                f"💬 *Type your question below, and I'll find the answer for you.*"
            ),
        )
        db.add(welcome_msg)
        await db.commit()
        await db.refresh(ch)
        await event_bus.broadcast("channels", "insert", channel_id)
        await event_bus.broadcast(
            "messages", "insert", str(welcome_msg.id), {"channel_id": channel_id}
        )
    else:
        # Update name if changed
        if ch.name != f"📋 {policy.title}":
            ch.name = f"📋 {policy.title}"
            await db.commit()
            await event_bus.broadcast("channels", "update", channel_id)

    return ch


async def generate_policy_answer(policy: Policy, query: str) -> str:
    """Generate an AI response for an employee query grounded on the policy document."""
    clean_query = query.strip()
    if not clean_query:
        return "Please provide a question about this policy."

    # Check for greeting or introductory question
    lower_q = clean_query.lower()
    if lower_q in ("hi", "hello", "hey", "help", "who are you", "what can you do"):
        return (
            f"Hello! 👋 I am the **Policy AI Assistant** for **{policy.title}**.\n\n"
            f"You can ask me anything about this policy. For example:\n"
            f"• *What are the main guidelines?*\n"
            f"• *What are the eligibility criteria?*\n"
            f"• *What procedures should I follow?*\n\n"
            f"How can I assist you today?"
        )

    # ── Option 1: Vertex AI (with Service Account Credentials) ──
    try:
        from app.services.ai_studio import _call_vertex_ai_generate

        prompt = (
            "You are the official Policy AI Assistant for Markom Workplace.\n"
            "Your role is to assist employees by answering questions strictly and accurately based on the corporate policy document provided below.\n"
            "Guidelines:\n"
            "1. Answer clearly, professionally, and concisely using markdown with bullet points where appropriate.\n"
            "2. If the question is directly addressed in the policy, cite the relevant rule or provision.\n"
            "3. If the answer is NOT present or ambiguous in the policy, explicitly state: 'This detail is not specified in the current policy document. Please consult HR or your manager for further guidance.'\n"
            "4. Do not speculate or make up company rules not in the text.\n\n"
            f"=== POLICY TITLE ===\n{policy.title}\n\n"
            f"=== POLICY CONTENT ===\n{policy.body or 'No body text provided.'}\n\n"
            f"=== ATTACHMENT ===\n{policy.file_name or 'None'}\n\n"
            f"=== EMPLOYEE QUERY ===\n{clean_query}"
        )
        answer = await _call_vertex_ai_generate(prompt, model="gemini-3.6-flash")
        if answer:
            return answer + "\n\n✨ *Answered by Gemini Policy Assistant (Vertex AI)*"
    except Exception as e:
        logger.warning("Vertex AI policy answer error: %s", e)

    # ── Option 2: Gemini API (if GEMINI_API_KEY is configured) ──
    gemini_key = getattr(settings, "gemini_api_key", None) or os.getenv("GEMINI_API_KEY")
    if gemini_key:
        try:
            return await _call_gemini_api(gemini_key, policy, clean_query)
        except Exception as e:
            logger.warning("Gemini API call failed, falling back to local extractor: %s", e)

    # ── Option 3: Grounded Local RAG Extractor ──
    return _grounded_local_answer(policy, clean_query)


async def _call_gemini_api(api_key: str, policy: Policy, query: str) -> str:
    """Call Google Gemini REST API with policy grounding context."""
    url = f"https://generativelanguage.googleapis.com/v1beta/models/gemini-3.6-flash:generateContent?key={api_key}"

    prompt = (
        "You are the official Policy AI Assistant for Markom Workplace.\n"
        "Your role is to assist employees by answering questions strictly and accurately based on the corporate policy document provided below.\n"
        "Guidelines:\n"
        "1. Answer clearly, professionally, and concisely using markdown with bullet points where appropriate.\n"
        "2. If the question is directly addressed in the policy, cite the relevant rule or provision.\n"
        "3. If the answer is NOT present or ambiguous in the policy, explicitly state: 'This detail is not specified in the current policy document. Please consult HR or your manager for further guidance.'\n"
        "4. Do not speculate or make up company rules not in the text.\n\n"
        f"=== POLICY TITLE ===\n{policy.title}\n\n"
        f"=== POLICY CONTENT ===\n{policy.body or 'No body text provided.'}\n"
        f"=== ATTACHMENT ===\n{policy.file_name or 'None'}\n\n"
        f"=== EMPLOYEE QUERY ===\n{query}"
    )

    payload = {
        "contents": [{"parts": [{"text": prompt}]}],
        "generationConfig": {
            "temperature": 0.2,
            "maxOutputTokens": 800,
        },
    }

    async with httpx.AsyncClient(timeout=20.0) as client:
        res = await client.post(url, json=payload)
        if res.status_code != 200:
            logger.error("Gemini API error %d: %s", res.status_code, res.text)
            raise RuntimeError(f"Gemini API returned {res.status_code}")  # noqa: TRY003
        data = res.json()
        candidates = data.get("candidates", [])
        if candidates and candidates[0].get("content", {}).get("parts"):
            text = candidates[0]["content"]["parts"][0].get("text", "")
            return text.strip() + "\n\n✨ *Answered by Gemini Policy AI Agent*"
        raise RuntimeError("No candidate returned from Gemini")  # noqa: TRY003


def _grounded_local_answer(policy: Policy, query: str) -> str:
    """Extract and synthesize an intelligent response from policy body text."""
    body = (policy.body or "").strip()
    if not body:
        if policy.file_name:
            return (
                f"📄 The **{policy.title}** policy is attached as **{policy.file_name}**.\n\n"
                f"Please download the document to review the complete details, or reach out to HR for specific queries."
            )
        return f"The **{policy.title}** does not have detailed text content published yet. Please check back soon or consult HR."

    lines = [l.strip() for l in body.split("\n") if l.strip()]
    query_words = set(re.findall(r"\w+", query.lower()))
    stop_words = {
        "the",
        "a",
        "an",
        "is",
        "in",
        "for",
        "to",
        "of",
        "and",
        "or",
        "what",
        "how",
        "can",
        "i",
        "we",
        "my",
        "our",
        "are",
        "do",
        "does",
    }
    keywords = query_words - stop_words

    matched_lines = []
    for line in lines:
        line_lower = line.lower()
        score = sum(1 for kw in keywords if kw in line_lower)
        if score > 0:
            matched_lines.append((score, line))

    matched_lines.sort(key=lambda x: x[0], reverse=True)

    if matched_lines:
        best_points = [line for _, line in matched_lines[:4]]
        formatted_points = "\n".join(f"• {p.lstrip('•-* ')}" for p in best_points)
        return (
            f"Based on the **{policy.title}** guidelines:\n\n"
            f"{formatted_points}\n\n"
            f"💡 *If you need exceptions or further clarification, please connect with the HR department.*"
        )

    preview = "\n".join(f"• {l.lstrip('•-* ')}" for l in lines[:4])
    return (
        f"Here is a summary from the **{policy.title}**:\n\n"
        f"{preview}\n\n"
        f"ℹ️ *Could you specify your question regarding {policy.title}? (e.g. eligibility, timings, requirements)*"
    )


async def process_policy_channel_message(
    db: AsyncSession, channel_id: str, query: str
) -> Message | None:
    """Process an employee's message in a policy channel and reply as Policy AI."""
    if not channel_id.startswith("policy:"):
        return None

    policy_id = channel_id.replace("policy:", "")
    policy = (await db.execute(select(Policy).where(Policy.id == policy_id))).scalars().first()
    if not policy:
        policy = (
            (await db.execute(select(Policy).where(Policy.slug == policy_id))).scalars().first()
        )

    if not policy:
        return None

    answer = await generate_policy_answer(policy, query)
    ai_msg = Message(
        channel_id=channel_id,
        sender_id="agent:policy-ai",
        content=answer,
    )
    db.add(ai_msg)
    await db.commit()
    await db.refresh(ai_msg)

    await event_bus.broadcast("messages", "insert", str(ai_msg.id), {"channel_id": channel_id})
    return ai_msg
