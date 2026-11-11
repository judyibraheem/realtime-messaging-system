# realtime-messaging-system
WhatsApp, WE'RE COMING FOR YOU! :P



# Member 3 – Connection Manager and Metrics

- **ConnectionManager:** Maintains a shared record of online users and their active protocols (A or B), allowing both protocols to communicate through the same manager.
- **Connecting and disconnecting:** When a user connects or disconnects, the manager updates its records and broadcasts a PRESENCE message to notify other users.
- **Message routing:** The manager forwards messages to their intended recipients. If a recipient is offline or sending fails, it sends an ERROR message back to the sender.
- **Metrics tracking:** The Metrics class records messages, incoming and outgoing bytes, errors, connections, and disconnections separately for each protocol where applicable.
- **Live statistics:** The `/metrics` endpoint returns statistics such as online users, connections per protocol, messages per second, bytes per second, and server uptime. The dashboard fetches these values every second.