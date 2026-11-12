
from fastapi import APIRouter, Header, HTTPException
from pydantic import BaseModel

router = APIRouter(tags=["SSE"])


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

    return {
        "ok": True,
        "id": msg.id
    }
