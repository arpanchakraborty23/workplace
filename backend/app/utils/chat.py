from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.workplace import ChannelMember


async def _is_member(db: AsyncSession, channel_id: str, user_id: str) -> bool:
    r = await db.execute(
        select(ChannelMember).where(
            ChannelMember.channel_id == channel_id, ChannelMember.user_id == user_id
        )
    )
    return r.scalars().first() is not None
