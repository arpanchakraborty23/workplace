import asyncio
import json
from collections.abc import AsyncGenerator

from fastapi import APIRouter
from fastapi.responses import StreamingResponse

from app.core.events import event_bus

router = APIRouter(prefix="/api", tags=["events"])


@router.get("/events")
async def sse_events():
    """Server-Sent Events stream. The frontend opens this once and receives
    `{table, op, id}` events whenever any table changes, then invalidates its
    React Query cache for that table. Kept open indefinitely; we send comment
    keepalives so proxies don't drop the idle connection."""

    async def _stream(sid: str, queue: asyncio.Queue) -> AsyncGenerator[str]:
        try:
            yield f"data: {json.dumps({'type': 'connected', 'subscriber': sid})}\n\n"
            while True:
                try:
                    event = await asyncio.wait_for(queue.get(), timeout=30)
                    yield f"data: {event}\n\n"
                except TimeoutError:
                    yield ": keepalive\n\n"
        except asyncio.CancelledError:
            pass
        finally:
            event_bus.unsubscribe(sid)

    sid, queue = event_bus.subscribe()
    return StreamingResponse(
        _stream(sid, queue),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )
