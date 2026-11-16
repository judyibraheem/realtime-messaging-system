

from fastapi import APIRouter, Header, HTTPException, Request
from pydantic import BaseModel
import asyncio
import json
from sse_starlette.sse import EventSourceResponse
from server.connection_manager import manager

router = APIRouter(tags=["SSE"])
class SSESender:
    def __init__(self, queue):
        self.queue = queue

    async def send(self, msg):
        await self.queue.put(msg)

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
    # Verify that the sender has an active SSE connection.
    sender = manager.online.get(x_user)

    if sender is None or manager.protocol.get(x_user) != "sse":
        raise HTTPException(
            status_code=403,
            detail="Sender is not connected via SSE"
    )

    print(f"{x_user} -> {msg.to}: {msg.body}")

    # Convert the Pydantic message into a dictionary.
    message = msg.model_dump()

    # Add the sender's username.
    message["from"] = x_user

    # Ask M3's manager to deliver the message.
    delivered = await manager.route(message)

    return {
        "ok": delivered,
        "id": msg.id
    }


@router.get("/api/stream")
async def stream_messages(user: str, request: Request):

    # Reject duplicate usernames.
    if user in manager.online:
        print("REJECTING DUPLICATE SSE:", user)
        raise HTTPException(
            status_code=409,
            detail="Username already connected"
        )

    # Create a queue for this user.
    queue = asyncio.Queue()
    sender = SSESender(queue)

    await manager.connect(user, sender, "sse")

    # Tell the new user who is already online.
    for online_user in list(manager.online.keys()):
        if online_user != user:
            await sender.send({
                "v": 1,
                "type": "PRESENCE",
                "user": online_user,
                "online": True
            })

    async def event_generator():
        try:
            while True:
                if await request.is_disconnected():
                    break

                # Wait for the next message.
                msg = await queue.get()

                yield {
                    "event": msg["type"],
                    "data": json.dumps(msg)
                }

        finally:
            if manager.online.get(user) is sender:
                await manager.disconnect(user)

            print(f"{user} disconnected", flush=True)

    return EventSourceResponse(event_generator())


    # Create a queue for this user.
    queue = asyncio.Queue()
    sender = SSESender(queue)

    await manager.connect(user, sender, "sse")


# Tell the newly connected user who is already online.
    for online_user in list(manager.online.keys()):
      if online_user != user:
        await sender.send({
            "v": 1,
            "type": "PRESENCE",
            "user": online_user,
            "online": True
        })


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
          if manager.online.get(user) is sender:
            await manager.disconnect(user)
          print(f"{user} disconnected", flush=True)

    return EventSourceResponse(event_generator())
