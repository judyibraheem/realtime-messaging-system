
"""
Protocol A: WebSocket messaging.

Supports authentication, ACKs, synchronization,
message validation and encrypted messages.
"""

import json

from fastapi import APIRouter, WebSocket, WebSocketDisconnect

from server.connection_manager import manager
from server.auth import verify_token
from server.delivery import handle_incoming, handle_sync
from server.metrics import metrics
from server.protocol import VERSION, validate, make_error


router = APIRouter(tags=["WebSocket"])

# Application close code (4000-4999 are free for apps): "you were replaced".
REPLACED_CLOSE_CODE = 4000


# =========================
# WEBSOCKET SENDER
# =========================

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

    async def close(self):
        """Close this socket because the same user connected again.

        Code 4000 tells the browser it was replaced, so it must not
        reconnect (otherwise two open tabs would keep kicking each other).
        """

        await self.websocket.close(
            code=REPLACED_CLOSE_CODE,
            reason="replaced by a newer connection"
        )


# =========================
# PROCESS VALID MESSAGE
# =========================

async def process_client_message(user, sender, msg):

    message_type = msg.get("type")

    if message_type == "MSG":

        # Member 3 handles storage, deduplication,
        # sequence numbers and message forwarding.

        response = await handle_incoming(msg, user)

        await sender.send(response)

    elif message_type == "SYNC":

        # Retrieve messages missed while offline.

        messages = await handle_sync(
            user,
            msg.get("last", {})
        )

        for message in messages:

            await sender.send(message)


# =========================
# WEBSOCKET ENDPOINT
# =========================

@router.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket):

    token = websocket.query_params.get("token")

    user = verify_token(token) if token else None

    # Reject invalid authentication.

    if user is None:

        await websocket.accept()

        await websocket.send_json(
            make_error("Invalid token", None)
        )

        await websocket.close(code=1008)

        return

    # If this user is already online (for example a phone back from
    # airplane mode whose old socket the server has not noticed is dead),
    # manager.connect() closes the old connection and keeps this one.

    await websocket.accept()

    sender = WebSocketSender(websocket)

    connected = False

    try:

        await manager.connect(user, sender, "A")

        connected = True

        metrics.record("connect", "A")

        # Send existing online users.

        for other in list(manager.online):

            if other != user:

                await sender.send({

                    "v": VERSION,

                    "type": "PRESENCE",

                    "user": other,

                    "online": True
                })

        # =========================
        # RECEIVE MESSAGES
        # =========================

        while True:

            raw = await websocket.receive_text()

            metrics.record(
                "message_in",
                "A",
                len(raw.encode("utf-8"))
            )

            try:

                msg = json.loads(raw)

            except (ValueError, TypeError):

                metrics.record("error", "A", 0)

                await sender.send(
                    make_error("bad JSON", None)
                )

                continue

            if not isinstance(msg, dict):

                await sender.send(
                    make_error(
                        "message must be a JSON object",
                        None
                    )
                )

                continue

            ref_id = msg.get("id")

            if not isinstance(ref_id, str):

                ref_id = None

            if (
                type(msg.get("v")) is not int
                or msg["v"] != VERSION
            ):

                await sender.send(
                    make_error(
                        "unsupported version",
                        ref_id
                    )
                )

                continue

            message_type = msg.get("type")

            # =========================
            # SYNCHRONIZATION
            # =========================

            if message_type == "SYNC":

                last = msg.get("last")

                if not isinstance(last, dict):

                    await sender.send(
                        make_error(
                            "invalid sync state",
                            None
                        )
                    )

                    continue

                await process_client_message(
                    user,
                    sender,
                    msg
                )

                continue

            # =========================
            # CHAT MESSAGE
            # =========================

            if message_type != "MSG":

                await sender.send(
                    make_error(
                        "unsupported message type",
                        ref_id
                    )
                )

                continue

            # Use the same validation as Protocol B.
            # Supports plaintext and encrypted bodies.

            validated_msg, reason = validate(raw)

            if reason is not None:

                metrics.record("error", "A", 0)

                await sender.send(
                    make_error(reason, ref_id)
                )

                continue

            await process_client_message(
                user,
                sender,
                validated_msg
            )

    except WebSocketDisconnect:

        pass

    except RuntimeError:

        # Starlette raises this when we read from a socket that the
        # manager already closed because the user connected again.

        if manager.online.get(user) is sender:

            raise

    finally:

        # An old socket must not disconnect a newer one.

        if manager.online.get(user) is sender:

            await manager.disconnect(user)

        if connected:

            metrics.record("disconnect", "A")
