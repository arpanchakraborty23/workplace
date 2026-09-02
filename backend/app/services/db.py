"""Database session helper — thin wrapper over the shared engine.

Usage:
    from app.services.db import get_db, get_session
"""

from collections.abc import AsyncGenerator

from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import async_session_factory


async def get_db() -> AsyncGenerator[AsyncSession, None]:
    async with async_session_factory() as session:
        try:
            yield session
        finally:
            await session.close()


async def get_session() -> AsyncGenerator[AsyncSession, None]:
    """Alias for get_db — use in service functions."""
    async with async_session_factory() as session:
        try:
            yield session
        finally:
            await session.close()
