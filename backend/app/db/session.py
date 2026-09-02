from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.core.config import settings


# Dict-driven URL handler — no if/else chains
def _normalize_url(url: str) -> str:
    def _pg(u: str) -> str:
        orig = u
        # ensure asyncpg driver for create_async_engine
        if u.startswith("postgresql://"):
            u = u.replace("postgresql://", "postgresql+asyncpg://", 1)
        # Strip all query params (?sslmode, channel_binding, etc.) — they corrupt DB name
        # if left partially-stripped (e.g. ?sslmode removed leaves &channel_binding dangling)
        has_ssl = "sslmode=" in orig
        if "?" in u:
            u = u.split("?", 1)[0]
        # Re-add asyncpg-compatible ssl param for Neon if original required it
        if has_ssl:
            u += "?ssl=require"
        return u

    handlers = {
        "sqlite": lambda u: (
            "sqlite+aiosqlite:///./dev.db" if "ep-xxx" in u or "user:pass" in u else u
        ),
        "postgres": _pg,
    }
    key = "sqlite" if "ep-xxx" in url or "user:pass" in url else "postgres"
    return handlers[key](url)


_normalized = _normalize_url(settings.database_url)
engine = create_async_engine(
    _normalized,
    echo=False,
    pool_pre_ping=True,
    pool_size=20,
    max_overflow=40,
    pool_timeout=10,
    pool_recycle=300,
)

async_session = async_sessionmaker(engine, expire_on_commit=False, class_=AsyncSession)


async def get_db():
    async with async_session() as session:
        yield session
