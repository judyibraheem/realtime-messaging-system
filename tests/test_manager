
import pytest
from server.connection_manager import ConnectionManager


class FakeSender:

    def __init__(self, should_fail=False):
        self.messages = []
        self.should_fail = should_fail

    async def send(self, msg):
        if self.should_fail:
            raise Exception("Connection failed")

        self.messages.append(msg)


@pytest.mark.asyncio
async def test_route_message():

    manager = ConnectionManager()

    ahmed = FakeSender()
    sara = FakeSender()

    await manager.connect("Ahmed", ahmed, "A")
    await manager.connect("Sara", sara, "B")

    ahmed.messages.clear()
    sara.messages.clear()

    msg = {
        "id": "1",
        "from": "Ahmed",
        "to": "Sara",
        "body": "Hello!"
    }

    result = await manager.route(msg)

    assert result == True
    assert msg in sara.messages
    assert ahmed.messages == []


@pytest.mark.asyncio
async def test_offline_error():

    manager = ConnectionManager()

    ahmed = FakeSender()

    await manager.connect("Ahmed", ahmed, "A")
    ahmed.messages.clear()

    msg = {
        "id": "2",
        "from": "Ahmed",
        "to": "Sara",
        "body": "Hello!"
    }

    result = await manager.route(msg)

    assert result == False
    assert len(ahmed.messages) == 1
    assert ahmed.messages[0]["type"] == "ERROR"
    assert ahmed.messages[0]["reason"] == "user offline"
    assert ahmed.messages[0]["ref_id"] == "2"


@pytest.mark.asyncio
async def test_presence_broadcast():

    manager = ConnectionManager()

    ahmed = FakeSender()
    sara = FakeSender()

    await manager.connect("Ahmed", ahmed, "A")
    ahmed.messages.clear()

    await manager.connect("Sara", sara, "B")

    assert {
        "v": 1,
        "type": "PRESENCE",
        "user": "Sara",
        "online": True
    } in ahmed.messages

    ahmed.messages.clear()

    await manager.disconnect("Sara")

    assert {
        "v": 1,
        "type": "PRESENCE",
        "user": "Sara",
        "online": False
    } in ahmed.messages


@pytest.mark.asyncio
async def test_failing_sender_isolated():

    manager = ConnectionManager()

    ahmed = FakeSender()
    sara = FakeSender()

    await manager.connect("Ahmed", ahmed, "A")
    await manager.connect("Sara", sara, "B")

    ahmed.messages.clear()
    sara.messages.clear()

    ahmed.should_fail = True

    msg = {
        "type": "PRESENCE",
        "user": "Mariam",
        "online": True
    }

    await manager.broadcast(msg)

    assert "Ahmed" not in manager.online
    assert "Sara" in manager.online
    assert msg in sara.messages