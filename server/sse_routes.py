"""sse_routes.py - Protocol B: HTTP POST for sending, SSE for receiving."""
from fastapi import APIRouter, Header, Request, HTTPException
from fastapi.responses import JSONResponse

from server import protocol
from server.connection_manager import manager
from server.metrics import metrics
from server.auth import verify_token


import asyncio
import json

from sse_starlette.sse import EventSourceResponse


router = APIRouter(tags=["SSE"])


@router.post("/api/messages")
async def post_message(request: Request, authorization: str | None = Header(default=None)):
    """Receive one chat message over HTTP POST (protocol B, sending side)."""
    # 1. Check the Authorization header and verify the token.
    if authorization is None or not authorization.startswith("Bearer "):
        return JSONResponse(
            status_code=401,
            content=protocol.make_error("Invalid token", None)
        )

    token = authorization[len("Bearer "):]
    user = verify_token(token)

    if user is None:
        return JSONResponse(
            status_code=401,
            content=protocol.make_error("Invalid token", None)
        )

    if manager.protocol.get(user) != "B":
        return JSONResponse(
            status_code=401,
            content=protocol.make_error("Not connected", None)
        )

    # 2. Read the raw body ourselves, because validate() wants raw text.
    raw_bytes = await request.body()
    raw = raw_bytes.decode("utf-8", errors="replace")
    metrics.record("message_in", "B", len(raw_bytes))

    # 3. Validate. validate() never raises: it returns (msg, None) or (None, reason).
    msg, reason = protocol.validate(raw)
    if reason is not None:
        metrics.record("error", "B", 0)
        return JSONResponse(
            status_code=400,
            content=protocol.make_error(reason, None),
        )

    # 4. The server decides who the sender is, then hands off to the manager.
    msg["from"] = user
    delivered = await manager.route(msg)  # False if the recipient is offline
    return {"ok": delivered, "id": msg["id"]}




class SSESender:
    """What the manager sees for a protocol B user: it only needs send()."""

    def __init__(self):
        self.queue = asyncio.Queue()

    async def send(self, msg):
        """Called by the manager; queues the message for the SSE generator."""
        await self.queue.put(msg)
        metrics.record("message_out", "B", len(json.dumps(msg).encode("utf-8")))


@router.get("/api/stream")
async def stream(token: str):
    user = verify_token(token)

    if user is None:
        raise HTTPException(
            status_code=401,
            detail="Invalid token"
        )
    
    """Open the SSE stream for one user (protocol B, receiving side)."""
    if user in manager.online:
        raise HTTPException(
            status_code=409,
            detail="Username already connected"
        )

    sender = SSESender()
    await manager.connect(user, sender, "B")  # also broadcasts PRESENCE
    metrics.record("connect", "B")
    async def event_generator():
        
        try:
            # Tell the new user who is already online
            for other in list(manager.online):
                if other != user:
                    await sender.send(
                        {"v": 1, "type": "PRESENCE", "user": other, "online": True}
                    )
            while True:
                msg = await sender.queue.get()
                yield {"event": msg["type"], "data": json.dumps(msg)}
        finally:
            # Only remove the user if this stream is still the registered one,
            # so an old stream cannot remove a newer reconnection.
            if manager.online.get(user) is sender:
                await manager.disconnect(user)
            metrics.record("disconnect", "B")

    return EventSourceResponse(event_generator(), ping=15)