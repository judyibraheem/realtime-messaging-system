
/*
 * Protocol A - WebSocket Client
 *
 * M1.1: ACK and automatic resend
 * M1.2: Reconnection and synchronization
 * M1.5: Encryption support
 * M1.6: Unicode and phone compatibility
 * M1.7: Benchmark support
 */

const WSClient = {

    username: null,

    token: null,

    socket: null,

    onMessage: null,

    onAck: null,

    onStatus: null,

    pending: new Map(),

    retryTimers: new Map(),

    pendingAcks: {},

    retryDelay: 3000,

    reconnectDelay: 3000,

    reconnectTimer: null,

    intentionalDisconnect: false,

    lastSeq: {},

    seenSeq: {},

    protocolVersion: 1,


    // =========================
    // CONNECT
    // =========================

    connect(
        token,
        onMessage,
        onAck = null,
        username = null
    ) {

        this.disconnect();

        this.token = token;

        this.username = username;

        this.onMessage = onMessage;

        this.onAck = onAck;

        this.intentionalDisconnect = false;

        this.loadLastSeq();

        this.openSocket();
    },


    // =========================
    // CONNECTION STATUS
    // =========================

    notifyStatus(state) {

        if (typeof this.onStatus === "function") {

            this.onStatus(state);
        }
    },


    // =========================
    // OPEN WEBSOCKET
    // =========================

    openSocket() {

        if (
            this.intentionalDisconnect ||
            !this.token
        ) {

            return;
        }

        const scheme =
            location.protocol === "https:"
                ? "wss:"
                : "ws:";

        const url =
            `${scheme}//${location.host}/ws?token=` +
            encodeURIComponent(this.token);

        const socket = new WebSocket(url);

        this.socket = socket;


        // =========================
        // CONNECTION OPENED
        // =========================

        socket.onopen = () => {

            if (this.socket !== socket) return;

            clearTimeout(this.reconnectTimer);

            this.reconnectTimer = null;

            console.log("WebSocket connected");

            this.notifyStatus("connected");

            // Request messages missed while offline.

            socket.send(JSON.stringify({

                v: this.protocolVersion,

                type: "SYNC",

                last: this.lastSeq
            }));

            console.log(
                "SYNC request sent:",
                this.lastSeq
            );

            // Resend unacknowledged messages.

            console.log(
                "Pending messages to resend:",
                this.pending.size
            );

            for (const id of this.pending.keys()) {

                console.log(
                    "Automatically resending:",
                    id
                );

                this.sendPending(id);
            }
        };


        // =========================
        // RECEIVE MESSAGE
        // =========================

        socket.onmessage = event => {

            if (this.socket !== socket) return;

            let message;

            try {

                message = JSON.parse(event.data);

            } catch (error) {

                console.error(
                    "Invalid server message"
                );

                return;
            }

            if (!message || typeof message !== "object") {

                return;
            }

            // Process acknowledgments.

            if (message.type === "ACK") {

                if (this.pendingAcks[message.id]) {

                    this.pendingAcks[message.id](message);

                    delete this.pendingAcks[message.id];
                }

                this.handleAck(message);

                if (this.onMessage) {

                    this.onMessage(message);
                }

                return;
            }

            // Stop retrying permanently rejected messages.

            if (
                message.type === "ERROR" &&
                message.ref_id &&
                this.pending.has(message.ref_id)
            ) {

                const id = message.ref_id;

                clearTimeout(
                    this.retryTimers.get(id)
                );

                this.retryTimers.delete(id);

                this.pending.delete(id);
            }

            // Deliver the original message, including
            // encryption metadata, to the UI.

            if (this.onMessage) {

                this.onMessage(message);
            }

            if (message.type === "MSG") {

                this.updateLastSeq(message);
            }
        };


        // =========================
        // CONNECTION CLOSED
        // =========================

        socket.onclose = event => {

            if (this.socket !== socket) return;

            console.log(
                "WebSocket disconnected:",
                event.code,
                event.reason
            );

            this.socket = null;

            this.clearRetryTimers();

            if (this.intentionalDisconnect) {

                return;
            }

            if (event.code === 1008) {

                this.notifyStatus("rejected");

                return;
            }

            // 4000: the same account connected again somewhere else
            // (another tab or device). Do not reconnect, or the two
            // connections would keep replacing each other.

            if (event.code === 4000) {

                this.notifyStatus("replaced");

                return;
            }

            console.log(
                "Messages waiting for reconnection:",
                this.pending.size
            );

            this.notifyStatus("reconnecting");

            this.scheduleReconnect();
        };


        // =========================
        // CONNECTION ERROR
        // =========================

        socket.onerror = error => {

            if (this.socket !== socket) return;

            console.error(
                "WebSocket error:",
                error
            );

            if (!this.intentionalDisconnect) {

                this.notifyStatus("reconnecting");
            }
        };
    },


    // =========================
    // AUTOMATIC RECONNECTION
    // =========================

    scheduleReconnect() {

        clearTimeout(this.reconnectTimer);

        this.reconnectTimer = setTimeout(() => {

            this.reconnectTimer = null;

            if (
                !this.intentionalDisconnect &&
                !this.socket &&
                this.token
            ) {

                console.log(
                    "Attempting reconnection..."
                );

                this.openSocket();
            }

        }, this.reconnectDelay);
    },


    // =========================
    // SEND MESSAGE
    // =========================

    send(to, body, enc = false, nonce = null) {

        if (
            !this.token ||
            this.intentionalDisconnect
        ) {

            throw new Error(
                "No active login session."
            );
        }

        // Shared message creation helper.
        // Works on phones over local HTTP.

        const message = Protocol.makeMsg(
            to,
            body,
            enc,
            nonce
        );

        // Keep the original message and ID for retries.

        this.pending.set(
            message.id,
            message
        );

        console.log(
            "Message queued:",
            message.id
        );

        console.log(
            "Pending messages:",
            this.pending.size
        );

        this.sendPending(message.id);

        return { ...message };
    },


    // =========================
    // TRANSMIT PENDING MESSAGE
    // =========================

    sendPending(id) {

        const message = this.pending.get(id);

        if (!message) return;

        clearTimeout(
            this.retryTimers.get(id)
        );

        this.retryTimers.delete(id);

        if (
            !this.socket ||
            this.socket.readyState !== WebSocket.OPEN
        ) {

            console.log(
                "Offline: message saved for automatic resend:",
                id
            );

            return;
        }

        try {

            this.socket.send(
                JSON.stringify(message)
            );

            console.log(
                "Message transmitted:",
                id
            );

        } catch (error) {

            console.error(
                "Transmission failed:",
                error
            );
        }

        // Resend after 3 seconds if no ACK arrives.

        const timer = setTimeout(() => {

            this.retryTimers.delete(id);

            if (this.pending.has(id)) {

                console.log(
                    "ACK not received. Resending:",
                    id
                );

                this.sendPending(id);
            }

        }, this.retryDelay);

        this.retryTimers.set(id, timer);
    },


    // =========================
    // ACK HANDLING
    // =========================

    handleAck(message) {

        const id = message.id;

        const original = this.pending.get(id);

        if (!original) return;

        clearTimeout(
            this.retryTimers.get(id)
        );

        this.retryTimers.delete(id);

        this.pending.delete(id);

        // Record the sequence of our own stored message.

        this.markSequence(
            original.to,
            message.seq
        );

        console.log(
            "ACK received:",
            id
        );

        console.log(
            "Remaining pending messages:",
            this.pending.size
        );

        if (typeof this.onAck === "function") {

            this.onAck(id);
        }
    },


    // =========================
    // LOCAL STORAGE KEYS
    // =========================

    getStorageKey() {

        if (!this.username) return null;

        return "ws_last_seq_" + this.username;
    },

    getSeenStorageKey() {

        if (!this.username) return null;

        return "ws_seen_seq_" + this.username;
    },


    // =========================
    // LOAD SYNC STATE
    // =========================

    loadLastSeq() {

        this.lastSeq = {};

        this.seenSeq = {};

        if (!this.username) return;

        try {

            const savedLast = JSON.parse(

                localStorage.getItem(
                    this.getStorageKey()
                ) || "{}"
            );

            const savedSeen = JSON.parse(

                localStorage.getItem(
                    this.getSeenStorageKey()
                ) || "{}"
            );

            if (
                savedLast &&
                typeof savedLast === "object" &&
                !Array.isArray(savedLast)
            ) {

                this.lastSeq = savedLast;
            }

            if (
                savedSeen &&
                typeof savedSeen === "object" &&
                !Array.isArray(savedSeen)
            ) {

                this.seenSeq = savedSeen;
            }

        } catch (error) {

            this.lastSeq = {};

            this.seenSeq = {};
        }
    },


    // =========================
    // SAVE SYNC STATE
    // =========================

    saveSyncState() {

        if (!this.username) return;

        try {

            localStorage.setItem(

                this.getStorageKey(),

                JSON.stringify(this.lastSeq)
            );

            localStorage.setItem(

                this.getSeenStorageKey(),

                JSON.stringify(this.seenSeq)
            );

        } catch (error) {

            console.error(
                "Could not save sequence:",
                error
            );
        }
    },


    // =========================
    // RECORD CONTINUOUS SEQUENCE
    // =========================

    markSequence(peer, seq) {

        if (!Protocol.validUsername(peer)) return;

        if (!Number.isInteger(seq) || seq < 1) return;

        const last = this.lastSeq[peer] || 0;

        if (seq <= last) return;

        const saved = this.seenSeq[peer];

        const seen = new Set(
            Array.isArray(saved) ? saved : []
        );

        seen.add(seq);

        let next = last;

        // Never skip a missing earlier message.

        while (seen.has(next + 1)) {

            next++;

            seen.delete(next);
        }

        this.lastSeq[peer] = next;

        this.seenSeq[peer] =
            [...seen].sort((a, b) => a - b);

        this.saveSyncState();

        console.log(
            "Updated sequence:",
            peer,
            next
        );
    },


    // =========================
    // UPDATE RECEIVED SEQUENCE
    // =========================

    updateLastSeq(message) {

        if (!this.username) return;

        const otherUser =
            message.from === this.username
                ? message.to
                : message.from;

        this.markSequence(
            otherUser,
            message.seq
        );
    },


    // =========================
    // CLEAR RETRY TIMERS
    // =========================

    clearRetryTimers() {

        for (const timer of this.retryTimers.values()) {

            clearTimeout(timer);
        }

        this.retryTimers.clear();
    },


    // =========================
    // BENCHMARK SUPPORT
    // =========================

    sendBenchmark(
        to,
        body,
        enc = false,
        nonce = null
    ) {

        if (
            !this.socket ||
            this.socket.readyState !== WebSocket.OPEN
        ) {

            throw new Error(
                "WebSocket is not connected."
            );
        }

        const message = Protocol.makeMsg(
            to,
            body,
            enc,
            nonce
        );

        message.benchmark = true;

        return new Promise((resolve, reject) => {

            const startTime = performance.now();

            const timeout = setTimeout(() => {

                delete this.pendingAcks[message.id];

                reject(
                    new Error("ACK timeout")
                );

            }, 5000);

            this.pendingAcks[message.id] = ack => {

                clearTimeout(timeout);

                this.markSequence(
                    to,
                    ack.seq
                );

                resolve({

                    id: message.id,

                    ack: ack,

                    message: message,

                    rtt: performance.now() - startTime
                });
            };

            try {

                this.socket.send(
                    JSON.stringify(message)
                );

            } catch (error) {

                clearTimeout(timeout);

                delete this.pendingAcks[message.id];

                reject(error);
            }
        });
    },


    // =========================
    // INTENTIONAL DISCONNECT
    // =========================

    disconnect() {

        this.intentionalDisconnect = true;

        clearTimeout(this.reconnectTimer);

        this.reconnectTimer = null;

        this.clearRetryTimers();

        this.pending.clear();

        this.pendingAcks = {};

        const socket = this.socket;

        this.socket = null;

        if (socket) {

            socket.close();
        }

        this.token = null;

        this.username = null;

        this.lastSeq = {};

        this.seenSeq = {};
    }
};
