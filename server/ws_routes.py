
from fastapi import APIRouter, WebSocket, WebSocketDisconnect
from server.connection_manager import manager
import json
from server.metrics import metrics

router = APIRouter(tags=["WebSocket"])


# M1.3 - Protocol A reliability integration
async def process_reliable_message(message, user, sender):

    from server.delivery import handle_incoming, handle_sync

    if message["type"] == "MSG":

        message["from"] = user

        response = await handle_incoming(message, user)

        await sender.send(response)

    elif message["type"] == "SYNC":

        messages = await handle_sync(
            user,
            message["last"]
        )

        for msg in messages:
            await sender.send(msg)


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

    user = websocket.query_params.get("user")

    if not user:
        await websocket.close(
            code=1008,
            reason="Username required"
        )
        return

    if user in manager.online:
        print("REJECTING DUPLICATE:", user)

        await websocket.close(
            code=1008,
            reason="Username already connected"
        )
        return

    await websocket.accept()

    sender = WebSocketSender(websocket)

    await manager.connect(user, sender, "A")

    metrics.record("connect", "A")

    print("AFTER CONNECT:", list(manager.online.keys()))

    # Tell the newly connected user who is already online.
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

            # Check the message type.
            if message.get("type") != "MSG":

                metrics.record("error", "A")

                await sender.send({
                    "v": 1,
                    "type": "ERROR",
                    "reason": "unsupported message type"
                })

                continue

            # Check required fields.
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

            # Validate field values.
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

            # The sender identity comes from the connection.
            message["from"] = user

            await manager.route(message)

    except WebSocketDisconnect:

        print(f"{user} disconnected from WebSocket")

    finally:

        if manager.online.get(user) is sender:

            await manager.disconnect(user)

            metrics.record("disconnect", "A")

        print("DISCONNECTING:", user)

        print(
            "ONLINE BEFORE CLEANUP:",
            list(manager.online.keys())
        )
