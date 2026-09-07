from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.core.config import settings


def _normalize_url(url: str) -> str:
    orig = url
    # ensure asyncpg driver for create_async_engine
    if url.startswith("postgresql://"):
        url = url.replace("postgresql://", "postgresql+asyncpg://", 1)
    # Strip all query params (?sslmode, channel_binding, etc.) — they corrupt DB name
    # if left partially-stripped (e.g. ?sslmode removed leaves &channel_binding dangling)
    has_ssl = "sslmode=" in orig
    if "?" in url:
        url = url.split("?", 1)[0]
    # Re-add asyncpg-compatible ssl param for Neon if original required it
    if has_ssl:
        url += "?ssl=require"
    return url


_normalized = _normalize_url(settings.database_url)
engine = create_async_engine(
    _normalized,
    echo=False,
    pool_pre_ping=True,
    pool_size=5,
    max_overflow=5,
    pool_timeout=10,
    pool_recycle=300,
)

async_session = async_sessionmaker(engine, expire_on_commit=False, class_=AsyncSession)


async def get_db():
    async with async_session() as session:
        yield session
