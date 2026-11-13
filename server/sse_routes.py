"""sse_routes.py - Protocol B: HTTP POST for sending, SSE for receiving."""
import asyncio
import json

from fastapi import APIRouter, Header, Request
from fastapi.responses import JSONResponse
from sse_starlette.sse import EventSourceResponse

from server import metrics, protocol
from server.connection_manager import manager

router = APIRouter(tags=["SSE"])


class SSESender:
    """What the manager sees for a protocol B user: it only needs send()."""

    def __init__(self):
        self.queue = asyncio.Queue()

    async def send(self, msg):
        """Called by the manager; queues the message for the SSE generator."""
        await self.queue.put(msg)
        metrics.record("msg_out", "B", len(json.dumps(msg).encode("utf-8")))


@router.post("/api/messages")
async def post_message(request: Request, x_user: str | None = Header(default=None)):
    """Receive one chat message over HTTP POST (protocol B, sending side)."""
    if x_user is None or x_user not in manager.online:
        return JSONResponse(status_code=401, content=protocol.make_error("not connected", None))

    raw_bytes = await request.body()
    raw = raw_bytes.decode("utf-8", errors="replace")
    metrics.record("msg_in", "B", len(raw_bytes))

    msg, reason = protocol.validate(raw)  # never raises
    if reason is not None:
        metrics.record("error", "B", 0)
        return JSONResponse(status_code=400, content=protocol.make_error(reason, None))

    msg["from"] = x_user  # the server decides who the sender is
    await manager.route(msg)
    return {"ok": True, "id": msg["id"]}


@router.get("/api/stream")
async def stream(user: str):
    """Open the SSE stream for one user (protocol B, receiving side)."""
    sender = SSESender()

    async def event_generator():
        await manager.connect(user, sender, "B")
        try:
            # Tell the new user who is already online
            for other in list(manager.online):
                if other != user:
                    await sender.send({"v": 1, "type": "PRESENCE", "user": other, "online": True})
            while True:
                msg = await sender.queue.get()
                yield {"event": msg["type"], "data": json.dumps(msg)}
        finally:
            # Only remove the user if this stream is still the registered one
            if manager.online.get(user) is sender:
                await manager.disconnect(user)

    return EventSourceResponse(event_generator(), ping=15)