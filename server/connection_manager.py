"""
connection_manager.py - who is online and how to reach them.

Both protocols (A: WebSocket, B: HTTP + SSE) register their connections here,
so a user on one protocol can message a user on the other.
"""

import asyncio


class ConnectionManager:

    def __init__(self):
        """
        Manage online users and route messages between them."""
        self.online = {}
        self.protocol = {}

    async def connect(self, user, sender, protocol):
        """
        Register a user and broadcast their online status.

        If the username is already online, the NEW connection wins and the
        old one is closed. A phone coming back from airplane mode reconnects
        before the server has noticed that its old socket is dead; rejecting
        the new connection would block it until the old one times out.
        """

        old_sender = self.online.pop(user, None)
        self.protocol.pop(user, None)

        if old_sender is not None and old_sender is not sender:
            await self._close_sender(old_sender)

        self.online[user] = sender
        self.protocol[user] = protocol

        # Notify everyone that this user is online
        await self.broadcast({
            "v": 1,
            "type": "PRESENCE",
            "user": user,
            "online": True
        })

    async def _close_sender(self, sender):
        """
        Ask a replaced connection to close. A dead socket may never answer,
        so wait at most one second and ignore any error: closing an old
        connection must never block or break the new one.
        """

        close = getattr(sender, "close", None)

        if close is None:
            return

        try:
            await asyncio.wait_for(close(), timeout=1)
        except Exception:
            pass

    async def send_to(self, user, msg):
        """
        Send a message to a specific user."""

        if user not in self.online:
            return False

        try:
            await self.online[user].send(msg)
            return True

        except Exception:
            await self.disconnect(user)
            return False

    async def route(self, msg):
        """
        Route a chat message to its intended recipient.
        Notify the sender if the recipient is offline.
        """

        recipient = msg["to"]
        sender = msg["from"]

        if recipient not in self.online:

            error_msg = {
                "v": 1,
                "type": "ERROR",
                "reason": "user offline",
                "ref_id": msg["id"]
            }

            await self.send_to(sender, error_msg)
            return False

        success = await self.send_to(recipient, msg)

        if not success:
            error_msg = {
                "v": 1,
                "type": "ERROR",
                "reason": "user offline",
                "ref_id": msg["id"]
            }

            await self.send_to(sender, error_msg)

        return success

    async def broadcast(self, msg, exclude=None):
        """
        Send a notification to all online users except an optional user.
        A failed connection must not interrupt other users.
        """

        users = list(self.online.keys())

        for user in users:
            if user == exclude:
                continue

            await self.send_to(user, msg)

    async def disconnect(self, user):
        """
        Remove a user from the online list and broadcast their offline status."""

        if user not in self.online:
            return

        del self.online[user]
        del self.protocol[user]

        await self.broadcast({
            "v": 1,
            "type": "PRESENCE",
            "user": user,
            "online": False
        })


# One shared instance used by both protocols
manager = ConnectionManager()
