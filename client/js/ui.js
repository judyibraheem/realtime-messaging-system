
console.log("UI.JS FILE LOADED");

document.addEventListener("DOMContentLoaded", () => {
    console.log("DOM CONTENT LOADED - UI INITIALIZING");

    // =========================
    // DOM ELEMENTS
    // =========================

    const loginSection = document.getElementById("login-section");
    const chatSection = document.getElementById("chat-section");

    const usernameInput = document.getElementById("username");
    const passwordInput = document.getElementById("password");

    const connectButton = document.getElementById("connect-btn");
    const registerButton = document.getElementById("register-btn");
    const logoutButton = document.getElementById("logout-btn");

    const status = document.getElementById("connection-status");

    const recipientInput = document.getElementById("recipient");
    const messageInput = document.getElementById("message-input");
    const sendButton = document.getElementById("send-btn");

    const contactsList = document.getElementById("online-users");
    const protocolSelect = document.getElementById("protocol-select");

    // =========================
    // STATE
    // =========================

    let activeProtocol = null;
    let authToken = null;

    const TOKEN_KEY = "chat_token";
    const USERNAME_KEY = "chat_username";
    const PROTOCOL_KEY = "chat_protocol";

    // =========================
    // CONTACTS
    // =========================

    function setContactUnread(username, isUnread) {
        const contact = Array.from(contactsList.children)
            .find(item => item.dataset.username === username);

        if (contact) {
            contact.classList.toggle("has-unread", Boolean(isUnread));
        }
    }

    function addContact(username) {

        if (!Protocol.validUsername(username)) return;

        if (username === ChatView.currentUser) return;

        const exists = Array.from(contactsList.children)
            .some(item => item.dataset.username === username);

        if (exists) return;

        const item = document.createElement("li");

        const nameSpan = document.createElement("span");
        nameSpan.className = "contact-name";
        nameSpan.textContent = username;

        const unreadDot = document.createElement("span");
        unreadDot.className = "unread-dot";
        unreadDot.setAttribute("aria-label", "New unseen message");

        item.appendChild(nameSpan);
        item.appendChild(unreadDot);

        item.dataset.username = username;
        item.tabIndex = 0;
        item.setAttribute("role", "button");

        if (ChatView.currentContact === username) {
            item.classList.add("active");
        }

        function openContact() {
            openConversation(username);
        }

        item.addEventListener("click", openContact);

        item.addEventListener("keydown", event => {
            if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                openContact();
            }
        });

        contactsList.appendChild(item);
    }






    // =========================
    // LOAD CONVERSATION HISTORY
    // =========================

    const historyRequests = new Map();

    async function loadConversationHistory(peer) {

        if (!authToken || !peer) return;

        // Avoid starting multiple simultaneous requests
        // for the same contact.
        if (historyRequests.has(peer)) {
            return historyRequests.get(peer);
        }

        const token = authToken;
        const currentUsername = ChatView.currentUser;

        const request = (async () => {

            try {

                const response = await fetch(
                    "/api/history/" + encodeURIComponent(peer),
                    {
                        headers: {
                            "Authorization": "Bearer " + token
                        }
                    }
                );

                if (!response.ok) {
                    throw new Error(
                        "Could not load chat history: " + response.status
                    );
                }

                const data = await response.json();

                // Ignore results belonging to an old login session.
                if (
                    authToken !== token ||
                    ChatView.currentUser !== currentUsername
                ) {
                    return;
                }

                ChatView.mergeHistory(peer, data.messages);

            } catch (error) {

                console.error("History loading failed:", error);

                if (
                    authToken === token &&
                    ChatView.currentUser === currentUsername
                ) {
                    ChatView.showError("Could not load previous messages.");
                }

            } finally {

                historyRequests.delete(peer);
            }

        })();

        historyRequests.set(peer, request);

        return request;
    }


    // Open a conversation and retrieve its previous messages.
    function openConversation(peer) {

        ChatView.open(peer);

        loadConversationHistory(peer);
    }





    // =========================
    // MESSAGE HANDLING
    // =========================

    function handleMessage(message) {

        console.log("Received from server:", message);

        if (message.type === "MSG") {

            addContact(message.from);
            ChatView.addMessage(message);

            if (
                message.from !== ChatView.currentUser &&
                message.from !== ChatView.currentContact
            ) {
                setContactUnread(message.from, true);
            }
        }

        if (message.type === "PRESENCE") {

            if (message.online) {

                addContact(message.user);

            } else {

                const contact = Array.from(contactsList.children)
                    .find(item => item.dataset.username === message.user);

                if (contact) {
                    contactsList.removeChild(contact);
                }
            }
        }

        if (message.type === "ERROR") {

            console.error("Server error:", message.reason);

            ChatView.showError(
                "Message not delivered: " + message.reason
            );
        }
    }

    // =========================
    // SAVE SESSION
    // =========================

    function saveSession(username, token, protocol) {

        localStorage.setItem(TOKEN_KEY, token);
        localStorage.setItem(USERNAME_KEY, username);
        localStorage.setItem(PROTOCOL_KEY, protocol);
    }

    // =========================
    // CLEAR SESSION
    // =========================

    function clearSavedSession() {

        localStorage.removeItem(TOKEN_KEY);
        localStorage.removeItem(USERNAME_KEY);
        localStorage.removeItem(PROTOCOL_KEY);

        authToken = null;
    }

    // =========================
    // CONNECT TO CHAT
    // =========================

    function connectToChat(token, username, protocol) {

        authToken = token;

        ChatView.setCurrentUser(username);

        contactsList.replaceChildren();

        activeProtocol = null;

        loginSection.hidden = true;
        chatSection.hidden = false;

        status.textContent = "Connecting...";

        connectButton.disabled = false;

        // WEBSOCKET

        if (protocol === "ws") {

            WSClient.connect(authToken, handleMessage);

            const socket = WSClient.socket;

            socket.addEventListener("open", () => {

                console.log("WebSocket connected!");

                if (WSClient.socket !== socket) return;

                activeProtocol = "ws";

                status.textContent = "Connected via WebSocket";

                loginSection.hidden = true;
                chatSection.hidden = false;
            });

            socket.addEventListener("error", error => {

                console.error("WebSocket error:", error);

                if (WSClient.socket !== socket) return;

                status.textContent = "WebSocket connection failed.";
            });

            socket.addEventListener("close", event => {

                console.log(
                    "WebSocket closed:",
                    event.code,
                    event.reason
                );

                if (WSClient.socket !== socket) return;

                activeProtocol = null;

                loginSection.hidden = false;
                chatSection.hidden = true;

                ChatView.setCurrentUser(null);

                if (event.code === 1008) {

                    status.textContent =
                        event.reason || "Connection rejected.";

                } else if (event.code === 1006) {

                    status.textContent =
                        "Connection interrupted.";

                } else {

                    status.textContent =
                        "Disconnected from WebSocket.";
                }
            });
        }

        // HTTP + SSE

        else {

            status.textContent = "Connecting via HTTP/SSE...";

            SSEClient.connect(authToken, handleMessage, username);

            const source = SSEClient.source;

            source.onopen = () => {

                if (SSEClient.source !== source) return;

                activeProtocol = "sse";

                status.textContent = "Connected via HTTP/SSE";

                loginSection.hidden = true;
                chatSection.hidden = false;
            };

            source.onerror = () => {

                if (SSEClient.source !== source) return;

                if (activeProtocol === "sse") {

                    status.textContent =
                        "Connection lost. Reconnecting...";

                } else {

                    source.close();

                    status.textContent =
                        "HTTP/SSE connection failed.";

                    loginSection.hidden = false;
                    chatSection.hidden = true;

                    ChatView.setCurrentUser(null);
                }
            };
        }
    }

    // =========================
    // LOGIN
    // =========================

    connectButton.addEventListener("click", async () => {

        const username = usernameInput.value.trim();
        const password = passwordInput.value;
        const selectedProtocol = protocolSelect.value;

        if (!Protocol.validUsername(username)) {
            alert("Username must be 3-20 letters or numbers.");
            return;
        }

        if (!password) {
            alert("Please enter a password.");
            return;
        }

        connectButton.disabled = true;
        status.textContent = "Logging in...";

        try {

            const response = await fetch("/api/login", {

                method: "POST",

                headers: {
                    "Content-Type": "application/json"
                },

                body: JSON.stringify({
                    username: username,
                    password: password
                })
            });

            const data = await response.json();

            if (!response.ok) {
                throw new Error(data.error || "Login failed.");
            }

            saveSession(
                data.username,
                data.token,
                selectedProtocol
            );

            passwordInput.value = "";

            connectToChat(
                data.token,
                data.username,
                selectedProtocol
            );

        } catch (error) {

            console.error("Login failed:", error);

            status.textContent = error.message;

            loginSection.hidden = false;
            chatSection.hidden = true;

            connectButton.disabled = false;
        }
    });

    // =========================
    // REGISTER
    // =========================

    console.log("Attaching register listener...");

    registerButton.addEventListener("click", async () => {

        console.log("Register handler triggered");

        const username = usernameInput.value.trim();
        const password = passwordInput.value;

        if (!Protocol.validUsername(username)) {
            alert("Username must be 3-20 letters or numbers.");
            return;
        }

        if (!password) {
            alert("Please enter a password.");
            return;
        }

        registerButton.disabled = true;
        status.textContent = "Creating account...";

        try {

            console.log("Sending registration request...", username);

            const response = await fetch("/api/register", {

                method: "POST",

                headers: {
                    "Content-Type": "application/json"
                },

                body: JSON.stringify({
                    username: username,
                    password: password
                })
            });

            console.log("Response received:", response.status);

            const data = await response.json();

            console.log("Response data:", data);

            if (!response.ok) {
                throw new Error(data.error || "Registration failed.");
            }

            alert("Account created successfully! You can now log in.");

            status.textContent = "Registration successful. Please log in.";

            passwordInput.value = "";

        } catch (error) {

            console.error("Registration failed:", error);

            status.textContent = error.message;

        } finally {

            registerButton.disabled = false;
        }
    });

    // =========================
    // RESTORE SESSION
    // =========================

    function restoreSession() {

        const savedToken = localStorage.getItem(TOKEN_KEY);
        const savedUsername = localStorage.getItem(USERNAME_KEY);
        const savedProtocol = localStorage.getItem(PROTOCOL_KEY);

        if (!savedToken || !savedUsername) {

            loginSection.hidden = false;
            chatSection.hidden = true;

            status.textContent = "Not connected";

            return;
        }

        authToken = savedToken;

        usernameInput.value = savedUsername;

        protocolSelect.value = savedProtocol || "ws";

        status.textContent = "Restoring session...";

        connectToChat(
            savedToken,
            savedUsername,
            savedProtocol || "ws"
        );
    }

    // =========================
    // LOGOUT
    // =========================

    logoutButton.addEventListener("click", () => {

        activeProtocol = null;

        if (WSClient.socket) {

            const socket = WSClient.socket;

            WSClient.socket = null;

            socket.close();
        }

        if (SSEClient.source) {

            const source = SSEClient.source;

            SSEClient.source = null;

            source.close();
        }

        clearSavedSession();

        ChatView.setCurrentUser(null);

        contactsList.replaceChildren();

        recipientInput.value = "";
        messageInput.value = "";

        loginSection.hidden = false;
        chatSection.hidden = true;

        passwordInput.value = "";

        status.textContent = "Logged out successfully.";
    });

    // =========================
    // SEND MESSAGE
    // =========================

    async function sendMessage() {

        if (!ChatView.currentUser || !activeProtocol) {

            alert("Please connect first.");
            return;
        }

        const recipient = recipientInput.value.trim();
        const body = messageInput.value.trim();

        if (!Protocol.validUsername(recipient)) {
            alert("Enter a valid recipient username.");
            return;
        }

        if (recipient === ChatView.currentUser) {
            alert("Choose another user as recipient.");
            return;
        }

        if (!Protocol.validBody(body)) {
            alert("Message must contain 1-2000 characters.");
            return;
        }

        openConversation(recipient);

        try {

            sendButton.disabled = true;

            let message;

            // WEBSOCKET

            if (activeProtocol === "ws") {

                message = WSClient.send(recipient, body);

                message.from = ChatView.currentUser;
            }

            // HTTP + SSE

            else if (activeProtocol === "sse") {

                const ack = await SSEClient.send(
                    recipient,
                    body
                );

                console.log("========== SSE DEBUG ==========");
                console.log("ACK:", ack);
                console.log("ACK type:", ack.type);
                console.log("ACK ID:", ack.id);
                console.log("================================");

                if (!ack || ack.type !== "ACK") {
                    throw new Error("Invalid ACK received from server.");
                }

                message = {
                    v: 1,
                    type: "MSG",
                    id: ack.id,
                    from: ChatView.currentUser,
                    to: recipient,
                    body: body,
                    ts: Date.now()
                };

            } else {

                throw new Error("Unknown messaging protocol.");
            }

            // Display outgoing message.

            ChatView.addMessage(message);

            messageInput.value = "";

            messageInput.focus();

        } catch (error) {

            console.error("Sending failed:", error);
            console.error("ACTIVE PROTOCOL:", activeProtocol);

            if (activeProtocol === "sse") {

                ChatView.showError(
                    "Message failed after retries."
                );

            } else {

                alert("Failed to send message.");
            }

        } finally {

            sendButton.disabled = false;
        }
    }

    // SEND BUTTON

    sendButton.addEventListener("click", sendMessage);

    // ENTER TO SEND

    messageInput.addEventListener("keydown", event => {

        if (event.key === "Enter" && !event.isComposing) {

            event.preventDefault();

            sendMessage();
        }
    });

    // OPEN SELECTED CONVERSATION

    recipientInput.addEventListener("change", () => {

        const recipient = recipientInput.value.trim();

        if (
            Protocol.validUsername(recipient) &&
            recipient !== ChatView.currentUser
        ) {
            openConversation(recipient);
        }
    });

    // =========================
    // START APPLICATION
    // =========================

    restoreSession();

});
