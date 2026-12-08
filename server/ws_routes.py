
from fastapi import APIRouter, WebSocket, WebSocketDisconnect
from server.connection_manager import manager
from server.auth import verify_token
from server.delivery import handle_incoming, handle_sync
from server.metrics import metrics
from server.protocol import VERSION
import json

router = APIRouter(tags=["WebSocket"])


# M1.3 - Protocol A reliability integration
async def process_reliable_message(message, user, sender):

    if message["type"] == "MSG":

        # Use the authenticated sender identity.
        message["from"] = user

        # Store, prevent duplicates and forward.
        response = await handle_incoming(message, user)

        # Return ACK or ERROR.
        await sender.send(response)

    elif message["type"] == "SYNC":

        # Retrieve missed messages.
        messages = await handle_sync(
            user,
            message["last"]
        )

        # Send messages in the order returned by delivery.py.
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

    # M2 - Token authentication.
    token = websocket.query_params.get("token")

    user = verify_token(token) if token else None

    # Reject invalid or missing tokens.
    if user is None:

        await websocket.accept()

        await websocket.send_json({
            "v": VERSION,
            "type": "ERROR",
            "reason": "Invalid or missing token"
        })

        await websocket.close(code=1008)
        return

    # Reject duplicate connections.
    print("NEW CONNECTION ATTEMPT:", user)
    print("CURRENT ONLINE USERS:", list(manager.online.keys()))

    if user in manager.online:

        await websocket.accept()

        await websocket.send_json({
            "v": VERSION,
            "type": "ERROR",
            "reason": "Username already connected"
        })

        await websocket.close(code=1008)
        return

    await websocket.accept()

    sender = WebSocketSender(websocket)

    try:

        await manager.connect(user, sender, "A")

        metrics.record("connect", "A")

        print("AFTER CONNECT:", list(manager.online.keys()))

        # Tell the new user who is already online.
        for online_user in list(manager.online.keys()):

            if online_user != user:

                await sender.send({
                    "v": VERSION,
                    "type": "PRESENCE",
                    "user": online_user,
                    "online": True
                })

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
                    "v": VERSION,
                    "type": "ERROR",
                    "reason": "invalid JSON"
                })

                continue

            # Validate JSON object.
            if not isinstance(message, dict):

                metrics.record("error", "A")

                await sender.send({
                    "v": VERSION,
                    "type": "ERROR",
                    "reason": "message must be a JSON object"
                })

                continue

            # Validate protocol version.
            if (
                type(message.get("v")) is not int
                or message["v"] != VERSION
            ):

                metrics.record("error", "A")

                await sender.send({
                    "v": VERSION,
                    "type": "ERROR",
                    "reason": "unsupported protocol version"
                })

                continue

            # M1.3 - Synchronization requests.
            if message.get("type") == "SYNC":

                if not isinstance(message.get("last"), dict):

                    metrics.record("error", "A")

                    await sender.send({
                        "v": VERSION,
                        "type": "ERROR",
                        "reason": "invalid SYNC fields"
                    })

                    continue

                await process_reliable_message(
                    message,
                    user,
                    sender
                )

                continue

            # Reject unsupported message types.
            if message.get("type") != "MSG":

                metrics.record("error", "A")

                await sender.send({
                    "v": VERSION,
                    "type": "ERROR",
                    "reason": "unsupported message type"
                })

                continue

            # Check required fields.
            required_fields = [
                "v", "type", "id", "to", "body", "ts"
            ]

            if any(
                field not in message
                for field in required_fields
            ):

                metrics.record("error", "A")

                await sender.send({
                    "v": VERSION,
                    "type": "ERROR",
                    "reason": "missing required fields"
                })

                continue

            # Validate message fields.
            if (
                not isinstance(message["id"], str)
                or not message["id"]
                or not isinstance(message["to"], str)
                or not (3 <= len(message["to"]) <= 20)
                or not message["to"].isascii()
                or not message["to"].isalnum()
                or not isinstance(message["body"], str)
                or not (1 <= len(message["body"]) <= 2000)
                or type(message["ts"]) not in (int, float)
            ):

                metrics.record("error", "A")

                await sender.send({
                    "v": VERSION,
                    "type": "ERROR",
                    "reason": "invalid message fields"
                })

                continue

            # M1.3 - Reliable message delivery.
            await process_reliable_message(
                message,
                user,
                sender
            )

    except WebSocketDisconnect:

        print(f"{user} disconnected from WebSocket")

    finally:

        if manager.online.get(user) is sender:

            await manager.disconnect(user)

            metrics.record("disconnect", "A")

        print("DISCONNECTING:", user)

        print(
            "ONLINE AFTER CLEANUP:",
            list(manager.online.keys())
        )
