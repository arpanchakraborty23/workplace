"""Centralized AI Prompt Templates for easy modification."""

BASE_SYSTEM_PROMPT = "You are Markom, an AI assistant for the MarKom Workplace."
BASE_COT_SYSTEM_PROMPT = BASE_SYSTEM_PROMPT

def get_image_master_prompt(clean: str, lens: str, lighting: str, texture: str, watermark: str) -> str:
    return (
        f"Photorealistic 8k masterwork of {clean}, {lens}, {lighting}, {texture}, "
        f"octane render, ray-traced reflections, highly detailed, award-winning photography. {watermark}"
    )

def get_video_poster_prompt(clean: str, lens: str, lighting: str, watermark: str) -> str:
    return (
        f"Cinematic video sequence of {clean}, {lens}, {lighting}, dynamic motion, "
        f"fluid physics, 60fps, 8k resolution, cinematic color grading. {watermark}"
    )

def get_veo_director_prompt(subject: str, environment: str, camera_text: str, lighting: str, style: str, timeline: str) -> str:
    return (
        f"Create a photorealistic live-action video. One continuous uninterrupted shot, no cuts.\n\n"
        f"SUBJECT: {subject}\n\n"
        f"ENVIRONMENT: {environment}\n\n"
        f"ACTION: Slow, hyper-realistic, continuous, physics-accurate natural motion.\n\n"
        f"CAMERA: {camera_text} High-end cinema lens.\n\n"
        f"LIGHTING: {lighting}\n\n"
        f"PHYSICS: Flawless fluid dynamics, gravity, and material physics. No morphing, warping, or glitches.\n\n"
        f"TIMELINE:\n{timeline}\n\n"
        f"STYLE: {style}\n\n"
        f"CONSTRAINTS: Absolute realism, sharp focus, perfect anatomy and structure, photorealism.\n\n"
        f"Generate a single frame representing this prompt with a subtle 'Markom' watermark."
    )
