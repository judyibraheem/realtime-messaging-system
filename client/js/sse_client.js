/* sse_client.js - Protocol B:
   EventSource receives messages, HTTP POST sends messages. */

const SSEClient = (() => {

    let source = null;

    let user = null;       // Authentication token
    let username = null;   // Actual logged-in username

    let handler = null;
    let retryTimer = null;

    // Last continuously received sequence number for each contact.
    let lastSeqByPeer = {};

    // Sequence numbers received after the last continuous sequence.
    // These are kept until any missing earlier messages arrive.
    let seenSeqByPeer = {};


    // StatusBar may not be loaded yet.
    const status = typeof StatusBar !== "undefined"
        ? StatusBar
        : { online() {}, offline() {} };


    // Load saved synchronization information for this user.
    function loadSyncState(currentUsername) {

        try {
            lastSeqByPeer = JSON.parse(
                localStorage.getItem("sse_sync_" + currentUsername) || "{}"
            );

            seenSeqByPeer = JSON.parse(
                localStorage.getItem("sse_seen_" + currentUsername) || "{}"
            );

        } catch (err) {
            lastSeqByPeer = {};
            seenSeqByPeer = {};
        }

        }

        if (!lastSeqByPeer || typeof lastSeqByPeer !== "object" ||
            Array.isArray(lastSeqByPeer)) {
            lastSeqByPeer = {};
        }

        if (!seenSeqByPeer || typeof seenSeqByPeer !== "object" ||
            Array.isArray(seenSeqByPeer)) {
            seenSeqByPeer = {};
        }
    


    // Save synchronization information for this user's token.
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



    // Record a sequence number without skipping missing messages.
    function markSequence(peer, seq) {

        if (!Number.isInteger(seq) || seq < 1) {
            return false;
        }

        const last = lastSeqByPeer[peer] || 0;

        // This message was already included in the continuous sequence.
        if (seq <= last) {
            return false;
        }

        // Get sequence numbers received beyond the current continuous point.
        const seen = new Set(seenSeqByPeer[peer] || []);

        // Do not process the same pending sequence twice.
        if (seen.has(seq)) {
            return false;
        }

        seen.add(seq);

        let next = last;

        // Advance only while the next expected sequence exists.
        while (seen.has(next + 1)) {
            next++;
            seen.delete(next);
        }

        lastSeqByPeer[peer] = next;

        // Keep later sequences until their missing predecessors arrive.
        seenSeqByPeer[peer] = [...seen].sort((a, b) => a - b);

        saveSyncState();

        return true;
    }


    // Update the correct conversation's sequence number.
    function rememberSequence(msg) {

        if (msg.type !== "MSG" || !Number.isInteger(msg.seq)) {
            return true;
        }

        // Identify the other person in this conversation.
        const peer = msg.from === username
            ? msg.to
            : msg.from;

        return markSequence(peer, msg.seq);
    }


    // Connect to the SSE stream.
    function connect(token, onMessage, currentUsername) {

        // Load saved state when switching to another account.
        if (username !== currentUsername) {
            loadSyncState(currentUsername);
        }

        close();

        user = token;
        username = currentUsername;
        handler = onMessage;

        // Send the last continuous sequence number for every contact.
        const syncParameter = encodeURIComponent(
            JSON.stringify(lastSeqByPeer)
        );

        const url =
            "/api/stream?token=" + encodeURIComponent(token) +
            "&sync=" + syncParameter;

        source = new EventSource(url);

        source.onopen = () => {
            status.online();
        };

        source.onerror = () => {

            status.offline();

            // EventSource normally reconnects automatically.
            // If it permanently closes, create a new connection.
            if (source && source.readyState === EventSource.CLOSED) {

                retryTimer = setTimeout(() => {
                    connect(user, handler, username);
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
    }


    // Normal chat sending with retries.
    async function send(to, body, onAck = null) {

        // Create the message ONCE.
        // Every retry uses the same message ID.
        const msg = Protocol.makeMsg(to, body);

        const MAX_RETRIES = 3;
        const TIMEOUT = 3000;

        for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {

            const controller = new AbortController();

            // Timeout covers fetch and reading the ACK.
            const timeout = setTimeout(() => {
                controller.abort();
            }, TIMEOUT);

            try {

                const res = await fetch("/api/messages", {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json",
                        "Authorization": "Bearer " + user
                    },
                    body: JSON.stringify(msg),
                    signal: controller.signal
                });

                if (!res.ok) {
                    throw new Error("HTTP error: " + res.status);
                }

                const ack = await res.json();

                if (ack.type !== "ACK" || ack.id !== msg.id) {
                    throw new Error(
                        "Invalid ACK received from server."
                    );
                }

                // The server confirmed that the message was stored.
                // Record its sequence without skipping any missing messages.
                markSequence(to, ack.seq);

                if (typeof onAck === "function") {
                    onAck(msg.id);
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

                // Retry using the SAME message and SAME ID.
                await new Promise(resolve => setTimeout(resolve, 1000));

            } finally {
                clearTimeout(timeout);
            }
        }
    }


    // Send one benchmark message without retries.
    async function sendBenchmark(to, body) {

        if (!source || source.readyState !== EventSource.OPEN) {
            throw new Error("SSE is not connected.");
        }

        const msg = Protocol.makeMsg(to, body);

        msg.benchmark = true;

        const startTime = performance.now();

        const controller = new AbortController();

        const timeout = setTimeout(
            () => controller.abort(),
            5000
        );

        let res;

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

        } finally {
            clearTimeout(timeout);
        }

        if (!res.ok) {
            throw new Error("HTTP error: " + res.status);
        }

        const ack = await res.json();

        const endTime = performance.now();

        const rtt = endTime - startTime;

        if (ack.type !== "ACK" || ack.id !== msg.id) {
            throw new Error("Invalid ACK received from server.");
        }

        // Save the sequence returned by the server.
        markSequence(to, ack.seq);

        return {
            id: msg.id,
            rtt: rtt,
            ack: ack,
            message: msg
        };
    }


    // Close the SSE stream.
    function close() {

        clearTimeout(retryTimer);

        if (source) {
            source.close();
        }

        source = null;
    }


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