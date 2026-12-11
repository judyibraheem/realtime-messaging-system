"""test_delivery.py - checks for server/delivery.py (M3.2 and M3.3).

Run from the repo root:  python -m pytest tests/test_delivery.py
Uses a temporary database and fake connections (objects with an async send()).
"""
import asyncio
import sqlite3

import pytest

from server import delivery, storage
from server.connection_manager import manager


class FakeConnection:
    """Stands in for a phone: stores everything the server sends to it."""

    def __init__(self):
        self.received = []

    async def send(self, msg):
        self.received.append(msg)


@pytest.fixture(autouse=True)
def clean_state(tmp_path, monkeypatch):
    """Fresh database and an empty manager for every test."""
    monkeypatch.setattr(storage, "DB_PATH", str(tmp_path / "test.db"))
    monkeypatch.setattr(manager, "online", {})
    monkeypatch.setattr(manager, "protocol", {})


def run(coro):
    return asyncio.run(coro)


def msg(msg_id, to="ahmed", body="hi"):
    """A validated MSG as the protocol layer hands it over (no 'from' yet)."""
    return {"v": 1, "type": "MSG", "id": msg_id, "to": to, "body": body, "ts": 1}


def connect(user):
    """Put a fake phone online and return it."""
    phone = FakeConnection()
    manager.online[user] = phone
    manager.protocol[user] = "B"
    return phone


def test_new_message_is_acked_stored_and_forwarded():
    ahmed = connect("ahmed")
    ack = run(delivery.handle_incoming(msg("m1"), "sondos"))
    assert ack["type"] == "ACK" and ack["id"] == "m1" and ack["seq"] == 1
    assert len(ahmed.received) == 1
    forwarded = ahmed.received[0]
    assert forwarded["from"] == "sondos" and forwarded["seq"] == 1
    assert storage.get_message("m1") is not None


def test_server_sets_sender_from_the_login_not_the_message():
    connect("ahmed")
    cheating = msg("m1")
    cheating["from"] = "someone_else"
    run(delivery.handle_incoming(cheating, "sondos"))
    assert storage.get_message("m1")["sender"] == "sondos"


def test_resend_of_same_id_gives_same_ack_and_no_second_forward():
    ahmed = connect("ahmed")
    first = run(delivery.handle_incoming(msg("m1"), "sondos"))
    second = run(delivery.handle_incoming(msg("m1"), "sondos"))
    assert second == first
    assert len(ahmed.received) == 1  # forwarded once only
    assert len(storage.get_history("sondos", "ahmed")) == 1


def test_offline_receiver_message_waits_and_is_not_an_error():
    sondos = connect("sondos")
    ack = run(delivery.handle_incoming(msg("m1"), "sondos"))
    assert ack["type"] == "ACK"
    assert sondos.received == []  # no "user offline" error back to the sender
    missed = run(delivery.handle_sync("ahmed", {}))
    assert [m["id"] for m in missed] == ["m1"]


def test_id_used_by_another_user_is_rejected():
    ahmed = connect("ahmed")
    run(delivery.handle_incoming(msg("m1"), "sondos"))
    reply = run(delivery.handle_incoming(msg("m1", to="sondos"), "omar"))
    assert reply["type"] == "ERROR" and reply["reason"] == "duplicate id"
    assert len(ahmed.received) == 1


def test_database_failure_gives_error_and_no_forward(monkeypatch):
    ahmed = connect("ahmed")

    def broken(_msg):
        raise sqlite3.OperationalError("disk full")

    monkeypatch.setattr(storage, "save_message", broken)
    reply = run(delivery.handle_incoming(msg("m1"), "sondos"))
    assert reply["type"] == "ERROR" and reply["ref_id"] == "m1"
    assert ahmed.received == []


def test_a_dead_receiver_does_not_break_the_sender():
    class Dead:
        async def send(self, _msg):
            raise ConnectionError("gone")

    manager.online["ahmed"] = Dead()
    manager.protocol["ahmed"] = "A"
    ack = run(delivery.handle_incoming(msg("m1"), "sondos"))
    assert ack["type"] == "ACK"  # stored anyway, ahmed gets it through sync


def test_arabic_text_is_delivered_even_if_the_terminal_cannot_print_it(monkeypatch, capsys):
    """The [MSG] log line must never stop a delivery (a Windows terminal is cp1252)."""
    import io
    import sys
    narrow = io.TextIOWrapper(io.BytesIO(), encoding="cp1252")
    monkeypatch.setattr(sys, "stdout", narrow)
    ahmed = FakeConnection()
    manager.online["ahmed"] = ahmed
    ack = run(delivery.handle_incoming(msg("ar1", body="مرحبا \"hi\" {|}"), "sondos"))
    assert ack["type"] == "ACK"
    assert ahmed.received[0]["body"] == "مرحبا \"hi\" {|}"


def test_sync_returns_only_newer_messages_in_seq_order():
    for i in range(1, 5):
        run(delivery.handle_incoming(msg(f"m{i}"), "sondos"))
    missed = run(delivery.handle_sync("ahmed", {"sondos": 2}))
    assert [m["seq"] for m in missed] == [3, 4]


def test_sync_for_a_new_device_returns_the_full_conversation():
    run(delivery.handle_incoming(msg("m1"), "sondos"))
    run(delivery.handle_incoming(msg("m2", to="sondos"), "ahmed"))
    run(delivery.handle_incoming(msg("m3", to="omar"), "sondos"))
    everything = run(delivery.handle_sync("sondos", {}))
    assert sorted(m["id"] for m in everything) == ["m1", "m2", "m3"]


def test_sync_ignores_garbage_input():
    run(delivery.handle_incoming(msg("m1"), "sondos"))
    for bad in (None, [], "text", {"a": 1}, {"sondos": "5"}, {"sondos": -3}, {1: 2}):
        result = run(delivery.handle_sync("ahmed", bad))
        assert [m["id"] for m in result] == ["m1"]  # treated as "nothing seen"
