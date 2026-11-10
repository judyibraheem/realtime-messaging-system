
"""
Automated tests for server/protocol.py
"""

import json
import unittest

from server.protocol import (
    validate,
    make_msg,
    make_presence,
    make_error,
)


class TestProtocol(unittest.TestCase):

    def check_message(self, message):
        """Convert a message to JSON and validate it."""
        return validate(json.dumps(message))

    def test_valid_hello(self):
        message = {
            "v": 1,
            "type": "HELLO",
            "username": "sara"
        }

        result, error = self.check_message(message)

        self.assertIsNone(error)
        self.assertEqual(result, message)

    def test_invalid_username(self):
        message = {
            "v": 1,
            "type": "HELLO",
            "username": "a"
        }

        result, error = self.check_message(message)

        self.assertIsNone(result)
        self.assertEqual(error, "invalid username")

    def test_missing_username(self):
        message = {
            "v": 1,
            "type": "HELLO"
        }

        result, error = self.check_message(message)

        self.assertIsNone(result)
        self.assertEqual(error, "missing field: username")

    def test_valid_chat_message(self):
        message = {
            "v": 1,
            "type": "MSG",
            "id": "abc123",
            "to": "mona",
            "body": "Hello!",
            "ts": 1760520000000
        }

        result, error = self.check_message(message)

        self.assertIsNone(error)
        self.assertEqual(result, message)

    def test_missing_recipient(self):
        message = {
            "v": 1,
            "type": "MSG",
            "id": "abc123",
            "body": "Hello!",
            "ts": 1760520000000
        }

        result, error = self.check_message(message)

        self.assertIsNone(result)
        self.assertEqual(error, "missing field: to")

    def test_empty_body(self):
        message = {
            "v": 1,
            "type": "MSG",
            "id": "abc123",
            "to": "mona",
            "body": "",
            "ts": 1760520000000
        }

        result, error = self.check_message(message)

        self.assertIsNone(result)
        self.assertEqual(error, "empty body")

    def test_body_too_long(self):
        message = {
            "v": 1,
            "type": "MSG",
            "id": "abc123",
            "to": "mona",
            "body": "A" * 2001,
            "ts": 1760520000000
        }

        result, error = self.check_message(message)

        self.assertIsNone(result)
        self.assertEqual(error, "body too long")

    def test_maximum_body_length(self):
        message = {
            "v": 1,
            "type": "MSG",
            "id": "abc123",
            "to": "mona",
            "body": "A" * 2000,
            "ts": 1760520000000
        }

        result, error = self.check_message(message)

        self.assertIsNone(error)
        self.assertIsNotNone(result)

    def test_invalid_timestamp(self):
        message = {
            "v": 1,
            "type": "MSG",
            "id": "abc123",
            "to": "mona",
            "body": "Hello!",
            "ts": "yesterday"
        }

        result, error = self.check_message(message)

        self.assertIsNone(result)
        self.assertEqual(error, "invalid timestamp")

    def test_bad_json(self):
        result, error = validate("{invalid json}")

        self.assertIsNone(result)
        self.assertEqual(error, "bad JSON")

    def test_unknown_type(self):
        message = {
            "v": 1,
            "type": "UNKNOWN"
        }

        result, error = self.check_message(message)

        self.assertIsNone(result)
        self.assertEqual(error, "unknown type")

    def test_unsupported_version(self):
        message = {
            "v": 2,
            "type": "HELLO",
            "username": "sara"
        }

        result, error = self.check_message(message)

        self.assertIsNone(result)
        self.assertEqual(error, "unsupported version")

    def test_server_removes_client_sender(self):
        message = {
            "v": 1,
            "type": "MSG",
            "id": "abc123",
            "from": "fakeuser",
            "to": "mona",
            "body": "Hello!",
            "ts": 1760520000000
        }

        result, error = self.check_message(message)

        self.assertIsNone(error)
        self.assertNotIn("from", result)

    def test_valid_presence(self):
        message = {
            "v": 1,
            "type": "PRESENCE",
            "user": "sara",
            "online": True
        }

        result, error = self.check_message(message)

        self.assertIsNone(error)
        self.assertEqual(result, message)

    def test_valid_presence_list(self):
        message = {
            "v": 1,
            "type": "PRESENCE",
            "users": ["sara", "mona"]
        }

        result, error = self.check_message(message)

        self.assertIsNone(error)
        self.assertEqual(result, message)

    def test_valid_error_message(self):
        message = {
            "v": 1,
            "type": "ERROR",
            "reason": "user offline",
            "ref_id": "abc123"
        }

        result, error = self.check_message(message)

        self.assertIsNone(error)
        self.assertEqual(result, message)

    def test_make_msg(self):
        message = make_msg(
            "abc123",
            "sara",
            "mona",
            "Hello!"
        )

        self.assertEqual(message["type"], "MSG")
        self.assertEqual(message["from"], "sara")
        self.assertEqual(message["to"], "mona")
        self.assertEqual(message["body"], "Hello!")
        self.assertIsInstance(message["ts"], int)

    def test_make_presence(self):
        message = make_presence("sara", True)

        self.assertEqual(message["type"], "PRESENCE")
        self.assertEqual(message["user"], "sara")
        self.assertTrue(message["online"])

    def test_make_error(self):
        message = make_error("user offline", "abc123")

        self.assertEqual(message["type"], "ERROR")
        self.assertEqual(message["reason"], "user offline")
        self.assertEqual(message["ref_id"], "abc123")


if __name__ == "__main__":
    unittest.main()
