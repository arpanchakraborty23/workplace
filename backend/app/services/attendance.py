import asyncio
import contextlib
import logging
from datetime import datetime, timedelta, timezone

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import async_session
from app.models.hr import Attendance
from app.services.cache import invalidate_table
from app.utils.attendance import _auto_checkout_iso, _should_auto_checkout

logger = logging.getLogger("markom")

IST = timezone(timedelta(hours=5, minutes=30))
AUTO_HOUR = 21
AUTO_MINUTE = 0


def _get_valid_checkout_iso(r, now_aware: datetime) -> str | None:
    wd = (r.work_date or "").strip()
    if not wd or not _should_auto_checkout(wd, now_aware):
        return None

    auto_iso = _auto_checkout_iso(wd)

    with contextlib.suppress(Exception):
        ci_raw = (r.check_in or "").replace("+05:30", "").replace("Z", "")
        ci_dt = datetime.fromisoformat(ci_raw)
        co_dt = datetime.fromisoformat(auto_iso.replace("+05:30", ""))
        if ci_dt >= co_dt:
            return None

    return auto_iso


class AttendanceService:
    @staticmethod
    async def run_auto_checkout(db: AsyncSession, now: datetime | None = None) -> int:
        """Find attendance rows needing auto checkout and fix them. Returns count fixed."""
        now_aware = now if now is not None else datetime.now(IST)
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

        # Loop Comprehension filtering valid targets and generating their iso string
        targets = {r: iso for r in rows if (iso := _get_valid_checkout_iso(r, now_aware))}

        for r, auto_iso in targets.items():
            r.check_out = auto_iso
            with contextlib.suppress(Exception):
                r.notes = (
                    "Auto checkout at 9 PM"
                    if not (r.notes or "").strip()
                    else (
                        r.notes
                        if "Auto checkout" in r.notes
                        else r.notes + " — Auto checkout at 9 PM"
                    )
                )

        if targets:
            try:
                await db.flush()
                await db.commit()
                logger.info(
                    f"auto-checkout: fixed {len(targets)} row(s) at {now_aware.isoformat()} IST"
                )

                with contextlib.suppress(Exception):
                    await invalidate_table("attendance", "", "")

            except Exception as e:
                logger.warning(f"auto-checkout commit failed: {e}")
                with contextlib.suppress(Exception):
                    await db.rollback()
                return 0

        return len(targets)

    @staticmethod
    async def attendance_auto_checkout_loop() -> None:
        """Background daemon looping forever, calling run_auto_checkout() at 21:00 IST."""
        logger.info("attendance_auto_checkout_loop: starting daemon.")
        # Catch up immediately on startup
        try:
            await asyncio.sleep(5)
            async with async_session() as s:
                await AttendanceService.run_auto_checkout(s)
        except Exception as e:
            logger.warning(f"auto-checkout catch-up failed: {e}")

        while True:
            now = datetime.now(IST)
            target = now.replace(hour=AUTO_HOUR, minute=AUTO_MINUTE, second=0, microsecond=0)
            if now > target:
                target += timedelta(days=1)
            sleep_s = (target - now).total_seconds()
            logger.info(f"auto-checkout: sleeping {sleep_s}s until next 21:00 IST.")
            try:
                await asyncio.sleep(sleep_s)
                async with async_session() as s:
                    await AttendanceService.run_auto_checkout(s)
            except asyncio.CancelledError:
                logger.info("auto-checkout scheduler cancelled")
                break
            except Exception as e:
                logger.error(f"auto-checkout scheduler err: {e}")
                await asyncio.sleep(60)


# Module-level aliases for backwards compat (routers/main import these directly).
run_auto_checkout = AttendanceService.run_auto_checkout
attendance_auto_checkout_loop = AttendanceService.attendance_auto_checkout_loop
