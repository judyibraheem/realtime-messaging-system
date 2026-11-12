
from fastapi import APIRouter, Header, HTTPException
from pydantic import BaseModel
import asyncio
import json
from sse_starlette.sse import EventSourceResponse

router = APIRouter(tags=["SSE"])
# Temporary storage for connected users.
# Later, Member 3's connection manager will replace this.
queues = {}

class ChatMessage(BaseModel):
    v: int
    type: str
    id: str
    to: str
    body: str
    ts: int


@router.post("/api/messages")
async def send_message(
    msg: ChatMessage,
    x_user: str | None = Header(default=None)
):
    if not x_user:
        raise HTTPException(
            status_code=401,
            detail="Missing username"
        )

    if msg.type != "MSG":
        raise HTTPException(
            status_code=400,
            detail="Invalid message type"
        )

    if msg.v != 1 or not 1 <= len(msg.body) <= 2000:
        raise HTTPException(
            status_code=400,
            detail="Invalid message"
        )

    print(f"{x_user} -> {msg.to}: {msg.body}", flush=True)

    if msg.to in queues:
      await queues[msg.to].put({
        "v": msg.v,
        "type": msg.type,
        "id": msg.id,
        "from": x_user,
        "to": msg.to,
        "body": msg.body,
        "ts": msg.ts
    })

    return {
        "ok": True,
        "id": msg.id
    }

@router.get("/api/stream")
async def stream_messages(user: str):

    # Create a queue for this user.
    queue = asyncio.Queue()
    queues[user] = queue

    async def event_generator():
        try:
            while True:
                # Wait until a message arrives.
                msg = await queue.get()

                # Send the message to the browser.
                yield {
                    "event": msg["type"],
                    "data": json.dumps(msg)
                }

        finally:
            # Remove this connection when it closes.
            if queues.get(user) is queue:
                del queues[user]

    return EventSourceResponse(event_generator())
