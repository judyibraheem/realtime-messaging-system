
const SSEClient = {
    username: null,
    source: null,
    onMessage: null,

    connect(username, onMessage) {
        this.close();
        this.username = username;
        this.onMessage = onMessage;

        this.source = new EventSource(
            "/api/stream?user=" + encodeURIComponent(username)
        );

        // The server names each event after the message type.
        ["MSG", "PRESENCE", "ERROR"].forEach(type => {
            this.source.addEventListener(type, event => {
                try {
                    this.onMessage(JSON.parse(event.data));
                } catch (err) {
                    console.error("Bad event from server:", event.data, err);
                }
            });
        });

        // ui.js replaces onopen/onerror to update the status text.
        this.source.onerror = () => {
            console.log("SSE connection interrupted (EventSource retries by itself)");
        };
    },

    async send(to, body) {
        const msg = Protocol.makeMsg(to, body);  // shared helper from protocol.js

        const response = await fetch("/api/messages", {
            method: "POST",
            headers: { "Content-Type": "application/json", "X-User": this.username },
            body: JSON.stringify(msg)
        });

        if (!response.ok) {
            throw new Error("Message failed: " + response.status);
        }
        return await response.json();  // { ok, id }
    },

    close() {
        if (this.source) {
            this.source.close();
            this.source = null;
        }
    },

    disconnect() { this.close(); }
};