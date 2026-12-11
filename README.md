# Real-Time Client–Server Messaging System (CSEN 503)

Four phones chat through one laptop server on the same Wi-Fi. The phones run a mobile-friendly web page; the server is Python (FastAPI). Features: two application-layer protocols, reliable delivery on top of TCP, accounts with a persistent database, and end-to-end encryption.

## 1. Overview and architecture

- **Network/link:** Wi-Fi and private IPs. **Transport:** TCP plus our own ACKs, sequence numbers and sync. **Application:** two protocols (A: WebSocket, B: HTTP POST + SSE) with one JSON message format.
- **Extra features:** (1) accounts + persistent database, with history on any device; (2) symmetric end-to-end encryption.
- Both protocols end in the same two server functions, so a phone on A can chat with a phone on B.

```
  PHONE (browser)                    LAPTOP (FastAPI server)
  ws_client.js   (A) --WebSocket-->  ws_routes.py  --+
  sse_client.js  (B) --POST + SSE->  sse_routes.py --+--> delivery.py --> storage.py (SQLite)
  crypto.js (encrypt/decrypt)        auth.py (tokens)    connection_manager.py, metrics.py
                                     /metrics --> dashboard.html (live numbers)
```

## 2. Network and link layers

- The laptop is the server. Phones join the same Wi-Fi and reach the laptop's private IPv4 address, normally given by the router through DHCP. Path: phone, Wi-Fi, router, laptop IP, TCP port 8000, server.
- The server binds to `0.0.0.0:8000`, so it accepts connections on the Wi-Fi interface and not only on localhost.
- At start-up `python -m server.main` finds the LAN address (a UDP socket "connected" towards 8.8.8.8 reveals the local IP; no packet is sent) and prints the URL and a **QR code**. Phones scan it instead of typing.
- `/health` returns `ok`, a quick check that a phone can reach the server.
- The firewall must allow Python on private networks. If campus Wi-Fi blocks device-to-device traffic, a phone hotspot is the fallback (`docs/setup.md` has the troubleshooting table).

## 3. Transport layer

**Why more than TCP:** TCP is reliable only while a connection lives. A message in flight when a phone's Wi-Fi drops is lost, so the application adds acknowledgements, numbering and sync.

**Client side (same rules for A and B):**
- Each message gets a unique id on the phone and waits in a *pending* list until the server sends `ACK {id, seq}`. The screen shows "sending" and then "sent".
- No ACK within 3 s, or no connection: resend the **same id** (and the same ciphertext). The server ignores the copy. This gives *no loss*.
- The phone stores the last `seq` it has seen per conversation. After a reconnect it sends `SYNC {last}` (A: a frame; B: the `sync` parameter of the stream URL) and then resends what is still pending. WebSocket reconnects every 3 s; `EventSource` reconnects by itself.
- The screen skips ids it already shows and orders messages by `seq`. This gives *no duplicates on screen*.

**Server side (`delivery.py`, `storage.py`):**
- **No duplicates:** `id` is the primary key. Check and insert happen in one `BEGIN IMMEDIATE` transaction. A resend returns the stored row and the same ACK and is not forwarded again.
- **Order:** `seq` counts 1, 2, 3 per conversation (conversation = the two usernames sorted). It is assigned in the same transaction as the insert, and a UNIQUE index on (conv, seq) rules out repeats.
- **No loss:** the server stores first, then replies `ACK`. If the database fails it sends an ERROR and no ACK, so the client keeps retrying.
- **Store-and-forward:** an online receiver gets the message at once; an offline receiver finds it in the database. This is not an error.
- **Sync:** `handle_sync` returns everything newer than the phone's last `seq` per conversation, in order. A conversation the phone does not list (a new device) is returned in full.
- **Closed sockets:** a failed send removes only that user. Cleanup runs in a `finally` block, and an old socket cannot remove a newer connection of the same user.
- **Tested:** 55 automated tests (dedup, order, offline sync, simultaneous messages, a database failure, a real restart, reconnect).

## 4. Application layer: two protocols

- **One message format** (JSON, version 1): `v`, `type`, `id`, `from` (set by the server from the login, never trusted from the phone), `to`, `body` (1–2000 characters, or ciphertext), `ts`, plus `seq` (set by the server), `enc` and `nonce` (encryption). Types: `MSG`, `ACK`, `SYNC`, `PRESENCE`, `ERROR`. Every message is checked by one `validate()`; a bad message gets an `ERROR` with a reason and the connection stays open.
- **Protocol A (custom design, JSON over WebSocket):** one persistent connection `/ws?token=...`. Messages and ACKs travel both ways on it.
- **Protocol B (HTTP + SSE):** each message is a separate `POST /api/messages` (header `Authorization: Bearer <token>`); the server answers with the ACK as the HTTP response. Incoming messages arrive on one long `GET /api/stream?token=...&sync=...` response (`text/event-stream`, event name = message type, `id:` = `seq`, ping every 15 s).

| | Protocol A: WebSocket | Protocol B: POST + SSE |
|---|---|---|
| Connection | one persistent two-way connection | one long download stream plus a new request per message |
| Direction | both ways on the same connection | receive: server to phone only; send: phone to server |
| Overhead per message | small frame header | full HTTP request headers on every POST |
| ACK / reconnect | ACK frame on the socket; client code reconnects | ACK is the HTTP response; browser reconnects by itself |

## 5. Extra features

### Accounts and persistent database
- **Register:** username 3–20 letters or digits, password at least 6 characters. A random 16-byte **salt** is added and the password is hashed with PBKDF2-HMAC-SHA256 (100,000 iterations). Only hash and salt are stored, never the password.
- **Login:** the hash is recomputed and compared with `hmac.compare_digest`. A wrong user and a wrong password give the same error. Success returns a random token (`secrets.token_hex`) saved in `sessions`; the token identifies every later connection.
- **Database:** one SQLite file (`chat.db`), all queries with `?` placeholders (no SQL injection).

| Table | Main columns |
|---|---|
| `users` | username (key), password_hash, salt, created_at |
| `sessions` | token (key), username, created_at |
| `messages` | id (key), conv, seq (unique with conv), sender, receiver, body, enc, nonce, ts_client, ts_server |

- **History on any device:** `GET /api/history/{peer}` and `GET /api/users` (every registered user, with an online flag). Messages live on the server, so a new device logs in and sees the whole conversation. After a server restart the data is still there and `seq` continues.

### End-to-end encryption
- Both phones type the same passphrase for a chat and switch the lock on. The key is the first 32 bytes of the SHA-512 hash of the passphrase (tweetnacl). Each message is encrypted with `secretbox` (XSalsa20-Poly1305) and a fresh random 24-byte nonce; body and nonce are sent as Base64 with `enc: true`.
- The server stores and forwards only ciphertext, so it cannot read locked messages (the `body` column in the database is unreadable). The server terminal prints one `[MSG]` line per message, so you can see that a locked message reaches the server as ciphertext. A wrong passphrase shows "Cannot decrypt" and never crashes.
- The phones download tweetnacl from a CDN, so they need internet access (for example a hotspot with mobile data) for the lock to work.
- Limit: a hashed passphrase is a simple shared key. Real apps use a key exchange.

## 6. Performance evaluation

**Method:** latency = round trip (send to ACK) measured on one device, divided by 2, because phone and laptop clocks differ. Raw results are CSV files in `bench/`.

**Scalability** (`bench/load.py`, 1 to 20 WebSocket clients, 50 messages each, 3 runs, laptop and server on one machine):

| Clients | Round trip (ms) | Latency (ms) | 95th percentile round trip (ms) | Messages per second |
|---|---|---|---|---|
| 1 | 46 | 23 | 107 | 25 |
| 5 | 120 | 60 | 235 | 42 |
| 10 | 222 | 111 | 463 | 49 |
| 20 | 293 | 147 | 500 | 69 |

- All 5,400 messages were acknowledged; none was lost. Each client waits for its ACK, so with more clients every message waits longer while total throughput rises slowly. One database save takes about 10.5 ms on this laptop, which limits throughput to roughly 95 messages per second.

**Protocol comparison, encryption comparison and distance** (3 runs of 100 messages each, measured with the Report Tests panel or the benchmark panel):

| Metric | Setting | Round trip (ms) | Bytes per message | Finding |
|---|---|---|---|---|
| A vs B (laptop only, no Wi-Fi) | WebSocket / POST + SSE | 0.79 / 12.67 | ~151.9 / 145.9 + HTTP headers | B was 11.9 ms slower: every POST is a new HTTP request with full headers, while A reuses one socket |
| Encrypted vs unencrypted | lock on / off | 130.98 / 123.00 | 212 / 130 | The nonce and ciphertext add 82 bytes; encrypting takes only 0.26 ms |
| Near vs far from the router (phone, Wi-Fi) | 1 m, 0 walls / 30 m, 2 walls | 17.64 / 19.66 | 130 / 130 | Far was only 2 ms slower on average, but its slowest message doubled (34 to 69 ms); no message was lost (`bench/near-far.csv`) |

## 7. How to run

1. `python -m venv .venv`, activate it, then `pip install -r requirements.txt`.
2. `python -m server.main` prints the URL and QR code. Open it on each phone, register an account, choose protocol A or B, and chat. Optional: switch on the lock with a shared passphrase.
3. Live server metrics (online users, connections per protocol, messages and bytes per second, errors), updated every second: `http://<laptop IP>:8000/dashboard.html`.
4. Tests: `python -m pytest tests/`. Load test: start the server, then `python bench/load.py`.
5. Measurements: in the chat, open Settings, then **Report Tests**. Each test (A vs B, encrypted vs unencrypted, scalability, near vs far) is one button and shows the result as a table; **Download CSV** saves the raw runs.
6. Design document (3-page PDF): `docs/Report.pdf`.
7. More: `docs/setup.md` (setup, troubleshooting, demo-day checklist) and `docs/protocols.md` (message formats).
