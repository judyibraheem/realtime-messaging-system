
/*
 * sse_client.js - Protocol B
 *
 * EventSource receives messages.
 * HTTP POST sends messages.
 *
 * Supports:
 * - Authentication
 * - Automatic retries
 * - Sequence tracking
 * - Synchronization
 * - Duplicate prevention
 * - Encryption metadata
 * - Performance benchmarking
 */

const SSEClient = (() => {

    let source = null;

    let user = null;
    let username = null;

    let handler = null;
    let retryTimer = null;

    let lastSeqByPeer = {};

    let seenSeqByPeer = {};

    const status = typeof StatusBar !== "undefined"
        ? StatusBar
        : { online() {}, offline() {} };


    // =========================
    // LOAD SYNCHRONIZATION STATE
    // =========================

    function loadSyncState(currentUsername) {

        try {

            lastSeqByPeer = JSON.parse(
                localStorage.getItem(
                    "sse_sync_" + currentUsername
                ) || "{}"
            );

            seenSeqByPeer = JSON.parse(
                localStorage.getItem(
                    "sse_seen_" + currentUsername
                ) || "{}"
            );

        } catch (err) {

            lastSeqByPeer = {};

            seenSeqByPeer = {};
        }

        if (
            !lastSeqByPeer ||
            typeof lastSeqByPeer !== "object" ||
            Array.isArray(lastSeqByPeer)
        ) {

            lastSeqByPeer = {};
        }

        if (
            !seenSeqByPeer ||
            typeof seenSeqByPeer !== "object" ||
            Array.isArray(seenSeqByPeer)
        ) {

            seenSeqByPeer = {};
        }
    }


    // =========================
    // SAVE SYNCHRONIZATION STATE
    // =========================

    function saveSyncState() {

        if (!username) return;

        localStorage.setItem(
            "sse_sync_" + username,
            JSON.stringify(lastSeqByPeer)
        );

        localStorage.setItem(
            "sse_seen_" + username,
            JSON.stringify(seenSeqByPeer)
        );
    }


    // =========================
    // RECORD SEQUENCE NUMBER
    // =========================

    function markSequence(peer, seq) {

        if (!Number.isInteger(seq) || seq < 1) {

            return false;
        }

        const last = lastSeqByPeer[peer] || 0;

        // Ignore already processed sequences.

        if (seq <= last) {

            return false;
        }

        const seen = new Set(
            seenSeqByPeer[peer] || []
        );

        if (seen.has(seq)) {

            return false;
        }

        seen.add(seq);

        let next = last;

        // Advance without skipping missing messages.

        while (seen.has(next + 1)) {

            next++;

            seen.delete(next);
        }

        lastSeqByPeer[peer] = next;

        seenSeqByPeer[peer] =
            [...seen].sort((a, b) => a - b);

        saveSyncState();

        return true;
    }


    // =========================
    // REMEMBER MESSAGE SEQUENCE
    // =========================

    function rememberSequence(msg) {

        if (
            msg.type !== "MSG" ||
            !Number.isInteger(msg.seq)
        ) {

            return true;
        }

        const peer = msg.from === username
            ? msg.to
            : msg.from;

        return markSequence(peer, msg.seq);
    }


    // =========================
    // CONNECT TO SSE STREAM
    // =========================

    function connect(token, onMessage, currentUsername) {

        if (username !== currentUsername) {

            loadSyncState(currentUsername);
        }

        close();

        user = token;

        username = currentUsername;

        handler = onMessage;

        const syncParameter = encodeURIComponent(
            JSON.stringify(lastSeqByPeer)
        );

        const url =
            "/api/stream?token=" +
            encodeURIComponent(token) +
            "&sync=" +
            syncParameter;

        source = new EventSource(url);

        source.onopen = () => {

            status.online();
        };

        source.onerror = () => {

            status.offline();

            // EventSource normally reconnects automatically.

            if (
                source &&
                source.readyState === EventSource.CLOSED
            ) {

                clearTimeout(retryTimer);

                retryTimer = setTimeout(() => {

                    connect(
                        user,
                        handler,
                        username
                    );

                }, 2000);
            }
        };


        // Listen for server event types.

        for (const type of ["MSG", "PRESENCE", "ERROR"]) {

            source.addEventListener(type, event => {

                try {

                    const msg = JSON.parse(event.data);

                    // Ignore duplicate messages.

                    if (msg.type === "MSG") {

                        const isNew = rememberSequence(msg);

                        if (!isNew) {

                            return;
                        }
                    }

                    // Encryption metadata is preserved.
                    // Decryption happens in ChatView.

                    handler(msg);

                } catch (err) {

                    console.error(
                        "Bad event from server:",
                        event.data,
                        err
                    );
                }
            });
        }


        // The same account connected again somewhere else (another tab
        // or device). Stop here instead of letting EventSource reconnect,
        // or the two connections would keep replacing each other.

        const replacedSource = source;

        source.addEventListener("REPLACED", () => {

            if (source !== replacedSource) return;

            close();

            handler({ type: "REPLACED" });
        });
    }


    // =========================
    // SEND MESSAGE WITH RETRIES
    // =========================

    async function send(
        to,
        body,
        onAck = null,
        enc = false,
        nonce = null
    ) {

        // Create the message once.
        // Retries reuse the same ID and ciphertext.

        const msg = Protocol.makeMsg(
            to,
            body,
            enc,
            nonce
        );

        const MAX_RETRIES = 3;

        const TIMEOUT = 3000;

        const token = user;

        for (
            let attempt = 0;
            attempt <= MAX_RETRIES;
            attempt++
        ) {

            const controller = new AbortController();

            const timeout = setTimeout(() => {

                controller.abort();

            }, TIMEOUT);

            try {

                const res = await fetch("/api/messages", {

                    method: "POST",

                    headers: {

                        "Content-Type": "application/json",

                        "Authorization": "Bearer " + token
                    },

                    body: JSON.stringify(msg),

                    signal: controller.signal
                });

                if (!res.ok) {

                    throw new Error(
                        "HTTP error: " + res.status
                    );
                }

                const ack = await res.json();

                if (
                    ack.type !== "ACK" ||
                    ack.id !== msg.id
                ) {

                    throw new Error(
                        "Invalid ACK received from server."
                    );
                }

                // Record the stored sequence number.

                if (user === token) {

                    markSequence(to, ack.seq);

                    if (typeof onAck === "function") {

                        onAck(msg.id);
                    }
                }

                return ack;

            } catch (err) {

                console.warn(
                    `Message ${msg.id}: attempt ${attempt + 1} failed`,
                    err.message
                );

                if (attempt === MAX_RETRIES) {

                    throw new Error(
                        `Message ${msg.id} failed after ${MAX_RETRIES + 1} attempts`
                    );
                }

                // Retry using the same message.

                await new Promise(resolve =>
                    setTimeout(resolve, 1000)
                );

            } finally {

                clearTimeout(timeout);
            }
        }
    }


    // =========================
    // BENCHMARK MESSAGE
    // =========================

    async function sendBenchmark(
        to,
        body,
        enc = false,
        nonce = null
    ) {

        if (
            !source ||
            source.readyState !== EventSource.OPEN
        ) {

            throw new Error(
                "SSE is not connected."
            );
        }

        const msg = Protocol.makeMsg(
            to,
            body,
            enc,
            nonce
        );

        msg.benchmark = true;

        const startTime = performance.now();

        const controller = new AbortController();

        const timeout = setTimeout(
            () => controller.abort(),
            5000
        );

        let res;
        let ack;

        try {

            res = await fetch("/api/messages", {

                method: "POST",

                headers: {

                    "Content-Type": "application/json",

                    "Authorization": "Bearer " + user
                },

                body: JSON.stringify(msg),

                signal: controller.signal
            });

            if (!res.ok) {

                throw new Error(
                    "HTTP error: " + res.status
                );
            }

            ack = await res.json();

        } finally {

            clearTimeout(timeout);
        }

        const endTime = performance.now();

        const rtt = endTime - startTime;

        if (
            ack.type !== "ACK" ||
            ack.id !== msg.id
        ) {

            throw new Error(
                "Invalid ACK received from server."
            );
        }

        markSequence(to, ack.seq);

        return {

            id: msg.id,

            rtt: rtt,

            ack: ack,

            message: msg
        };
    }


    // =========================
    // CLOSE SSE CONNECTION
    // =========================

    function close() {

        clearTimeout(retryTimer);

        retryTimer = null;

        if (source) {

            source.close();
        }

        source = null;
    }


    // =========================
    // PUBLIC INTERFACE
    // =========================

    return {

        connect,

        send,

        sendBenchmark,

        close,

        disconnect: close,

        get source() {

            return source;
        }
    };

})();
