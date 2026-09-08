"""Attendance auto-checkout — fills missing check_out at 21:00 IST (9 PM).

- run_auto_checkout() : scan + fix any rows where check_in exists but
  check_out is missing and the 21:00 IST cutoff for that work_date has passed.
  Safe to call on every attendance read and from the daily scheduler.

- attendance_auto_checkout_loop() : sleep until next 21:00 IST, then run fix.
  Runs forever as a background task started from app lifespan.
"""

import asyncio
import logging
from datetime import datetime, timedelta, timezone

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import async_session
from app.models.hr import Attendance

logger = logging.getLogger("markom")

IST = timezone(timedelta(hours=5, minutes=30))
AUTO_HOUR = 21
AUTO_MINUTE = 0


def _auto_checkout_iso(work_date: str) -> str:
    """Return ISO string for work_date at 21:00 IST, e.g. 2026-03-10T21:00:00+05:30"""
    return f"{work_date}T{AUTO_HOUR:02d}:{AUTO_MINUTE:02d}:00+05:30"


def _should_auto_checkout(work_date: str, now_aware: datetime) -> bool:
    """True if cutoff (21:00 on work_date) has passed relative to now_aware (IST)."""
    today_str = now_aware.strftime("%Y-%m-%d")
    if work_date > today_str:
        return False
    if work_date < today_str:
        return True
    # same day — only after 21:00
    return now_aware.hour > AUTO_HOUR or (
        now_aware.hour == AUTO_HOUR and now_aware.minute >= AUTO_MINUTE
    )


async def run_auto_checkout(db: AsyncSession, now: datetime | None = None) -> int:
    """Find attendance rows needing auto checkout and fix them. Returns count fixed."""
    now_aware = now if now is not None else datetime.now(IST)
    # ensure IST aware
    if now_aware.tzinfo is None:
        now_aware = now_aware.replace(tzinfo=IST)

    try:
        res = await db.execute(
            select(Attendance)
            .where(Attendance.check_in.is_not(None))
            .where((Attendance.check_out.is_(None)) | (Attendance.check_out == ""))
        )
        rows = res.scalars().all()
    except Exception as e:
        logger.warning(f"auto-checkout query failed: {e}")
        return 0

    fixed = 0
    for r in rows:
        wd = (r.work_date or "").strip()
        if not wd:
            continue
        if not _should_auto_checkout(wd, now_aware):
            continue
        auto_iso = _auto_checkout_iso(wd)
        # Guard: if check_in is already at/after 21:00, don't set checkout before check_in.
        # In that edge case push checkout to check_in + 8h or keep as-is — we skip auto.
        try:
            ci_raw = (r.check_in or "").replace("+05:30", "").replace("Z", "")
            ci_dt = datetime.fromisoformat(ci_raw)
            co_dt = datetime.fromisoformat(auto_iso.replace("+05:30", ""))
            if ci_dt >= co_dt:
                continue
        except Exception:
            pass
        r.check_out = auto_iso
        # Mark as auto so the sheet can show it was system-closed
        try:
            if not (r.notes or "").strip():
                r.notes = "Auto checkout at 9 PM"
            elif "Auto checkout" not in r.notes:
                r.notes = r.notes + " • Auto checkout at 9 PM"
        except Exception:
            pass
        fixed += 1

    if fixed:
        try:
            await db.flush()
            await db.commit()
            logger.info(f"auto-checkout: fixed {fixed} row(s) at {now_aware.isoformat()} IST")
            # Invalidate attendance cache so next reads see the fix
            try:
                from app.services.cache import invalidate_table

                await invalidate_table("attendance", "", "")
            except Exception:
                pass
        except Exception as e:
            logger.warning(f"auto-checkout commit failed: {e}")
            try:
                await db.rollback()
            except Exception:
                pass
            return 0
    return fixed


async def attendance_auto_checkout_loop() -> None:
    """Background loop: wake at every 21:00 IST and run auto checkout.

    Also does a catch-up run shortly after startup so past missed days are fixed
    even if the server was down at 21:00.
    """
    # Catch-up shortly after boot (fix any past rows missed while server was down)
    try:
        await asyncio.sleep(5)
        async with async_session() as s:
            await run_auto_checkout(s)
    except Exception as e:
        logger.warning(f"auto-checkout catch-up failed: {e}")

    while True:
        try:
            now = datetime.now(IST)
            target = now.replace(hour=AUTO_HOUR, minute=AUTO_MINUTE, second=0, microsecond=0)
            if now >= target:
                target += timedelta(days=1)
            sleep_s = (target - now).total_seconds()
            logger.info(
                f"auto-checkout scheduler: next run at {target.isoformat()} (in {sleep_s / 3600:.1f}h)"
            )
            await asyncio.sleep(sleep_s)
            async with async_session() as s:
                await run_auto_checkout(s)
        except asyncio.CancelledError:
            logger.info("auto-checkout scheduler cancelled")
            break
        except Exception as e:
            logger.warning(f"auto-checkout loop error: {e}", exc_info=True)
            await asyncio.sleep(60)
