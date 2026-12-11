
"""
Message creation and validation for both application protocols.

Supports:
- Plaintext messages
- Encrypted messages
- HELLO
- PRESENCE
- ERROR
"""

import json
import re
import time
import base64
import binascii


VERSION = 1

MAX_BODY_LENGTH = 2000

# Maximum encrypted size for 2000 Unicode code points.
# 8000 UTF-8 bytes + 16 secretbox authentication bytes,
# followed by Base64 encoding.

MAX_ENCRYPTED_BODY_LENGTH = 10688

MAX_ENCRYPTED_BYTES = 8016

USERNAME_PATTERN = re.compile(r"^[A-Za-z0-9]{3,20}$")


# =========================
# VALIDATE USERNAME
# =========================

def valid_username(username):

    """Check whether a username follows the agreed format."""

    return (
        isinstance(username, str)
        and USERNAME_PATTERN.fullmatch(username) is not None
    )


# =========================
# CREATE MESSAGE
# =========================

def make_msg(
    message_id,
    sender,
    recipient,
    body,
    timestamp=None,
    enc=False,
    nonce=None
):

    """Build a chat message to be forwarded by the server."""

    if timestamp is None:

        timestamp = int(time.time() * 1000)

    message = {

        "v": VERSION,

        "type": "MSG",

        "id": message_id,

        "from": sender,

        "to": recipient,

        "body": body,

        "ts": timestamp,
    }

    if enc:

        message["enc"] = True

        message["nonce"] = nonce

    return message


# =========================
# CREATE PRESENCE MESSAGE
# =========================

def make_presence(user=None, online=None, users=None):

    """Build a single-user or full-list presence notification."""

    message = {

        "v": VERSION,

        "type": "PRESENCE"
    }

    if users is not None:

        message["users"] = users

    else:

        message["user"] = user

        message["online"] = online

    return message


# =========================
# CREATE ERROR MESSAGE
# =========================

def make_error(reason, ref_id=None):

    """Build an error response."""

    return {

        "v": VERSION,

        "type": "ERROR",

        "reason": reason,

        "ref_id": ref_id,
    }


# =========================
# VALIDATE MESSAGE BODY
# =========================

def validate_body(message):

    """
    Validate plaintext or encrypted message bodies.

    The server validates the ciphertext format without
    decrypting the message or knowing the passphrase.
    """

    body = message.get("body")

    if not isinstance(body, str):

        return "invalid field type: body"

    if len(body) == 0:

        return "empty body"

    enc = message.get("enc", False)

    if type(enc) is not bool:

        return "invalid encryption flag"

    # Normal plaintext message.

    if not enc:

        if len(body) > MAX_BODY_LENGTH:

            return "body too long"

        if message.get("nonce") is not None:

            return "unexpected encryption nonce"

        return None

    # Encrypted message.

    if len(body) > MAX_ENCRYPTED_BODY_LENGTH:

        return "encrypted body too long"

    nonce = message.get("nonce")

    if not isinstance(nonce, str):

        return "missing encryption nonce"

    # A 24-byte nonce becomes 32 Base64 characters.

    if len(nonce) != 32:

        return "invalid nonce length"

    try:

        nonce_bytes = base64.b64decode(
            nonce,
            validate=True
        )

        encrypted_bytes = base64.b64decode(
            body,
            validate=True
        )

        if len(nonce_bytes) != 24:

            return "invalid nonce length"

        # Secretbox includes 16 authentication bytes.
        # Require at least one byte of encrypted content.

        if len(encrypted_bytes) <= 16:

            return "invalid ciphertext"

        if len(encrypted_bytes) > MAX_ENCRYPTED_BYTES:

            return "encrypted body too long"

    except (ValueError, binascii.Error):

        return "invalid encrypted message"

    return None


# =========================
# VALIDATE INCOMING MESSAGE
# =========================

def validate(raw_text):

    """
    Validate an incoming JSON message.

    Returns:
        (message, None) when valid.
        (None, reason) when invalid.

    Malformed input must not crash the server.
    """

    # STEP 1: Decode JSON safely.

    try:

        message = json.loads(raw_text)

    except (ValueError, TypeError):

        return None, "bad JSON"

    # STEP 2: Require a JSON object.

    if not isinstance(message, dict):

        return None, "message must be a JSON object"

    # STEP 3: Check protocol version.

    if (
        type(message.get("v")) is not int
        or message["v"] != VERSION
    ):

        return None, "unsupported version"

    # STEP 4: Check message type.

    message_type = message.get("type")

    if message_type not in (
        "HELLO",
        "MSG",
        "PRESENCE",
        "ERROR"
    ):

        return None, "unknown type"

    # =========================
    # STEP 5: VALIDATE HELLO
    # =========================

    if message_type == "HELLO":

        if "username" not in message:

            return None, "missing field: username"

        if not valid_username(message["username"]):

            return None, "invalid username"

    # =========================
    # STEP 6: VALIDATE MSG
    # =========================

    elif message_type == "MSG":

        required_fields = (
            "id",
            "to",
            "body",
            "ts"
        )

        for field in required_fields:

            if field not in message:

                return None, f"missing field: {field}"

        if (
            not isinstance(message["id"], str)
            or not message["id"]
        ):

            return None, "invalid message id"

        if not valid_username(message["to"]):

            return None, "invalid recipient"

        # M1.5 / M1.6:
        # Validate plaintext or encrypted body.

        reason = validate_body(message)

        if reason is not None:

            return None, reason

        if type(message["ts"]) is not int:

            return None, "invalid timestamp"

        # Sender identity must come from authentication.

        message.pop("from", None)

    # =========================
    # STEP 7: VALIDATE PRESENCE
    # =========================

    elif message_type == "PRESENCE":

        if "users" in message:

            users = message["users"]

            if not isinstance(users, list):

                return None, "invalid users list"

            if not all(
                valid_username(user)
                for user in users
            ):

                return None, "invalid users list"

        else:

            if (
                "user" not in message
                or "online" not in message
            ):

                return None, "missing presence field"

            if not valid_username(message["user"]):

                return None, "invalid username"

            if type(message["online"]) is not bool:

                return None, "invalid online status"

    # =========================
    # STEP 8: VALIDATE ERROR
    # =========================

    elif message_type == "ERROR":

        if (
            "reason" not in message
            or "ref_id" not in message
        ):

            return None, "missing error field"

        if (
            not isinstance(message["reason"], str)
            or not message["reason"]
        ):

            return None, "invalid error reason"

        if (
            message["ref_id"] is not None
            and not isinstance(message["ref_id"], str)
        ):

            return None, "invalid ref_id"

    return message, None
