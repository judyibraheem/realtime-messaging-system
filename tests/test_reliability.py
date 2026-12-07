"""test_reliability.py - the reliability promises of the server (Member 3, M3.5).

Each test names one promise we make in the report and the demo:
  no duplication - the same message id is never stored or shown twice
  no loss        - a message for an offline phone waits and arrives by sync
  order          - seq counts 1, 2, 3 ... per conversation, never repeats
  persistence    - everything survives a server restart

Run from the repo root:  python -m pytest tests/test_reliability.py
Every test uses its own temporary test.db, never chat.db.
"""
import asyncio
import json
import os
import sqlite3
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from pathlib import Path

import pytest

from server import delivery, storage
from server.connection_manager import manager

ROOT = Path(__file__).resolve().parent.parent  # the repo root


class FakeConnection:
    """Stands in for a phone: stores everything the server sends to it."""

    def __init__(self):
        self.received = []

    async def send(self, msg):
        self.received.append(msg)


@pytest.fixture(autouse=True)
def clean_state(tmp_path, monkeypatch):
    """A separate test.db and an empty manager for every test."""
    monkeypatch.setattr(storage, "DB_PATH", str(tmp_path / "test.db"))
    monkeypatch.setattr(manager, "online", {})
    monkeypatch.setattr(manager, "protocol", {})


def msg(msg_id, to="ahmed", body="hi"):
    """A validated MSG as the protocol layer hands it over (no 'from' yet)."""
    return {"v": 1, "type": "MSG", "id": msg_id, "to": to, "body": body, "ts": 1}


def connect(user):
    """Put a fake phone online and return it."""
    phone = FakeConnection()
    manager.online[user] = phone
    manager.protocol[user] = "B"
    return phone


def count_rows():
    """How many rows the messages table really has (asked straight to SQLite)."""
    with closing(sqlite3.connect(storage.DB_PATH)) as conn:
        return conn.execute("SELECT COUNT(*) FROM messages").fetchone()[0]


# ---------------------------------------------------------------- no duplication


def test_same_id_sent_five_times_gives_one_row_and_one_forward():
    ahmed = connect("ahmed")
    acks = [asyncio.run(delivery.handle_incoming(msg("m1"), "sondos")) for _ in range(5)]
    assert all(ack == acks[0] for ack in acks)  # always the same ACK
    assert count_rows() == 1
    assert len(ahmed.received) == 1


def test_resends_arriving_at_the_same_moment_still_give_one_row():
    ahmed = connect("ahmed")

    async def burst():
        return await asyncio.gather(
            *[delivery.handle_incoming(msg("m1"), "sondos") for _ in range(10)]
        )

    acks = asyncio.run(burst())
    assert all(ack["seq"] == 1 for ack in acks)
    assert count_rows() == 1
    assert len(ahmed.received) == 1


# --------------------------------------------------------------------- no loss


def test_messages_for_an_offline_phone_arrive_in_order_through_sync():
    for i in range(1, 4):  # ahmed is offline
        ack = asyncio.run(delivery.handle_incoming(msg(f"m{i}"), "sondos"))
        assert ack["type"] == "ACK"

    missed = asyncio.run(delivery.handle_sync("ahmed", {}))
    assert [(m["id"], m["seq"]) for m in missed] == [("m1", 1), ("m2", 2), ("m3", 3)]

    # Syncing again after catching up returns nothing (no duplicates by sync).
    assert asyncio.run(delivery.handle_sync("ahmed", {"sondos": 3})) == []

    # One more message arrives later: only that one is returned.
    asyncio.run(delivery.handle_incoming(msg("m4"), "sondos"))
    newer = asyncio.run(delivery.handle_sync("ahmed", {"sondos": 3}))
    assert [m["id"] for m in newer] == ["m4"]


def test_a_receiver_that_dies_mid_delivery_still_gets_the_message_by_sync():
    class Dead:
        async def send(self, _msg):
            raise ConnectionError("phone vanished")

    manager.online["ahmed"] = Dead()
    manager.protocol["ahmed"] = "A"
    ack = asyncio.run(delivery.handle_incoming(msg("m1"), "sondos"))
    assert ack["type"] == "ACK"
    missed = asyncio.run(delivery.handle_sync("ahmed", {}))
    assert [m["id"] for m in missed] == ["m1"]


# ----------------------------------------------------------------------- order


def test_seq_counts_1_2_3_per_conversation_in_both_directions():
    connect("ahmed")
    connect("sondos")
    connect("omar")
    seqs = [
        asyncio.run(delivery.handle_incoming(msg("m1"), "sondos"))["seq"],
        asyncio.run(delivery.handle_incoming(msg("m2", to="sondos"), "ahmed"))["seq"],
        asyncio.run(delivery.handle_incoming(msg("m3"), "sondos"))["seq"],
    ]
    other = asyncio.run(delivery.handle_incoming(msg("m4", to="omar"), "sondos"))
    assert seqs == [1, 2, 3]
    assert other["seq"] == 1  # a different conversation counts on its own


def test_messages_arriving_together_get_unique_gap_free_seq_numbers():
    async def burst():
        jobs = []
        for i in range(50):
            sender, receiver = ("sondos", "ahmed") if i % 2 == 0 else ("ahmed", "sondos")
            jobs.append(delivery.handle_incoming(msg(f"m{i}", to=receiver), sender))
        return await asyncio.gather(*jobs)

    acks = asyncio.run(burst())
    assert sorted(ack["seq"] for ack in acks) == list(range(1, 51))


def test_threads_racing_on_the_database_never_share_a_seq():
    def writer(worker):
        for i in range(25):
            storage.save_message(
                {"id": f"w{worker}-{i}", "from": "sondos", "to": "ahmed",
                 "body": "x", "ts": 1}
            )

    with ThreadPoolExecutor(max_workers=8) as pool:
        list(pool.map(writer, range(8)))

    rows = storage.get_after("ahmed|sondos", 0)
    assert [row["seq"] for row in rows] == list(range(1, 201))  # 200 distinct, no gaps


# ----------------------------------------------------------------- persistence


def run_python(code, db_path):
    """Run code in a brand new Python process (like restarting the server)."""
    env = dict(os.environ, CHAT_DB=str(db_path))
    result = subprocess.run(
        [sys.executable, "-c", code],
        cwd=ROOT, env=env, check=True, capture_output=True, text=True,
    )
    return json.loads(result.stdout)


def test_messages_and_seq_survive_a_restart(tmp_path):
    db_path = tmp_path / "restart.db"

    first_run = """
import json
from server import storage
for i in range(1, 4):
    storage.save_message({"id": f"m{i}", "from": "sondos", "to": "ahmed", "body": f"text {i}", "ts": 1})
print(json.dumps("saved"))
"""
    run_python(first_run, db_path)  # process 1 ends here: the "server" is stopped

    second_run = """
import json
from server import storage
history = storage.get_history("sondos", "ahmed")
row, is_new = storage.save_message({"id": "m4", "from": "sondos", "to": "ahmed", "body": "after", "ts": 1})
old, old_is_new = storage.save_message({"id": "m1", "from": "sondos", "to": "ahmed", "body": "again", "ts": 1})
print(json.dumps({
    "bodies": [m["body"] for m in history],
    "new_seq": row["seq"], "new_is_new": is_new,
    "resend_seq": old["seq"], "resend_is_new": old_is_new,
}))
"""
    result = run_python(second_run, db_path)  # process 2 = the restarted server
    assert result["bodies"] == ["text 1", "text 2", "text 3"]  # nothing was lost
    assert result["new_seq"] == 4 and result["new_is_new"] is True  # seq continues
    assert result["resend_seq"] == 1 and result["resend_is_new"] is False  # still deduped
