from sqlalchemy.ext.asyncio import create_async_engine, async_sessionmaker, AsyncSession
from app.core.config import settings

# Dict-driven URL handler — no if/else chains
def _normalize_url(url: str) -> str:
    handlers = {
        "sqlite": lambda u: "sqlite+aiosqlite:///./dev.db" if "ep-xxx" in u or "user:pass" in u else u,
        "postgres": lambda u: u.replace("?sslmode=require", "").replace("&sslmode=require", ""),
    }
    key = "sqlite" if "ep-xxx" in url or "user:pass" in url else "postgres" if url.startswith("postgresql") else "postgres"
    return handlers[key](url)

_normalized = _normalize_url(settings.database_url)
engine = create_async_engine(_normalized, echo=False, pool_pre_ping=True)

async_session = async_sessionmaker(engine, expire_on_commit=False, class_=AsyncSession)

async def get_db():
    async with async_session() as session:
        yield session
