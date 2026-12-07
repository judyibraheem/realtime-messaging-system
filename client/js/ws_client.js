
const WSClient = {
    username: null,
    socket: null,
    onMessage: null,
    pendingAcks: {},

    connect(token, onMessage) {
        if (this.socket) {
            this.disconnect();
        }

        this.username = token;
        this.onMessage = onMessage;

        const scheme =
            location.protocol === "https:" ? "wss:" : "ws:";

        const url =
            `${scheme}//${location.host}/ws?token=${encodeURIComponent(token)}`;

        this.socket = new WebSocket(url);

        this.socket.onmessage = event => {
            const message = JSON.parse(event.data);

            // Handle benchmark acknowledgments
            if (message.type === "ACK" && this.pendingAcks[message.id]) {
                this.pendingAcks[message.id](message);
                delete this.pendingAcks[message.id];
            }

            this.onMessage(message);
        };
    },

    send(to, body) {
        if (!this.socket ||
            this.socket.readyState !== WebSocket.OPEN) {
            throw new Error("WebSocket is not connected.");
        }

        const message = {
            v: 1,
            type: "MSG",
            id: Math.random().toString(36).slice(2) + "-" + Date.now(),
            to: to,
            body: body,
            ts: Date.now()
        };

        this.socket.send(JSON.stringify(message));

        return message;
    },

    sendBenchmark(to, body) {
        if (!this.socket ||
            this.socket.readyState !== WebSocket.OPEN) {
            throw new Error("WebSocket is not connected.");
        }

        const message = {
            v: 1,
            type: "MSG",
            id: crypto.randomUUID(),
            to: to,
            body: body,
            ts: Date.now(),
            benchmark: true
        };

        return new Promise((resolve, reject) => {
            const startTime = performance.now();

            this.pendingAcks[message.id] = ack => {
                 resolve({
                  ack: ack,
                 message: message,
                 rtt: performance.now() - startTime
          });
        };
            this.socket.send(JSON.stringify(message));

            // Timeout if ACK never arrives
            setTimeout(() => {
                if (this.pendingAcks[message.id]) {
                    delete this.pendingAcks[message.id];
                    reject(new Error("ACK timeout"));
                }
            }, 5000);
        });
    },

    disconnect() {
        if (this.socket) {
            this.socket.close();
            this.socket = null;
        }
    }
};
