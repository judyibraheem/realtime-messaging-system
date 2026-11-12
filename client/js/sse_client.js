
const SSEClient = {
    username: null,
    source: null,
    onMessage: null,

    connect(username, onMessage) {
        // Close any previous connection.
        if (this.source) {
            this.source.close();
        }

        this.username = username;
        this.onMessage = onMessage;

        // Open a connection to receive events.
        this.source = new EventSource(
            "/api/stream?user=" +
            encodeURIComponent(username)
        );

        // Handle incoming events.
        ["MSG", "PRESENCE", "ERROR"].forEach(type => {
            this.source.addEventListener(type, event => {
                const msg = JSON.parse(event.data);
                this.onMessage(msg);
            });
        });

        this.source.onerror = () => {
            console.log("SSE connection interrupted");
            // EventSource reconnects automatically.
        };
    },

    async send(to, body) {
        const msg = {
            v: 1,
            type: "MSG",
            id: Math.random().toString(36).slice(2) +
                "-" + Date.now(),
            to: to,
            body: body,
            ts: Date.now()
        };

        const response = await fetch("/api/messages", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "X-User": this.username
            },
            body: JSON.stringify(msg)
        });

        if (!response.ok) {
            throw new Error(
                "Message failed: " + response.status
            );
        }

        return await response.json();
    },

    disconnect() {
        if (this.source) {
            this.source.close();
            this.source = null;
        }
    }
};
