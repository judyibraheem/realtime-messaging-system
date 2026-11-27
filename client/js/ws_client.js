
const WSClient = {
    username: null,
    socket: null,
    onMessage: null,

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

    disconnect() {
        if (this.socket) {
            this.socket.close();
            this.socket = null;
        }
    }
};
