# Messaging protocol specification

Both application protocols carry the same JSON messages:

- **Protocol A:** JSON over one WebSocket (`/ws?token=...`). Each message is one text frame.
- **Protocol B:** HTTP POST to send (`/api/messages`) and Server-Sent Events to receive (`/api/stream?token=...`).

Protocol version: `1`. The server code for these rules is in `server/protocol.py` (`validate()`), and the browser code is in `client/js/protocol.js`.

## 1. Message types

| Type | Direction | Meaning |
|---|---|---|
| `MSG` | phone to server, server to phone | a chat message |
| `ACK` | server to sender | "your message was stored as number `seq`" |
| `SYNC` | phone to server (A only) | "send me what I missed" |
| `PRESENCE` | server to phones | a user came online or went offline |
| `ERROR` | server to phone | a message was rejected, and why |

## 2. Fields

| Field | Type | Meaning |
|---|---|---|
| `v` | integer | protocol version, always 1 |
| `type` | string | one of the types above |
| `id` | string | unique message id made by the phone; a resend keeps the same id |
| `from` | string | sender, set by the server from the login token, never trusted from the phone |
| `to` | string | receiver's username |
| `body` | string | the text (1 to 2000 characters), or Base64 ciphertext when `enc` is true |
| `ts` | integer | time the phone created the message, in milliseconds |
| `seq` | integer | number of the message inside its conversation (1, 2, 3...), set by the server |
| `ts_server` | integer | time the server stored the message, in milliseconds |
| `enc` | boolean | true when the body is encrypted |
| `nonce` | string | Base64 24-byte nonce, only when `enc` is true |
| `last` | object | in `SYNC`: the last `seq` the phone has for each contact, e.g. `{"nour": 41}` |
| `user`, `online` | string, boolean | in `PRESENCE`: who changed and whether they are online |
| `reason`, `ref_id` | string, string or null | in `ERROR`: what went wrong, and the `id` of the rejected message |

## 3. Examples

Phone sends:

```json
{"v": 1, "type": "MSG", "id": "k3f9a1", "to": "nour", "body": "Hello!", "ts": 1765400000000}
```

Server answers the sender:

```json
{"v": 1, "type": "ACK", "id": "k3f9a1", "seq": 42, "ts_server": 1765400000012}
```

Server forwards to the receiver:

```json
{"v": 1, "type": "MSG", "id": "k3f9a1", "seq": 42, "from": "sondos", "to": "nour",
 "body": "Hello!", "ts": 1765400000000, "ts_server": 1765400000012}
```

After reconnecting, a phone on protocol A sends:

```json
{"v": 1, "type": "SYNC", "last": {"sondos": 41}}
```

Rejected message:

```json
{"v": 1, "type": "ERROR", "reason": "body too long", "ref_id": "k3f9a1"}
```

## 4. Rules

1. Every message must be a JSON object with `v` = 1 and a known `type`.
2. A `MSG` needs `id`, `to`, `body` and `ts`. Usernames are 3 to 20 letters or digits.
3. The server ignores any `from` sent by a phone and uses the logged-in user.
4. The server stores a message **before** sending the `ACK`. No ACK means the phone resends the same `id` after 3 seconds.
5. A message whose `id` is already stored is not stored or forwarded again; the sender gets the same `ACK` (no duplicates).
6. `seq` counts 1, 2, 3 in each conversation, so the screen can sort messages and the phone knows what it missed.
7. On reconnect the server sends every message newer than the phone's `last` value. Protocol A asks with `SYNC`; protocol B puts the same map in the stream URL (`&sync=...`).
8. A bad message never crashes the server: it answers `ERROR` and keeps the connection open.

## 5. Protocol B details

- Send: `POST /api/messages` with header `Authorization: Bearer <token>` and the `MSG` as the body. The HTTP response is the `ACK` (or an `ERROR`).
- Receive: `GET /api/stream?token=...&sync=...` stays open (`text/event-stream`). Each event has `event: <type>`, `id: <seq>` and `data: <JSON>`. The server sends a keep-alive ping every 15 seconds.
- If the same user connects again, the old stream gets a `REPLACED` event and stops.

## 6. Error reasons

`bad JSON`, `message must be a JSON object`, `unsupported version`, `unknown type`, `unsupported message type`, `missing field: <name>`, `invalid message id`, `invalid recipient`, `invalid timestamp`, `empty body`, `body too long`, `encrypted body too long`, `invalid sync state`, `duplicate id`, `server error`, `Invalid token`, `Not connected`.
