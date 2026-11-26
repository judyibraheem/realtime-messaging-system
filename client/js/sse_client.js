/* sse_client.js - Protocol B in the browser: EventSource to receive, fetch POST to send.
 * Same interface as WSClient: connect(username, onMessage) and send(to, body). */
const SSEClient = (() => {
  let source = null;
  let user = null;
  let handler = null;
  let retryTimer = null;
  let lastEventId = "";

  // StatusBar (status_bar.js) may not be loaded yet, so fall back to a no-op.
  const status = typeof StatusBar !== "undefined"
    ? StatusBar
    : { online() {}, offline() {} };


  /** Open the SSE stream for this user and pass every incoming message to onMessage. */
function connect(username, onMessage) {
  // If we switch users, their last event ID must not be reused.
  if (user !== username) {
    lastEventId = "";
    localStorage.getItem("sse_last_event_" + username) || "";
  }

  close();

  user = username;
  handler = onMessage;

  const url =
    "/api/stream?user=" + encodeURIComponent(username) +
    "&lastEventId=" + encodeURIComponent(lastEventId);

  source = new EventSource(url);

    source.onopen = () => status.online();

    source.onerror = () => {
      status.offline();
      // EventSource retries by itself, unless the server answered with an error
      // status, in which case it gives up (CLOSED) and we have to retry ourselves.
      if (source && source.readyState === EventSource.CLOSED) {
        retryTimer = setTimeout(() => connect(user, handler), 2000);
      }
    };

    // The server names each event after the message type, so listen for each one.
for (const type of ["MSG", "PRESENCE", "ERROR"]) {
  source.addEventListener(type, (event) => {

    // Remember the last event ID received from the server.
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
      console.error("Bad event from server:", event.data, err);
    }
  });
}
  }

  

 /** Send one chat message using POST, retrying if no ACK is received. */
async function send(to, body, onAck = null) {
  // Create the message ONCE. Every retry will use the same ID.
  const msg = Protocol.makeMsg(to, body);

  const MAX_RETRIES = 3;
  const TIMEOUT = 3000;

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    try {
      // Abort the request if the server takes too long.
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), TIMEOUT);

      let res;

      try {
        res = await fetch("/api/messages", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-User": user,
          },
          body: JSON.stringify(msg),
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timeout);
      }

      // HTTP error: the request was not successful.
      if (!res.ok) {
        throw new Error("HTTP error: " + res.status);
      }

      // Read the server's ACK response.
      const ack = await res.json();

      // A successful HTTP response isn't necessarily successful delivery.
      if (!ack.ok) {
        throw new Error("Recipient is offline or message wasn't delivered");
      }

      // ACK received successfully.
      if (typeof onAck === "function") {
        onAck(msg.id);
      }

      return ack;

    } catch (err) {
      console.warn(
        `Message ${msg.id}: attempt ${attempt + 1} failed`,
        err.message
      );

      // If all attempts are exhausted, report the failure.
      if (attempt === MAX_RETRIES) {
        throw new Error(
          `Message ${msg.id} failed after ${MAX_RETRIES + 1} attempts`
        );
      }

      // Wait before retrying.
      await new Promise(resolve => setTimeout(resolve, 1000));
    }
  }
}




  /** Close the stream (used when the user switches protocol). */
  function close() {
    clearTimeout(retryTimer);
    if (source) source.close();
    source = null;
  }

  return {
    connect,
    send,
    close,
    disconnect: close,
    get source() {
      return source;
    },
  };
})();