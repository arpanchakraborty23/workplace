import asyncio
import json
from typing import Any


class EventBus:
    """Single-process pub/sub used to push real-time table-change events to the
    frontend over SSE. No external broker (Redis) is required — this keeps the
    change notification inside the FastAPI process, which is all a single-server
    deployment needs. If the app ever scales to multiple backend processes, swap
    this for a Redis pub/sub with the same interface.
    """

    def __init__(self) -> None:
        self._subscribers: dict[str, asyncio.Queue] = {}
        self._counter: int = 0

    def subscribe(self) -> tuple[str, asyncio.Queue]:
        """Register a new client queue and return (subscriber_id, queue)."""
        self._counter += 1
        sid = f"client_{self._counter}"
        queue: asyncio.Queue = asyncio.Queue(maxsize=100)
        self._subscribers[sid] = queue
        return sid, queue

    def unsubscribe(self, sid: str) -> None:
        self._subscribers.pop(sid, None)

    async def broadcast(
        self, table: str, op: str, row_id: str = "", extra: dict[str, Any] | None = None
    ) -> None:
        """Publish a table change to every connected SSE client."""
        payload: dict[str, Any] = {"table": table, "op": op, "id": row_id}
        if extra:
            payload["data"] = extra
        event = json.dumps(payload, ensure_ascii=False)
        if not self._subscribers:
            return
        dead: list[str] = []
        for sid, queue in self._subscribers.items():
            try:
                queue.put_nowait(event)
            except asyncio.QueueFull:
                # Slow consumer — drop it rather than block the whole bus.
                dead.append(sid)
        for sid in dead:
            self._subscribers.pop(sid, None)


event_bus = EventBus()
