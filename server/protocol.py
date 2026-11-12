
"""
Message creation and validation for both application protocols.
"""

import json
import re
import time


VERSION = 1
MAX_BODY_LENGTH = 2000
USERNAME_PATTERN = re.compile(r"^[A-Za-z0-9]{3,20}$")


def valid_username(username):
    """Check whether a username follows the agreed format."""
    return (
        isinstance(username, str)
        and USERNAME_PATTERN.fullmatch(username) is not None
    )


def make_msg(message_id, sender, recipient, body, timestamp=None):
    """Build a chat message to be forwarded by the server."""
    if timestamp is None:
        timestamp = int(time.time() * 1000)

    return {
        "v": VERSION,
        "type": "MSG",
        "id": message_id,
        "from": sender,
        "to": recipient,
        "body": body,
        "ts": timestamp,
    }


def make_presence(user=None, online=None, users=None):
    """Build a single-user or full-list presence notification."""
    message = {"v": VERSION, "type": "PRESENCE"}

    if users is not None:
        message["users"] = users
    else:
        message["user"] = user
        message["online"] = online

    return message


def make_error(reason, ref_id=None):
    """Build an error response."""
    return {
        "v": VERSION,
        "type": "ERROR",
        "reason": reason,
        "ref_id": ref_id,
    }


def validate(raw_text):
    """
    Validate an incoming JSON message.

    Returns:
        (message, None) when valid.
        (None, reason) when invalid.

    Malformed input must not crash the server.
    """

    # Step 1: Decode JSON safely.
    try:
        message = json.loads(raw_text)
    except (ValueError, TypeError):
        return None, "bad JSON"

    # Step 2: Require a JSON object.
    if not isinstance(message, dict):
        return None, "message must be a JSON object"

    # Step 3: Check protocol version.
    if type(message.get("v")) is not int or message["v"] != VERSION:
        return None, "unsupported version"

    # Step 4: Check message type.
    message_type = message.get("type")

    if message_type not in ("HELLO", "MSG", "PRESENCE", "ERROR"):
        return None, "unknown type"

    # Step 5: Validate HELLO.
    if message_type == "HELLO":
        if "username" not in message:
            return None, "missing field: username"

        if not valid_username(message["username"]):
            return None, "invalid username"

    # Step 6: Validate MSG.
    elif message_type == "MSG":
        required_fields = ("id", "to", "body", "ts")

        for field in required_fields:
            if field not in message:
                return None, f"missing field: {field}"

        if not isinstance(message["id"], str) or not message["id"]:
            return None, "invalid message id"

        if not valid_username(message["to"]):
            return None, "invalid recipient"

        if not isinstance(message["body"], str):
            return None, "invalid field type: body"

        if len(message["body"]) == 0:
            return None, "empty body"

        if len(message["body"]) > MAX_BODY_LENGTH:
            return None, "body too long"

        if type(message["ts"]) is not int:
            return None, "invalid timestamp"

        # The server must determine the sender itself.
        message.pop("from", None)

    # Step 7: Validate PRESENCE.
    elif message_type == "PRESENCE":
        if "users" in message:
            users = message["users"]

            if not isinstance(users, list):
                return None, "invalid users list"

            if not all(valid_username(user) for user in users):
                return None, "invalid users list"

        else:
            if "user" not in message or "online" not in message:
                return None, "missing presence field"

            if not valid_username(message["user"]):
                return None, "invalid username"

            if type(message["online"]) is not bool:
                return None, "invalid online status"

    # Step 8: Validate ERROR.
    elif message_type == "ERROR":
        if "reason" not in message or "ref_id" not in message:
            return None, "missing error field"

        if not isinstance(message["reason"], str) or not message["reason"]:
            return None, "invalid error reason"

        if message["ref_id"] is not None and not isinstance(
            message["ref_id"], str
        ):
            return None, "invalid ref_id"

    return message, None
