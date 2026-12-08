"""test_storage.py - quick checks for server/storage.py (M3.1).

Run from the repo root:  python -m pytest tests/test_storage.py
Each test uses its own temporary database, never chat.db.
"""
import pytest

from server import storage


@pytest.fixture(autouse=True)
def temp_db(tmp_path, monkeypatch):
    """Point storage at a fresh database file for every test."""
    monkeypatch.setattr(storage, "DB_PATH", str(tmp_path / "test.db"))


def make(msg_id, sender="sondos", receiver="ahmed", body="hi"):
    """A message as handle_incoming will hand it to storage."""
    return {"id": msg_id, "from": sender, "to": receiver, "body": body, "ts": 1}


def test_conv_id_is_same_in_both_directions():
    assert storage.conv_id("sondos", "ahmed") == "ahmed|sondos"
    assert storage.conv_id("ahmed", "sondos") == "ahmed|sondos"


def test_new_message_gets_seq_and_is_new():
    row, is_new = storage.save_message(make("m1"))
    assert is_new is True
    assert row["seq"] == 1
    assert row["ts_server"] > 0


def test_same_id_twice_is_stored_once():
    first, new1 = storage.save_message(make("m1"))
    second, new2 = storage.save_message(make("m1", body="changed"))
    assert new1 is True and new2 is False
    assert second["seq"] == first["seq"]
    assert second["body"] == "hi"  # the old row, not the copy
    assert len(storage.get_history("sondos", "ahmed")) == 1


def test_seq_counts_per_conversation_in_both_directions():
    storage.save_message(make("m1"))
    storage.save_message(make("m2", sender="ahmed", receiver="sondos"))
    other, _ = storage.save_message(make("m3", receiver="omar"))
    third, _ = storage.save_message(make("m4"))
    assert third["seq"] == 3  # m1, m2, m4 share one conversation
    assert other["seq"] == 1  # a different conversation starts at 1


def test_get_after_returns_only_newer_messages_in_order():
    for i in range(1, 5):
        storage.save_message(make(f"m{i}"))
    rows = storage.get_after("ahmed|sondos", 2)
    assert [r["seq"] for r in rows] == [3, 4]


def test_get_history_limit_keeps_the_latest_oldest_first():
    for i in range(1, 6):
        storage.save_message(make(f"m{i}"))
    rows = storage.get_history("ahmed", "sondos", limit=3)
    assert [r["seq"] for r in rows] == [3, 4, 5]


def test_encrypted_fields_round_trip():
    msg = make("m1", body="ciphertext")
    msg["enc"] = True
    msg["nonce"] = "bm9uY2U="
    row, _ = storage.save_message(msg)
    assert row["enc"] is True
    wire = storage.to_wire(row)
    assert wire["enc"] is True and wire["nonce"] == "bm9uY2U="


def test_sql_injection_text_is_stored_as_plain_text():
    evil = "x'); DROP TABLE messages; --"
    storage.save_message(make("m1", body=evil))
    assert storage.get_history("sondos", "ahmed")[0]["body"] == evil


def test_data_survives_reopening_the_database():
    storage.save_message(make("m1"))
    # every function opens its own connection, so this is a fresh one
    assert storage.get_message("m1")["body"] == "hi"
    assert storage.next_seq("ahmed|sondos") == 2


def test_get_peers_lists_every_conversation_partner_once():
    storage.save_message(make("m1"))                                   # sondos -> ahmed
    storage.save_message(make("m2", sender="ahmed", receiver="sondos"))
    storage.save_message(make("m3", sender="omar", receiver="sondos"))
    storage.save_message(make("m4", sender="omar", receiver="ahmed"))
    assert sorted(storage.get_peers("sondos")) == ["ahmed", "omar"]
    assert storage.get_peers("nobody") == []