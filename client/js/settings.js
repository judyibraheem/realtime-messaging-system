/* settings.js - Username and protocol choice (A = WebSocket, B = HTTP POST + SSE).
 * Saved in localStorage so the phone remembers them next visit.
 * Contract: Settings.username(), Settings.protocol() -> "A" or "B".
 * Depends on: WSClient (M1) and SSEClient (M2, sse_client.js). */
const Settings = (() => {
  const KEY_USER = "chat.username";
  const KEY_PROTO = "chat.protocol";
  const NAME_RULE = /^[A-Za-z0-9]{3,20}$/; // same rule as docs/protocol.md (M4)
  let active = null; // the client that is currently connected

  /** Read from localStorage; it can throw (private mode, blocked), so never trust it. */
  function read(key) {
    try {
      return localStorage.getItem(key);
    } catch (err) {
      return null;
    }
  }

  function write(key, value) {
    try {
      localStorage.setItem(key, value);
    } catch (err) {
      console.warn("Could not save setting:", key, err);
    }
  }

  /** The saved username, or "" if none. */
  function username() {
    return read(KEY_USER) || "";
  }

  /** The saved protocol: "A" or "B" (defaults to "A"). */
  function protocol() {
    return read(KEY_PROTO) === "B" ? "B" : "A";
  }

  /** The client object matching the chosen protocol. */
  function client() {
    return protocol() === "B" ? SSEClient : WSClient;
  }

  /** Build the form or the summary bar inside the container element. */
  function render(container, onStart) {
    container.innerHTML = "";
    if (NAME_RULE.test(username())) {
      renderBar(container, onStart);
    } else {
      renderForm(container, onStart);
    }
  }

  /** First screen: username box and an A / B choice. */
  function renderForm(container, onStart) {
    const form = document.createElement("div");
    form.className = "settings-form";
    form.innerHTML = `
      <input id="set-name" placeholder="Username (3-20 letters or digits)" maxlength="20">
      <label><input type="radio" name="set-proto" value="A"> Protocol A (WebSocket)</label>
      <label><input type="radio" name="set-proto" value="B"> Protocol B (HTTP + SSE)</label>
      <button id="set-go">Start</button>
      <div id="set-error" class="error-line"></div>`;
    container.append(form);

    form.querySelector("#set-name").value = username();
    form.querySelector(`input[value="${protocol()}"]`).checked = true;

    form.querySelector("#set-go").addEventListener("click", () => {
      const name = form.querySelector("#set-name").value.trim();
      const proto = form.querySelector("input[name=set-proto]:checked").value;
      if (!NAME_RULE.test(name)) {
        form.querySelector("#set-error").textContent =
          "Username must be 3-20 letters or digits.";
        return;
      }
      write(KEY_USER, name);
      write(KEY_PROTO, proto);
      start(container, onStart);
    });
  }

  /** After login: a small bar showing who you are, with a Change button. */
  function renderBar(container, onStart) {
    const bar = document.createElement("div");
    bar.className = "settings-bar";
    bar.innerHTML = `<span>${username()} · Protocol ${protocol()}</span>
      <button id="set-change">Change</button>`;
    container.append(bar);

    bar.querySelector("#set-change").addEventListener("click", () => {
      if (active && active.close) active.close(); // drop the old connection first
      active = null;
      renderForm(container, onStart);
    });
  }

  /** Connect with the chosen client and show the summary bar. */
  function start(container, onStart) {
    active = client();
    onStart(username(), active);
    render(container, onStart);
  }

  /** Call once on page load. onStart(username, client) should call client.connect(...). */
  function init(container, onStart) {
    if (NAME_RULE.test(username())) {
      start(container, onStart);
    } else {
      render(container, onStart);
    }
  }

  return { init, username, protocol, client };
})();