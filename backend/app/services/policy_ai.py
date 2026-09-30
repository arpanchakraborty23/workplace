"""Policy AI Service — powers conversational Q&A for policy channels.

Supports:
1. Automatic channel creation and welcome message seeding for policies.
2. Answering employee questions in policy channels.
3. Hooked into Google Gemini API via REST (when GEMINI_API_KEY is configured).
4. Intelligent local grounding fallback for immediate responses.
"""

import logging
import os

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.events import event_bus
from app.models.workplace import Channel, Message, Policy
from app.utils.ai_studio import _call_vertex_ai_generate
from app.utils.policy_ai import _call_gemini_api, _grounded_local_answer

logger = logging.getLogger("markom")


class PolicyAIService:
    @staticmethod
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

    @staticmethod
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

    @staticmethod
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

        answer = await PolicyAIService.generate_policy_answer(policy, query)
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


# Module-level aliases for backwards compat (routers/utils import these directly).
ensure_policy_channel = PolicyAIService.ensure_policy_channel
generate_policy_answer = PolicyAIService.generate_policy_answer
process_policy_channel_message = PolicyAIService.process_policy_channel_message
