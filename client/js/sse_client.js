/* sse_client.js - Protocol B in the browser: EventSource to receive, fetch POST to send.
 * Same interface as WSClient: connect(username, onMessage) and send(to, body). */
const SSEClient = (() => {
  let source = null;
  let user = null;
  let handler = null;
  let retryTimer = null;

  // StatusBar (status_bar.js) may not be loaded yet, so fall back to a no-op.
  const status = typeof StatusBar !== "undefined"
    ? StatusBar
    : { online() {}, offline() {} };

  /** Open the SSE stream for this user and pass every incoming message to onMessage. */
  function connect(username, onMessage) {
    close();
    user = username;
    handler = onMessage;
    source = new EventSource("/api/stream?user=" + encodeURIComponent(username));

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
        try {
          handler(JSON.parse(event.data));
        } catch (err) {
          console.error("Bad event from server:", event.data, err);
        }
      });
    }
  }

  /** Send one chat message with an HTTP POST. Returns the server's { ok, id }. */
  async function send(to, body) {
    const msg = Protocol.makeMsg(to, body);
    const res = await fetch("/api/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-User": user },
      body: JSON.stringify(msg),
    });
    if (!res.ok) {
      throw new Error("Message failed: " + res.status);
    }
    return await res.json();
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