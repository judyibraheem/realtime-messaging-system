# realtime-messaging-system
WhatsApp, WE'RE COMING FOR YOU! :P

## Member 4 - Protocol and Chat Interface

### Implemented Components

- `docs/protocols.md`: Shared message protocol specification.
- `server/protocol.py`: Python message validation and creation.
- `client/js/protocol.js`: JavaScript message creation helpers.
- `tests/test_protocol.py`: Automated Python protocol tests.
- `client/index.html`: Chat application structure.
- `client/css/styles.css`: Responsive interface styling.
- `client/js/chat_view.js`: Separate conversation histories.
- `client/js/ui.js`: Local interface interactions.

### Protocol

The application supports two communication methods:

- WebSocket
- HTTP POST with Server-Sent Events (SSE)

Both methods use JSON messages with protocol version 1.

The shared message types include:

- HELLO
- MSG
- PRESENCE
- ERROR

See `docs/protocols.md` for the complete message formats.

### Running Protocol Tests

From the project root, run:

```bash
python -m unittest discover -s tests -p "test_protocol.py" -v
```

### Testing the Local Chat Interface

1. Open `client/index.html` in a browser.
2. Enter a username and click Connect.
3. Enter a recipient username.
4. Type a message and click Send or press Enter.
5. Select another contact and send a different message.
6. Switch between contacts to verify separate histories.

### Current Limitations

The local interface demonstration does not yet
communicate with the Python server.

The following require integration:

- WebSocket message delivery
- HTTP POST / SSE message delivery
- Real online-user presence
- Offline message synchronization
- Server-side message history

### Integration Interfaces

The browser protocol helper provides:

- `Protocol.makeHello(username)`
- `Protocol.makeMsg(recipient, body)`
- `Protocol.encode(message)`
- `Protocol.decode(rawText)`
- `Protocol.validUsername(username)`
- `Protocol.validBody(body)`

The chat view provides:

- `ChatView.setCurrentUser(username)`
- `ChatView.open(contact)`
- `ChatView.addMessage(message)`
- `ChatView.showError(reason)`

Members 1 and 2 can use the protocol helpers
to create and encode outgoing messages.

Incoming MSG messages can be passed to
`ChatView.addMessage(message)`.

Error messages can be displayed using
`ChatView.showError(reason)`.

The networking code must be integrated with
the interface controller before real messaging works.
```


# Member 3 – Connection Manager and Metrics

- **ConnectionManager:** Maintains a shared record of online users and their active protocols (A or B), allowing both protocols to communicate through the same manager.
- **Connecting and disconnecting:** When a user connects or disconnects, the manager updates its records and broadcasts a PRESENCE message to notify other users.
- **Message routing:** The manager forwards messages to their intended recipients. If a recipient is offline or sending fails, it sends an ERROR message back to the sender.
- **Metrics tracking:** The Metrics class records messages, incoming and outgoing bytes, errors, connections, and disconnections separately for each protocol where applicable.
- **Live statistics:** The `/metrics` endpoint returns statistics such as online users, connections per protocol, messages per second, bytes per second, and server uptime. The dashboard fetches these values every second.

