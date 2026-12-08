const WSClient = {
    username: null,
    token: null,
    socket: null,
    onMessage: null,
    onAck: null,

    pending: new Map(),
    retryTimers: new Map(),

    retryDelay: 3000,
    reconnectDelay: 3000,
    reconnectTimer: null,

    intentionalDisconnect: false,
    lastSeq: {},

    // Temporary compatibility with the old server.
    // Change to true after M2 and M3 integration.
    protocolV2: false,

    connect(token, onMessage, onAck = null) {
        this.disconnect();

        this.token = token;
        this.username = token;
        this.onMessage = onMessage;
        this.onAck = onAck;
        this.intentionalDisconnect = false;

        this.loadLastSeq();
        this.openSocket();
    },

    openSocket() {
        const scheme =
            location.protocol === "https:" ? "wss:" : "ws:";

        const url = this.protocolV2
            ? `${scheme}//${location.host}/ws`
            : `${scheme}//${location.host}/ws?user=${encodeURIComponent(this.username)}`;

        const socket = new WebSocket(url);
        this.socket = socket;

        socket.onopen = () => {
            if (this.socket !== socket) return;

            console.log("WebSocket connected");

            if (this.protocolV2) {
                // Authenticate the connection.
                socket.send(JSON.stringify({
                    v: 2,
                    type: "HELLO",
                    token: this.token
                }));

                // Request missed messages.
                socket.send(JSON.stringify({
                    v: 2,
                    type: "SYNC",
                    last: this.lastSeq
                }));

                // Resend unacknowledged messages.
                for (const id of this.pending.keys()) {
                    this.sendPending(id);
                }
            }
        };

        socket.onmessage = event => {
            if (this.socket !== socket) return;

            let message;

            try {
                message = JSON.parse(event.data);
            } catch (error) {
                console.error("Invalid server message");
                return;
            }

            if (message.type === "ACK") {
                this.handleAck(message);
                return;
            }

            if (this.onMessage) {
                this.onMessage(message);
            }

            if (message.type === "MSG") {
                this.updateLastSeq(message);
            }
        };

        socket.onclose = event => {
            if (this.socket !== socket) return;

            console.log("WebSocket disconnected");

            this.socket = null;
            this.clearRetryTimers();

            // Do not reconnect after intentional logout
            // or a policy/authentication rejection.
            if (!this.intentionalDisconnect &&
                event.code !== 1008) {
                this.scheduleReconnect();
            }
        };

        socket.onerror = error => {
            console.error("WebSocket error:", error);
        };
    },

    scheduleReconnect() {
        clearTimeout(this.reconnectTimer);

        this.reconnectTimer = setTimeout(() => {
            if (!this.intentionalDisconnect &&
                !this.socket) {

                console.log("Attempting reconnection...");
                this.openSocket();
            }
        }, this.reconnectDelay);
    },

    send(to, body, enc = false, nonce = null) {
        const message = {
            v: this.protocolV2 ? 2 : 1,
            type: "MSG",
            id: Math.random().toString(36).slice(2)
                + "-" + Date.now(),
            to: to,
            body: body,
            ts: Date.now()
        };

        if (this.protocolV2) {
            message.enc = enc;
            message.nonce = nonce;
        }

        // Compatibility with the original server.
        if (!this.protocolV2) {
            if (!this.socket ||
                this.socket.readyState !== WebSocket.OPEN) {
                throw new Error("WebSocket is not connected.");
            }

            this.socket.send(JSON.stringify(message));
            return message;
        }

        // Save until acknowledged.
        this.pending.set(message.id, message);

        this.sendPending(message.id);

        return message;
    },

    sendPending(id) {
        const message = this.pending.get(id);

        if (!message) return;

        clearTimeout(this.retryTimers.get(id));
        this.retryTimers.delete(id);

        if (!this.socket ||
            this.socket.readyState !== WebSocket.OPEN) {
            return;
        }

        this.socket.send(JSON.stringify(message));

        const timer = setTimeout(() => {
            if (this.pending.has(id)) {
                console.log("Resending message:", id);
                this.sendPending(id);
            }
        }, this.retryDelay);

        this.retryTimers.set(id, timer);
    },

    handleAck(message) {
        const id = message.id;

        if (!this.pending.has(id)) return;

        clearTimeout(this.retryTimers.get(id));

        this.retryTimers.delete(id);
        this.pending.delete(id);

        console.log("ACK received:", id);

        if (this.onAck) {
            this.onAck(id);
        }
    },

    getStorageKey() {
        return "ws_last_seq_" + this.username;
    },

    loadLastSeq() {
        try {
            this.lastSeq = JSON.parse(
                localStorage.getItem(this.getStorageKey())
                || "{}"
            ) || {};
        } catch (error) {
            this.lastSeq = {};
        }
    },

    updateLastSeq(message) {
        if (!Number.isInteger(message.seq) ||
            message.seq < 1) return;

        const otherUser =
            message.from === this.username
                ? message.to
                : message.from;

        if (!otherUser) return;

        const previous = this.lastSeq[otherUser] || 0;

        if (message.seq > previous) {
            this.lastSeq[otherUser] = message.seq;

            localStorage.setItem(
                this.getStorageKey(),
                JSON.stringify(this.lastSeq)
            );
        }
    },

    clearRetryTimers() {
        for (const timer of this.retryTimers.values()) {
            clearTimeout(timer);
        }

        this.retryTimers.clear();
    },

    disconnect() {
        this.intentionalDisconnect = true;

        clearTimeout(this.reconnectTimer);
        this.clearRetryTimers();
        this.pending.clear();

        const socket = this.socket;
        this.socket = null;

        if (socket) {
            socket.close();
        }
    }
};