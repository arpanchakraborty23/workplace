"""Centralized AI Prompt Templates using LangChain."""

from pathlib import Path

from langchain_core.prompts import PromptTemplate

PROMPTS_DIR = Path(__file__).resolve().parent.parent / "docs" / "prompts"

BASE_SYSTEM_PROMPT = (PROMPTS_DIR / "system.md").read_text(encoding="utf-8").strip()
BASE_COT_SYSTEM_PROMPT = BASE_SYSTEM_PROMPT

image_master_template = PromptTemplate.from_template(
    (PROMPTS_DIR / "image_master.md").read_text(encoding="utf-8")
)


def get_image_master_prompt(
    clean: str, lens: str, lighting: str, texture: str, watermark: str
) -> str:
    return image_master_template.format(
        clean=clean, lens=lens, lighting=lighting, texture=texture, watermark=watermark
    )


video_poster_template = PromptTemplate.from_template(
    (PROMPTS_DIR / "video_poster.md").read_text(encoding="utf-8")
)


def get_video_poster_prompt(clean: str, lens: str, lighting: str, watermark: str) -> str:
    return video_poster_template.format(
        clean=clean, lens=lens, lighting=lighting, watermark=watermark
    )


veo_director_template = PromptTemplate.from_template(
    (PROMPTS_DIR / "veo_director.md").read_text(encoding="utf-8")
)


def get_veo_director_prompt(
    subject: str, environment: str, camera_text: str, lighting: str, style: str, timeline: str
) -> str:
    return veo_director_template.format(
        subject=subject,
        environment=environment,
        camera_text=camera_text,
        lighting=lighting,
        style=style,
        timeline=timeline,
    )


def build_structured_user_prompt(
    user_input: str,
    role: str = "Expert AI Assistant",
    goal: str = "Provide the most accurate and helpful response",
    tools: str = "Web Search, Internal Knowledge Base",
) -> str:
    """Wraps the raw user input into a highly structured prompt template for better LLM reasoning."""
    return f"""# Role
{role}

# Goal
{goal}

# Task
Please address the following user request comprehensively and accurately.

# Tools to Use
{tools}

# Specific Instructions
- Analyze the user's request carefully.
- Break down complex problems into step-by-step solutions.
- Use formatting (markdown, lists, code blocks) to make the response readable.

# User Prompt
{user_input}
"""
