
from fastapi import APIRouter, WebSocket, WebSocketDisconnect
from server.connection_manager import manager

router = APIRouter(tags=["WebSocket"])


class WebSocketSender:
    def __init__(self, websocket):
        self.websocket = websocket

    async def send(self, msg):
        await self.websocket.send_json(msg)


@router.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket):
    await websocket.accept()

    user = websocket.query_params.get("user")

    if not user:
        await websocket.close(code=1008, reason="Username required")
        return

    sender = WebSocketSender(websocket)

    await manager.connect(user, sender, "ws")
    # Tell this newly connected user who is already online.
    for online_user in list(manager.online.   keys()):
     if online_user != user:
        await sender.send({
            "v": 1,
            "type": "PRESENCE",
            "user": online_user,
            "online": True
        })

    try:
        while True:
            message = await websocket.receive_json()
            message["from"] = user
            await manager.route(message)

    except WebSocketDisconnect:
        print(f"{user} disconnected from WebSocket")

    finally:
        if manager.online.get(user) is sender:
            await manager.disconnect(user)
