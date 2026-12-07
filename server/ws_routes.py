
from email import message

from fastapi import APIRouter, WebSocket, WebSocketDisconnect
from server.connection_manager import manager
from server.auth import verify_token
import json
from server.metrics import metrics

router = APIRouter(tags=["WebSocket"])


class WebSocketSender:
    def __init__(self, websocket):
        self.websocket = websocket

    async def send(self, msg):
        await self.websocket.send_json(msg)

        metrics.record(
            "message_out",
            "A",
            len(json.dumps(msg).encode("utf-8"))
        )


@router.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket):

    # Get the token from the URL
    token = websocket.query_params.get("token")

    # Verify the token
    user = verify_token(token) if token else None

    # Reject invalid or missing tokens
    if user is None:
        await websocket.accept()

        await websocket.send_json({
            "v": 1,
            "type": "ERROR",
            "reason": "Invalid or missing token"
        })

        await websocket.close(code=1008)
        return

    # Reject duplicate connections
    print("NEW CONNECTION ATTEMPT:", user)
    print("CURRENT ONLINE USERS:", list(manager.online.keys()))
    if user in manager.online:
        await websocket.accept()

        await websocket.send_json({
            "v": 1,
            "type": "ERROR",
            "reason": "Username already connected"
        })

        await websocket.close(code=1008)
        return

    await websocket.accept()

    sender = WebSocketSender(websocket)

    await manager.connect(user, sender, "A")
    metrics.record("connect", "A")

    print("AFTER CONNECT:", list(manager.online.keys()))

    # Tell the newly connected user who is already online
    for online_user in list(manager.online.keys()):
        if online_user != user:
            await sender.send({
                "v": 1,
                "type": "PRESENCE",
                "user": online_user,
                "online": True
            })

    try:
        while True:

            try:
                message = await websocket.receive_json()

                metrics.record(
                    "message_in",
                    "A",
                    len(json.dumps(message).encode("utf-8"))
                )

            except json.JSONDecodeError:
                metrics.record("error", "A")

                await sender.send({
                    "v": 1,
                    "type": "ERROR",
                    "reason": "invalid JSON"
                })
                continue

            if not isinstance(message, dict):
                metrics.record("error", "A")

                await sender.send({
                    "v": 1,
                    "type": "ERROR",
                    "reason": "message must be a JSON object"
                })
                continue

            if message.get("type") != "MSG":
                metrics.record("error", "A")

                await sender.send({
                    "v": 1,
                    "type": "ERROR",
                    "reason": "unsupported message type"
                })
                continue

            required_fields = [
                "v", "type", "id", "to", "body", "ts"
            ]

            if any(field not in message for field in required_fields):
                metrics.record("error", "A")

                await sender.send({
                    "v": 1,
                    "type": "ERROR",
                    "reason": "missing required fields"
                })
                continue

            if (
                type(message["v"]) is not int
                or message["v"] != 1
                or not isinstance(message["id"], str)
                or not message["id"]
                or not isinstance(message["to"], str)
                or not (3 <= len(message["to"]) <= 20)
                or not message["to"].isalnum()
                or not isinstance(message["body"], str)
                or not (1 <= len(message["body"]) <= 2000)
                or type(message["ts"]) not in (int, float)
            ):
                metrics.record("error", "A")

                await sender.send({
                    "v": 1,
                    "type": "ERROR",
                    "reason": "invalid message fields"
                })
                continue

            # The sender is determined by the verified token,
            # NOT by the message sent by the client.
            message["from"] = user

            delivered = await manager.route(message)

            if message.get("benchmark") is True:
             await sender.send({
                "v": 1,
                "type": "ACK",
                "id": message["id"],
                 "ok": delivered
    })

    except WebSocketDisconnect:
        print(f"{user} disconnected from WebSocket")

    finally:
        if manager.online.get(user) is sender:
            await manager.disconnect(user)
            metrics.record("disconnect", "A")

        print("DISCONNECTING:", user)
        print("ONLINE BEFORE CLEANUP:", list(manager.online.keys()))
