"""
test_reconnect.py - a user who connects again replaces their old connection.

Why: a phone coming back from airplane mode reconnects before the server has
noticed its old socket is dead. The new connection must win at once, or the
phone cannot get its missed messages until the old socket times out.

These tests use asyncio.run(), so they need no pytest plugin.
"""

import asyncio

from server.connection_manager import ConnectionManager


class FakeSender:
    """Stores what it receives and remembers whether it was closed."""

    def __init__(self):
        self.messages = []
        self.closed = False

    async def send(self, msg):
        self.messages.append(msg)

    async def close(self):
        self.closed = True


class HangingSender(FakeSender):
    """A dead socket: close() never finishes."""

    async def close(self):
        await asyncio.sleep(3600)


def test_new_connection_replaces_old():
    async def scenario():
        manager = ConnectionManager()
        old, new = FakeSender(), FakeSender()

        await manager.connect("sondos", old, "A")
        await manager.connect("sondos", new, "B")

        assert manager.online["sondos"] is new
        assert manager.protocol["sondos"] == "B"
        assert old.closed

    asyncio.run(scenario())


def test_messages_go_to_new_connection_only():
    async def scenario():
        manager = ConnectionManager()
        old, new = FakeSender(), FakeSender()

        await manager.connect("sondos", old, "A")
        await manager.connect("sondos", new, "A")
        old.messages.clear()
        new.messages.clear()

        await manager.send_to("sondos", {"type": "MSG", "id": "x1"})

        assert new.messages == [{"type": "MSG", "id": "x1"}]
        assert old.messages == []

    asyncio.run(scenario())


def test_dead_old_connection_does_not_block():
    async def scenario():
        manager = ConnectionManager()
        new = FakeSender()

        await manager.connect("sondos", HangingSender(), "A")
        # Must return within about 1 second even though close() hangs.
        await asyncio.wait_for(manager.connect("sondos", new, "A"), 3)

        assert manager.online["sondos"] is new

    asyncio.run(scenario())


def test_other_users_see_no_offline_flicker():
    async def scenario():
        manager = ConnectionManager()
        nour = FakeSender()

        await manager.connect("nour", nour, "A")
        await manager.connect("sondos", FakeSender(), "A")
        nour.messages.clear()

        await manager.connect("sondos", FakeSender(), "B")

        offline = [
            m for m in nour.messages
            if m.get("type") == "PRESENCE" and m.get("online") is False
        ]
        assert offline == []

    asyncio.run(scenario())

