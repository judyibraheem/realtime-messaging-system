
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

REPLACED_CLOSE_CODE = 4000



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



async def process_client_message(user, sender, msg):

    message_type = msg.get("type")

    if message_type == "MSG":


        response = await handle_incoming(msg, user)

        await sender.send(response)

    elif message_type == "SYNC":


        messages = await handle_sync(
            user,
            msg.get("last", {})
        )

        for message in messages:

            await sender.send(message)



@router.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket):

    token = websocket.query_params.get("token")

    user = verify_token(token) if token else None


    if user is None:

        await websocket.accept()

        await websocket.send_json(
            make_error("Invalid token", None)
        )

        await websocket.close(code=1008)

        return


    await websocket.accept()

    sender = WebSocketSender(websocket)

    connected = False

    try:

        await manager.connect(user, sender, "A")

        connected = True

        metrics.record("connect", "A")


        for other in list(manager.online):

            if other != user:

                await sender.send({

                    "v": VERSION,

                    "type": "PRESENCE",

                    "user": other,

                    "online": True
                })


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


            if message_type != "MSG":

                await sender.send(
                    make_error(
                        "unsupported message type",
                        ref_id
                    )
                )

                continue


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


        if manager.online.get(user) is sender:

            raise

    finally:


        if manager.online.get(user) is sender:

            await manager.disconnect(user)

        if connected:

            metrics.record("disconnect", "A")
