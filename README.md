Real-Time Messaging System
WhatsApp, WE'RE COMING FOR YOU! :P
Project overview
- Client–server messaging application: multiple browser/phone clients connect to a Python FastAPI server on the same network.
- Two application-layer communication options are planned: Protocol A — WebSocket and Protocol B — HTTP POST + Server-Sent Events (SSE).
- Both protocols share versioned JSON message formats and a common connection manager, enabling eventual cross-protocol communication.
- Current status: Protocol B has been integrated and tested with the browser UI. Protocol A and final mixed-protocol validation remain pending.
Member 2 — HTTP POST + SSE (Protocol B)
- Server: server/sse_routes.py implements POST /api/messages (client-to-server sending) and GET /api/stream?user=<username> (server-to-client SSE stream).
- Client: client/js/sse_client.js uses fetch() for sending and EventSource for receiving MSG, PRESENCE, and ERROR events.
- Settings/UI: client/js/settings.js provides username/protocol settings helpers; client/js/ui.js integrates the HTTP/SSE option with the chat screen.
- Design: One asynchronous outgoing queue per SSE connection; the shared connection manager routes messages and broadcasts presence. Connection cleanup checks that the departing stream is still the active session.
- Tests performed: Two-way messaging; four concurrent browser tabs; no observed duplicate messages; presence updates on connect/disconnect; offline-recipient feedback; EventSource reconnection after server restart.
- Limit: Automatic stream reconnection does not itself recover messages missed while disconnected. WebSocket/SSE interoperability is pending Member 1's implementation.
Member 3 — Connection Manager and Metrics
- server/connection_manager.py tracks online users, their active senders, and their selected protocols.
- Shared routing forwards messages to recipients; presence events announce connections and disconnections. Offline-recipient attempts produce an error response/notification.
- server/metrics.py contains metrics-related implementation for message/byte counts, errors, and connection statistics. Verify endpoint registration and dashboard integration before claiming live metrics are available.
- The manager is shared infrastructure for Protocol A and Protocol B; cross-protocol behavior still needs integration testing.
Member 4 — Message Protocol and Chat Interface
- Protocol specification: docs/protocols.md defines version 1 JSON message types (HELLO, MSG, PRESENCE, ERROR).
- Validation/helpers: server/protocol.py, client/js/protocol.js, and tests/test_protocol.py provide message handling and protocol tests.
- Interface: client/index.html, client/css/styles.css, client/js/chat_view.js, and client/js/ui.js provide a responsive chat screen and separate conversation histories.
- Current integration: The interface supports real HTTP/SSE message exchange and online presence. WebSocket UI integration remains pending.
Run and test
1. Create/activate a Python virtual environment and install dependencies from requirements.txt (if present).
2. From the repository root, start the FastAPI application, for example: python -m uvicorn server.main:app --reload (confirm the entry point in your branch).
3. Open the server-served chat page (during M2 testing: http://127.0.0.1:8000/). Select HTTP/SSE, enter a username, and connect.
4. Open additional browser tabs with different usernames to test messaging and presence.
5. Run protocol unit tests: python -m unittest discover -s tests -p "test_protocol.py" -v.
Pending before final submission
- Implement and integrate Protocol A (WebSocket), then test A↔A, B↔B, and A↔B delivery.
- Verify shared offline-message synchronization, if implemented by the responsible team members.
- Confirm metrics endpoint/dashboard wiring; measure and compare the required performance metrics.
- Prepare the three-page, bullet-point PDF design document covering IP-stack decisions, additional features, and measured comparisons. The PDF may be exported from the final README if it fits the required format.

### System overview

- Phone and laptop browsers connect to a FastAPI server on the same Wi-Fi network.
- WebSocket uses one connection for sending and receiving. HTTP/SSE uses HTTP POST to send and a separate SSE stream to receive.
- Both transports share a connection manager, so a WebSocket user can chat with an HTTP/SSE user.

```mermaid
flowchart TD
    A[WebSocket browser] <-->|Chat messages| B[WebSocket route]
    C[HTTP/SSE browser] -->|Send via POST| D[HTTP and SSE routes]
    D -->|Receive via SSE| C
    B <--> E[Shared connection manager]
    D <--> E
```

### Network and link layers

- The laptop runs the FastAPI server. Phones connect over the same Wi-Fi network using the laptop's private IPv4 address, which the router normally assigns through DHCP.
- Uvicorn binds to `0.0.0.0` on TCP port `8000`, so the server accepts connections through the laptop's Wi-Fi interface. Phones use the specific LAN address shown in the terminal QR code.
- The `/health` endpoint returns `ok` to confirm that a phone can reach the server before testing messaging.
- The laptop firewall must allow incoming Python connections on the private network. If campus Wi-Fi blocks communication between devices, a phone hotspot provides a fallback.