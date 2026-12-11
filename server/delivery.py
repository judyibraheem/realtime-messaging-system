"""delivery.py - Server side of reliable delivery (Member 3, tasks M3.2 and M3.3).

Both protocols (A: WebSocket, B: HTTP + SSE) call the two functions below, so
the reliability rules live in exactly one place:

  handle_incoming(msg, user) -> ACK (or ERROR)
      1. the server decides who is sending (never trust "from" from a phone)
      2. store the message; the database refuses a second copy of the same id
      3. a copy we already have -> answer with the OLD ACK and forward nothing
         (this is the "no duplication" rule)
      4. a new message -> forward it if the receiver is online; if not, it
         simply waits in the database (this is the "no loss" rule)

  handle_sync(user, last) -> list of MSG
      Everything a phone missed, so it catches up after being offline.

Both functions are async: call them with `await`.
"""
import sqlite3

from server import storage
from server.connection_manager import manager
from server.metrics import metrics
from server.protocol import VERSION, make_error, valid_username


def make_ack(row):
    """The ACK for a stored message: 'your message id was stored as seq N'."""
    return {
        "v": VERSION,
        "type": "ACK",
        "id": row["id"],
        "seq": row["seq"],
        "ts_server": row["ts_server"],
    }


def log_message(row, is_new):
    """Print one line per message so the server log shows what it stores.

    For an encrypted chat the body printed here is ciphertext: this is how we
    show that the server never sees the plaintext.
    ascii() writes Arabic or emoji as \\u escapes, because a Windows terminal
    cannot always print them, and a log line must never stop a delivery.
    """
    kind = "encrypted" if row["enc"] else "plaintext"
    status = "new" if is_new else "resent copy, ignored"
    try:
        print(
            f"[MSG] {row['sender']} -> {row['receiver']} seq={row['seq']} "
            f"({kind}, {status}) body={ascii(row['body'][:60])}",
            flush=True,
        )
    except Exception:
        pass


async def handle_incoming(msg, user):
    """Store, number, acknowledge and forward one validated MSG.

    msg  - a MSG dict that already passed protocol.validate()
    user - the username of the logged-in connection that sent it

    Returns the ACK dict to send back to the sender. Returns an ERROR dict
    instead if the message could not be stored; the sender then gets no ACK
    and its client resends the same id after its timeout (so nothing is lost).
    """
    msg["from"] = user  # the server decides who is sending

    try:
        row, is_new = storage.save_message(msg)
    except sqlite3.Error:
        metrics.record("error", manager.protocol.get(user))
        return make_error("server error", msg.get("id"))

    # The id exists but belongs to someone else: do not treat it as a resend.
    if row["sender"] != user:
        metrics.record("error", manager.protocol.get(user))
        return make_error("duplicate id", msg["id"])

    ack = make_ack(row)
    log_message(row, is_new)
    if not is_new:
        return ack  # a resend: same ACK as before, nothing forwarded again

    # New message. send_to() returns False if the receiver is offline. That is
    # not an error any more: the message is stored and arrives through sync.
    await manager.send_to(row["receiver"], storage.to_wire(row))
    return ack


async def handle_sync(user, last):
    """Return every message this phone has not seen yet.

    last - what the phone sent in SYNC: its last seq per conversation, keyed
           by the other user's name, for example {"ahmed": 41}.
    A conversation the phone does not list (a new device) is returned in full.
    Messages come grouped by conversation, each group in seq order.
    Bad entries in `last` are ignored; this function never trusts its input.
    """
    wanted = {}
    if isinstance(last, dict):
        for peer, seq in last.items():
            if valid_username(peer) and type(seq) is int and seq >= 0:
                wanted[peer] = seq

    messages = []
    for peer in sorted(storage.get_peers(user)):
        conv = storage.conv_id(user, peer)
        for row in storage.get_after(conv, wanted.get(peer, 0)):
            messages.append(storage.to_wire(row))
    return messages


async def handle_history(user, peer):
    """Return all stored messages between the user and one contact."""

    if not valid_username(peer) or peer == user:
        return []

    conv = storage.conv_id(user, peer)

    # Retrieve the conversation from its beginning.
    rows = storage.get_after(conv, 0)

    return [storage.to_wire(row) for row in rows]



