"""storage.py - SQLite storage for chat messages (Member 3, task M3.1).

Why a database: messages survive a server restart, an offline phone can fetch
what it missed (sync), and history shows on any device.

Rules this file enforces:
  * id is the PRIMARY KEY, so the same message id can never be stored twice
    (this is the "no duplication" rule at the storage level).
  * seq counts 1, 2, 3 ... per conversation and is unique per conversation
    (UNIQUE index on (conv, seq)); it gives order and a point to sync from.
  * conv is the two usernames sorted and joined with "|", so "ahmed|sondos"
    is the same conversation in both directions.

Every function opens its own short connection (no shared connection, so no
"database is locked" surprises) and uses ? placeholders only, never f-strings,
which prevents SQL injection.
"""
import os
import sqlite3
import time
from contextlib import contextmanager

from server.protocol import VERSION

# Tests change this to a separate file (storage.DB_PATH = "test.db").
DB_PATH = os.environ.get("CHAT_DB", "chat.db")

SCHEMA = """
CREATE TABLE IF NOT EXISTS messages (
    id         TEXT PRIMARY KEY,
    conv       TEXT NOT NULL,
    seq        INTEGER NOT NULL,
    sender     TEXT NOT NULL,
    receiver   TEXT NOT NULL,
    body       TEXT NOT NULL,
    enc        INTEGER NOT NULL DEFAULT 0,
    nonce      TEXT,
    ts_client  INTEGER,
    ts_server  INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_messages_conv_seq
    ON messages (conv, seq);
"""


@contextmanager
def connect():
    """Open a connection, make sure the tables exist, commit on success.

    Other members (accounts: users and sessions tables) can use this too, so
    everything lives in one database file.
    """
    conn = sqlite3.connect(DB_PATH, timeout=10)
    conn.row_factory = sqlite3.Row
    try:
        conn.executescript(SCHEMA)
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def conv_id(user_a, user_b):
    """Name of the conversation between two users (same in both directions)."""
    return "|".join(sorted([user_a, user_b]))


def _row_to_dict(row):
    """Turn a database row into a plain dict (enc becomes True/False)."""
    if row is None:
        return None
    result = dict(row)
    result["enc"] = bool(result["enc"])
    return result


def to_wire(row):
    """Turn a stored row into the MSG dict that goes over the network."""
    msg = {
        "v": VERSION,
        "type": "MSG",
        "id": row["id"],
        "seq": row["seq"],
        "from": row["sender"],
        "to": row["receiver"],
        "body": row["body"],
        "ts": row["ts_client"],
        "ts_server": row["ts_server"],
    }
    if row["enc"]:
        msg["enc"] = True
        msg["nonce"] = row["nonce"]
    return msg


def _next_seq(conn, conv):
    """The next sequence number of a conversation, using an open connection."""
    row = conn.execute(
        "SELECT COALESCE(MAX(seq), 0) + 1 FROM messages WHERE conv = ?",
        (conv,),
    ).fetchone()
    return row[0]


def next_seq(conv):
    """The sequence number the next message of this conversation will get."""
    with connect() as conn:
        return _next_seq(conn, conv)


def get_message(msg_id):
    """The stored row for a message id, or None (used to resend an old ACK)."""
    with connect() as conn:
        row = conn.execute(
            "SELECT * FROM messages WHERE id = ?", (msg_id,)
        ).fetchone()
    return _row_to_dict(row)


def save_message(msg):
    """Store a message once. Returns (row, is_new).

    msg needs: id, from, to, body, ts. Optional: enc, nonce.
    If the id is already stored, nothing changes and we return the OLD row
    with is_new = False (the caller must not forward it again).
    For a new message the server assigns seq and ts_server here, inside one
    transaction, so two messages can never get the same seq.
    """
    conv = conv_id(msg["from"], msg["to"])
    with connect() as conn:
        conn.execute("BEGIN IMMEDIATE")  # lock: check + number + insert is atomic
        existing = conn.execute(
            "SELECT * FROM messages WHERE id = ?", (msg["id"],)
        ).fetchone()
        if existing is not None:
            return _row_to_dict(existing), False

        conn.execute(
            "INSERT INTO messages (id, conv, seq, sender, receiver, body, "
            "enc, nonce, ts_client, ts_server) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (
                msg["id"],
                conv,
                _next_seq(conn, conv),
                msg["from"],
                msg["to"],
                msg["body"],
                1 if msg.get("enc") else 0,
                msg.get("nonce"),
                msg.get("ts"),
                int(time.time() * 1000),
            ),
        )
        row = conn.execute(
            "SELECT * FROM messages WHERE id = ?", (msg["id"],)
        ).fetchone()
    return _row_to_dict(row), True


def get_after(conv, seq):
    """All messages of a conversation newer than seq, oldest first (for sync)."""
    with connect() as conn:
        rows = conn.execute(
            "SELECT * FROM messages WHERE conv = ? AND seq > ? ORDER BY seq",
            (conv, seq),
        ).fetchall()
    return [_row_to_dict(r) for r in rows]


def get_history(user_a, user_b, limit=100):
    """The last `limit` messages between two users, oldest first."""
    conv = conv_id(user_a, user_b)
    with connect() as conn:
        rows = conn.execute(
            "SELECT * FROM messages WHERE conv = ? ORDER BY seq DESC LIMIT ?",
            (conv, limit),
        ).fetchall()
    return [_row_to_dict(r) for r in reversed(rows)]


def get_peers(user):
    """Usernames this user has a conversation with (sent or received)."""
    with connect() as conn:
        rows = conn.execute(
            "SELECT DISTINCT CASE WHEN sender = ? THEN receiver ELSE sender END "
            "FROM messages WHERE sender = ? OR receiver = ?",
            (user, user, user),
        ).fetchall()
    return [r[0] for r in rows]