"""sse_routes.py - Protocol B: HTTP POST for sending, SSE for receiving."""

import asyncio
import json
from contextlib import closing

from fastapi import APIRouter, Header, Request, HTTPException
from fastapi.responses import JSONResponse
from sse_starlette.sse import EventSourceResponse

from server import protocol
from server.connection_manager import manager
from server.metrics import metrics
from server.auth import get_db, verify_token
from server.delivery import handle_incoming, handle_sync
from server.protocol import valid_username
from server import storage


router = APIRouter(tags=["SSE"])

# Put in a stream's queue when the same user connects again.
REPLACED = object()


@router.post("/api/messages")
async def post_message(
    request: Request,
    authorization: str | None = Header(default=None)
):
    """Receive one chat message over HTTP POST."""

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

    raw_bytes = await request.body()
    raw = raw_bytes.decode("utf-8", errors="replace")

    metrics.record("message_in", "B", len(raw_bytes))

    msg, reason = protocol.validate(raw)

    if reason is not None:
        metrics.record("error", "B", 0)
        return JSONResponse(
            status_code=400,
            content=protocol.make_error(reason, None)
        )

    # M3 handles sender identity, storage, duplicate detection and ACK.
    ack = await handle_incoming(msg, user)
    return ack


class SSESender:
    """Queue messages for a user's SSE connection."""

    def __init__(self):
        self.queue = asyncio.Queue()

    async def close(self):
        """End this stream because the same user connected again.

        The REPLACED marker makes the generator send a final REPLACED event
        and stop, so the browser knows not to reconnect.
        """
        await self.queue.put(REPLACED)

    async def send(self, msg):
        await self.queue.put(msg)

        metrics.record(
            "message_out",
            "B",
            len(json.dumps(msg).encode("utf-8"))
        )


@router.get("/api/stream")
async def stream(
    token: str,
    sync: str = "{}",
    last_event_id: str | None = Header(
        default=None,
        alias="Last-Event-ID"
    )
):
    """Open an SSE stream and synchronize missed messages."""

    user = verify_token(token)

    if user is None:
        raise HTTPException(
            status_code=401,
            detail="Invalid token"
        )

    # If this user is already online, manager.connect() below closes the
    # old connection and keeps this one (see connection_manager.py).

    # Parse the per-conversation sequence numbers from the client.
    try:
        last = json.loads(sync)

        if not isinstance(last, dict):
            last = {}

    except (json.JSONDecodeError, TypeError):
        last = {}

    # EventSource sends this header automatically on its own reconnects.
    # We log it, but use the per-conversation map for actual synchronization
    # because sequence numbers are not global across conversations.
    print("SSE RECONNECT Last-Event-ID:", last_event_id)
    print("SSE SYNC STATE:", last)

    sender = SSESender()

    await manager.connect(user, sender, "B")
    metrics.record("connect", "B")

    try:
        # Retrieve missed messages from M3.
        # Any new live messages arriving now are placed in sender.queue.
        sync_messages = await handle_sync(user, last)

        # Tell the newly connected user who is already online.
        for other in list(manager.online):
            if other != user:
                await sender.send({
                    "v": 1,
                    "type": "PRESENCE",
                    "user": other,
                    "online": True
                })

    except Exception:
        if manager.online.get(user) is sender:
            await manager.disconnect(user)

        metrics.record("disconnect", "B")
        raise

    async def event_generator():

        # Prevent messages found during synchronization from being
        # delivered a second time if they are also in the live queue.
        sent_ids = set()

        try:
            # STEP 1: Send missed messages first.
            for msg in sync_messages:

                sent_ids.add(msg["id"])

                yield {
                    "id": str(msg["seq"]),
                    "event": msg["type"],
                    "data": json.dumps(msg)
                }

            # STEP 2: Send new live messages.
            while True:

                msg = await sender.queue.get()

                if msg is REPLACED:
                    # A newer connection took over: tell the browser and stop.
                    yield {
                        "event": "REPLACED",
                        "data": json.dumps(protocol.make_error(
                            "replaced by a newer connection", None
                        ))
                    }
                    return

                if msg["type"] == "MSG":

                    if msg["id"] in sent_ids:
                        continue

                    sent_ids.add(msg["id"])

                    yield {
                        "id": str(msg["seq"]),
                        "event": msg["type"],
                        "data": json.dumps(msg)
                    }

                else:
                    # PRESENCE and ERROR events have no conversation seq.
                    yield {
                        "event": msg["type"],
                        "data": json.dumps(msg)
                    }

        finally:
            # An old stream must not disconnect a newer connection.
            if manager.online.get(user) is sender:
                await manager.disconnect(user)

            metrics.record("disconnect", "B")

    return EventSourceResponse(event_generator(), ping=15)



@router.get("/api/users")
def get_users(authorization: str | None = Header(default=None)):
    """List registered contacts for an authenticated user."""
    if authorization is None or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Invalid token")

    user = verify_token(authorization[len("Bearer "):])
    if user is None:
        raise HTTPException(status_code=401, detail="Invalid token")

    with closing(get_db()) as db:
        rows = db.execute(
            "SELECT username FROM users WHERE username != ? ORDER BY username COLLATE NOCASE",
            (user,),
        ).fetchall()

    return {"users": [
        {"username": username, "online": username in manager.online}
        for (username,) in rows
    ]}


@router.get("/api/history/{peer}")
async def get_chat_history(
    peer: str,
    authorization: str | None = Header(default=None)
):
    """Return previous messages between the logged-in user and a contact."""

    if authorization is None or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Invalid token")

    token = authorization[len("Bearer "):]
    user = verify_token(token)

    if user is None:
        raise HTTPException(status_code=401, detail="Invalid token")

    if not valid_username(peer) or peer == user:
        raise HTTPException(status_code=400, detail="Invalid contact")

    messages = storage.get_after(storage.conv_id(user, peer), 0)

    return {"messages": [
        storage.to_wire(message) for message in messages
    ]}
