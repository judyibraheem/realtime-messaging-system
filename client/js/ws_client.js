
/*
 * CSEN 503 - Protocol A
 * WebSocket authentication, reliability and benchmarking
 */

const WSClient = {

    username: null,
    token: null,
    socket: null,
    onMessage: null,
    onAck: null,

    pending: new Map(),
    retryTimers: new Map(),
    pendingAcks: {},

    retryDelay: 3000,
    reconnectDelay: 3000,
    reconnectTimer: null,

    intentionalDisconnect: false,
    lastSeq: {},

    protocolV2: true,

    connect(token, onMessage, onAck = null, username = null) {

        this.disconnect();

        this.token = token;
        this.username = username;
        this.onMessage = onMessage;
        this.onAck = onAck;

        this.intentionalDisconnect = false;

        this.loadLastSeq();
        this.openSocket();
    },

    openSocket() {

        const scheme =
            location.protocol === "https:" ? "wss:" : "ws:";

        const url =
            `${scheme}//${location.host}/ws?token=${encodeURIComponent(this.token)}`;

        const socket = new WebSocket(url);

        this.socket = socket;

        socket.onopen = () => {

            if (this.socket !== socket) return;

            console.log("WebSocket connected");

            // Request missed messages.
            socket.send(JSON.stringify({
                v: this.protocolV2 ? 2 : 1,
                type: "SYNC",
                last: this.lastSeq
            }));

            // Resend unacknowledged messages.
            for (const id of this.pending.keys()) {
                this.sendPending(id);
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

                // Benchmark acknowledgments.
                if (this.pendingAcks[message.id]) {

                    this.pendingAcks[message.id](message);

                    delete this.pendingAcks[message.id];
                }

                // Normal message acknowledgments.
                this.handleAck(message);

                if (this.onMessage) {
                    this.onMessage(message);
                }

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

            // Do not reconnect after logout or rejection.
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
            id: crypto.randomUUID(),
            to: to,
            body: body,
            ts: Date.now()
        };

        if (this.protocolV2) {

            message.enc = enc;
            message.nonce = nonce;
        }

        // Keep the message until ACK arrives.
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

        if (!this.username) return null;

        return "ws_last_seq_" + this.username;
    },

    loadLastSeq() {

        const key = this.getStorageKey();

        if (!key) {

            this.lastSeq = {};

            return;
        }

        try {

            this.lastSeq = JSON.parse(
                localStorage.getItem(key) || "{}"
            ) || {};

        } catch (error) {

            this.lastSeq = {};
        }
    },

    updateLastSeq(message) {

        if (!this.username) return;

        if (!Number.isInteger(message.seq) ||
            message.seq < 1) return;

        const otherUser =
            message.from === this.username
                ? message.to
                : message.from;

        if (!otherUser) return;

        const previous =
            this.lastSeq[otherUser] || 0;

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

    sendBenchmark(to, body) {

        if (!this.socket ||
            this.socket.readyState !== WebSocket.OPEN) {

            throw new Error("WebSocket is not connected.");
        }

        const message = {

            v: this.protocolV2 ? 2 : 1,
            type: "MSG",
            id: crypto.randomUUID(),
            to: to,
            body: body,
            ts: Date.now(),
            benchmark: true
        };

        return new Promise((resolve, reject) => {

            const startTime = performance.now();

            const timeout = setTimeout(() => {

                delete this.pendingAcks[message.id];

                reject(new Error("ACK timeout"));

            }, 5000);

            this.pendingAcks[message.id] = ack => {

                clearTimeout(timeout);

                resolve({

                    ack: ack,
                    message: message,
                    rtt: performance.now() - startTime
                });
            };

            try {

                this.socket.send(JSON.stringify(message));

            } catch (error) {

                clearTimeout(timeout);

                delete this.pendingAcks[message.id];

                reject(error);
            }
        });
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

        this.token = null;
        this.username = null;
        this.lastSeq = {};
    }
};
