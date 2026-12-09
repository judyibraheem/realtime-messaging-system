
/* sse_client.js - Protocol B:
   EventSource receives messages, HTTP POST sends messages. */

const SSEClient = (() => {
    let source = null;
    let user = null;
    let handler = null;
    let retryTimer = null;
    let lastEventId = "";

    // StatusBar may not be loaded yet.
    const status = typeof StatusBar !== "undefined"
        ? StatusBar
        : { online() {}, offline() {} };


    // Connect to the SSE stream.
    function connect(token, onMessage) {

        // Load the saved event ID when switching users.
        if (user !== token) {
            lastEventId =
                localStorage.getItem("sse_last_event_" + token) || "";
        }

        close();

        user = token;
        handler = onMessage;

        const url =
            "/api/stream?token=" + encodeURIComponent(token) +
            "&lastEventId=" + encodeURIComponent(lastEventId);

        source = new EventSource(url);

        source.onopen = () => status.online();

        source.onerror = () => {
            status.offline();

            // Retry manually if EventSource permanently closes.
            if (source && source.readyState === EventSource.CLOSED) {
                retryTimer = setTimeout(() => {
                    connect(user, handler);
                }, 2000);
            }
        };

        // Listen for server event types.
        for (const type of ["MSG", "PRESENCE", "ERROR"]) {
            source.addEventListener(type, event => {

                // Save the last event ID.
                if (event.lastEventId) {
                    lastEventId = event.lastEventId;

                    localStorage.setItem(
                        "sse_last_event_" + user,
                        lastEventId
                    );
                }

                try {
                    handler(JSON.parse(event.data));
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

        const msg = Protocol.makeMsg(to, body);

        const MAX_RETRIES = 3;
        const TIMEOUT = 3000;

        for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
            try {
                const controller = new AbortController();

                const timeout = setTimeout(
                    () => controller.abort(),
                    TIMEOUT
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

                if (!ack.ok) {
                    throw new Error(
                        "Recipient is offline or message wasn't delivered"
                    );
                }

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

                await new Promise(resolve =>
                    setTimeout(resolve, 1000)
                );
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

        if (!ack.ok) {
            throw new Error("Message was not delivered.");
        }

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
