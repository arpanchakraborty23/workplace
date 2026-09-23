import logging

logger = logging.getLogger(__name__)

import re

import httpx

from app.models.workplace import Policy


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
