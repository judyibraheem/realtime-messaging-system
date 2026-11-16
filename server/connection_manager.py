
#self.online = {}
#self.protocol = {}


class ConnectionManager:

    def __init__(self):
        """
        Manage online users and route messages between them."""
        self.online = {}
        self.protocol = {}

    async def connect(self, user, sender, protocol):
        """
        Register a user and broadcast their online status.
        Replace an older connection if the username is already online.
        """

        if user in self.online:
            raise ValueError(f"Username '{user}' is already connected")

        self.online[user] = sender
        self.protocol[user] = protocol

        # Notify everyone that this user is online
        await self.broadcast({
            "v": 1,
            "type": "PRESENCE",
            "user": user,
            "online": True
        })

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
