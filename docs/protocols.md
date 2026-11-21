
#  Messaging Protocol Specification

## 1. Overview

This project implements a real-time client-server messaging system.

All application messages use JSON format.

The application supports two communication protocols:

- Protocol A: WebSocket
- Protocol B: HTTP POST + Server-Sent Events (SSE)

Both protocols use the same JSON message format.

Protocol version: 1

## 2. Message Types

| Type | Direction | Description |
|---|---|---|
| HELLO | Client to Server | Identifies a connecting user |
| MSG | Client and Server | Transfers chat messages |
| PRESENCE | Server to Client | Reports online/offline status |
| ERROR | Server to Client | Reports message errors |

## 3. Message Fields

| Field | Data Type | Description |
|---|---|---|
| v | Integer | Protocol version |
| type | String | Message type |
| username | String | Username during connection |
| id | String | Unique message identifier |
| from | String | Sender username |
| to | String | Recipient username |
| body | String | Message text |
| ts | Integer | Timestamp in milliseconds |
| user | String | User whose status changed |
| online | Boolean | Online or offline status |
| users | Array | List of online users |
| reason | String | Error description |
| ref_id | String | ID of the rejected message |

## 4. Message Formats

### 4.1 HELLO

Sent by the client when connecting to the server.

Required fields:
- v
- type
- username

Example:

```json
{
  "v": 1,
  "type": "HELLO",
  "username": "sara"
}
```

### 4.2 MSG

Used to send a chat message.

Required client fields:
- v
- type
- id
- to
- body
- ts

Example:

```json
{
  "v": 1,
  "type": "MSG",
  "id": "abc123",
  "to": "mona",
  "body": "Hello!",
  "ts": 1760520000000
}
```

The server sets the "from" field using the connected
user's identity.

Example forwarded message:

```json
{
  "v": 1,
  "type": "MSG",
  "id": "abc123",
  "from": "sara",
  "to": "mona",
  "body": "Hello!",
  "ts": 1760520000000
}
```

### 4.3 PRESENCE

Sent by the server when a user's online status changes.

Required fields:
- v
- type
- user
- online

Example:

```json
{
  "v": 1,
  "type": "PRESENCE",
  "user": "sara",
  "online": true
}
```

The server can also send the full list of online users.

Example:

```json
{
  "v": 1,
  "type": "PRESENCE",
  "users": ["sara", "mona"]
}
```

### 4.4 ERROR

Sent by the server when a message is rejected.

Required fields:
- v
- type
- reason
- ref_id

Example:

```json
{
  "v": 1,
  "type": "ERROR",
  "reason": "user offline",
  "ref_id": "abc123"
}
```

## 5. Validation Rules

All incoming messages must follow these rules:

1. The message must be valid JSON.
2. The message must be a JSON object.
3. The protocol version must be 1.
4. The message type must be supported.
5. All required fields must exist.
6. Fields must have the correct data types.
7. Usernames must contain 3 to 20 letters or digits.
8. Message bodies must contain 1 to 2000 characters.
9. Message IDs must be nonempty strings.
10. Timestamps must be integers.
11. The server must not trust a client-supplied "from" field.
12. Invalid messages must not crash the server.

## 6. Error Reasons

Possible errors include:

- bad JSON
- unknown type
- missing field
- invalid field type
- invalid username
- empty body
- body too long
- unsupported version
- user offline

## 7. Python Function Contracts

File: server/protocol.py

### validate(raw_text)

Purpose:
Parse and validate an incoming JSON message.

Returns:
- (msg, None) if valid
- (None, reason) if invalid

The function must not raise an exception for malformed input.

### make_msg(...)

Purpose:
Create a correctly formatted chat message.

### make_presence(...)

Purpose:
Create a presence notification.

### make_error(reason, ref_id)

Purpose:
Create an error message.

## 8. JavaScript Function Contracts

File: client/js/protocol.js

### Protocol.makeId()

Purpose:
Generate a unique message identifier.

### Protocol.makeMsg(to, body)

Purpose:
Create a chat message with:
- v
- type
- id
- to
- body
- ts

## 9. Implementation Notes

- Both communication protocols must use the same JSON format.
- Message validation is shared between Protocol A and Protocol B.
- The server determines the sender's username.
- The connection manager handles message delivery.
- Invalid messages must be rejected safely.
- The message format can be extended in later versions.

## 10. Details Requiring Team Agreement

Before final integration, confirm:

- Exact parameters for Python message builders.
- Username case sensitivity.
- Handling of duplicate usernames.
- Representation of ref_id when no message ID exists.
- The precise format of the online-users list.
- Handling of unexpected message types from clients.
