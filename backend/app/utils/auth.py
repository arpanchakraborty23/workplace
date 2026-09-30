import random
import string

import resend
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.models.user import Profile


async def _generate_emp_no(db: AsyncSession) -> str:
    """Generate a unique employee number like EMP-A1B2."""
    while True:
        suffix = "".join(random.choices(string.ascii_uppercase + string.digits, k=4))
        emp_no = f"EMP-{suffix}"
        exists = await db.execute(select(Profile).where(Profile.emp_no == emp_no))
        if not exists.scalars().first():
            return emp_no


def _send_email(to: str, kind: str, vars: dict[str, str]) -> dict:
    """Dict-driven Resend sender — graceful fallback if no API key (dev mode)."""
    tpl = EMAIL_TEMPLATES.get(kind, EMAIL_TEMPLATES["invite"])
    subject = tpl["subject"]
    html = tpl["html"].format(**{"app_url": settings.app_url, **vars})
    if not settings.resend_api_key:
        # Dev fallback: log and return mock
        print(f"[dev email] to={to} subject={subject} html={html[:120]}")
        return {"id": "dev-mock", "to": to, "subject": subject}
    try:
        resend.api_key = settings.resend_api_key
        resp = resend.Emails.send(
            {"from": settings.resend_from_email, "to": [to], "subject": subject, "html": html}
        )
        return {"id": getattr(resp, "id", None), "to": to, "subject": subject}
    except Exception as e:
        print(f"[email error] {e}")
        return {"error": str(e), "to": to}


EMAIL_TEMPLATES: dict[str, dict[str, str]] = {
    "invite": {
        "subject": "You're invited to join Markom Workplace",
        "html": """<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"></head>
<body style="margin:0;padding:0;background-color:#f8fafc;font-family:Arial,Helvetica,sans-serif;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#f8fafc;">
<tr><td align="center" style="padding:40px 16px;">
<table role="presentation" width="480" cellpadding="0" cellspacing="0" border="0" style="max-width:480px;width:100%;background-color:#ffffff;border-radius:12px;border:1px solid #e2e8f0;overflow:hidden;">
<tr><td style="padding:32px 32px 24px;text-align:center;border-bottom:1px solid #e2e8f0;">
<img src="{app_url}/markom-logo.png" alt="Markom" width="48" height="48" style="display:inline-block;border-radius:10px;margin-bottom:16px;border:0;" />
<h1 style="margin:0;font-size:22px;font-weight:700;color:#000000;">Welcome to Markom Workplace</h1>
<p style="margin:8px 0 0;font-size:14px;color:#475569;">Your team workspace awaits</p>
</td></tr>
<tr><td style="padding:32px;">
<p style="margin:0 0 16px;font-size:14px;color:#334155;line-height:1.6;">Hi {name},</p>
<p style="margin:0 0 20px;font-size:14px;color:#334155;line-height:1.6;">You've been invited to join <strong style="color:#000000;">Markom Workplace</strong> — your team's central hub for tasks, meetings, attendance, and collaboration.</p>
<p style="margin:0 0 8px;font-size:13px;color:#64748b;">Your temporary password:</p>
<p style="margin:0 0 20px;font-size:16px;color:#000000;font-family:monospace;background:#f1f5f9;padding:10px 16px;border-radius:6px;display:inline-block;border:1px solid #e2e8f0;">{password}</p>
<p style="margin:0 0 8px;font-size:13px;color:#64748b;">Role: <span style="color:#000000;font-weight:600;">{role}</span></p>
<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="width:100%;margin:24px 0;"><tr><td align="center">
<a href="{app_url}/auth" target="_blank" style="display:inline-block;background-color:#000000;color:#ffffff;font-size:14px;font-weight:600;text-decoration:none;padding:12px 32px;border-radius:8px;">Sign In to Workplace</a>
</td></tr></table>
<p style="margin:0;font-size:13px;color:#64748b;">Or visit: <a href="{app_url}/auth" style="color:#000000;text-decoration:none;">{app_url}/auth</a></p>
</td></tr>
<tr><td style="padding:24px 32px;border-top:1px solid #e2e8f0;text-align:center;">
<p style="margin:0;font-size:12px;color:#64748b;">Markom Workplace — Plan. Track. Deliver.</p>
</td></tr>
</table></td></tr></table>
</body></html>""",
    },
    "reset": {
        "subject": "Reset your Markom Workplace password",
        "html": """<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"></head>
<body style="margin:0;padding:0;background-color:#f8fafc;font-family:Arial,Helvetica,sans-serif;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#f8fafc;">
<tr><td align="center" style="padding:40px 16px;">
<table role="presentation" width="480" cellpadding="0" cellspacing="0" border="0" style="max-width:480px;width:100%;background-color:#ffffff;border-radius:12px;border:1px solid #e2e8f0;overflow:hidden;">
<tr><td style="padding:32px 32px 24px;text-align:center;border-bottom:1px solid #e2e8f0;">
<img src="{app_url}/markom-logo.png" alt="Markom" width="48" height="48" style="display:inline-block;border-radius:10px;margin-bottom:16px;border:0;" />
<h1 style="margin:0;font-size:22px;font-weight:700;color:#000000;">Password Reset</h1>
</td></tr>
<tr><td style="padding:32px;">
<p style="margin:0 0 16px;font-size:14px;color:#334155;line-height:1.6;">Hi {name},</p>
<p style="margin:0 0 20px;font-size:14px;color:#334155;line-height:1.6;">Your password has been reset.</p>
<p style="margin:0 0 8px;font-size:13px;color:#64748b;">Your new temporary password:</p>
<p style="margin:0 0 20px;font-size:16px;color:#000000;font-family:monospace;background:#f1f5f9;padding:10px 16px;border-radius:6px;display:inline-block;border:1px solid #e2e8f0;">{password}</p>
<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="width:100%;margin:24px 0;"><tr><td align="center">
<a href="{app_url}/auth" target="_blank" style="display:inline-block;background-color:#000000;color:#ffffff;font-size:14px;font-weight:600;text-decoration:none;padding:12px 32px;border-radius:8px;">Sign in</a>
</td></tr></table>
</td></tr>
</table></td></tr></table>
</body></html>""",
    },
}
