
console.log("UI.JS FILE LOADED");

document.addEventListener("DOMContentLoaded", () => {

    // DOM elements

    const loginSection = document.getElementById("login-section");
    const chatSection = document.getElementById("chat-section");
    const contactsToggle = document.getElementById("contacts-toggle");
    const contactsDismiss = document.getElementById("contacts-dismiss");
    const settingsButton = document.getElementById("settings-open");
    const settingsDialog = document.getElementById("settings-dialog");
    const mobileLayout = window.matchMedia("(max-width: 700px)");

    function setContactsOpen(open) {
        chatSection.classList.toggle("contacts-open", open);
        contactsToggle.setAttribute("aria-expanded", String(open));
    }

    contactsToggle.addEventListener("click", () => {
        setContactsOpen(!chatSection.classList.contains("contacts-open"));
    });
    contactsDismiss.addEventListener("click", () => {
        setContactsOpen(false);
        contactsToggle.focus({ preventScroll: true });
    });
    chatSection.addEventListener("keydown", event => {
        if (event.key === "Escape" && chatSection.classList.contains("contacts-open")) {
            contactsDismiss.click();
        }
    });
    mobileLayout.addEventListener("change", () => setContactsOpen(false));
    settingsButton.addEventListener("click", () => {
        setContactsOpen(false);
        settingsDialog.showModal();
    });

    const viewport = window.visualViewport;
    if (viewport) {
        const messages = document.getElementById("messages");
        const fitViewport = () => {
            const atBottom = messages.scrollHeight - messages.clientHeight - messages.scrollTop < 32;
            const root = document.documentElement;
            root.style.setProperty("--viewport-height", viewport.height + "px");
            root.style.setProperty("--viewport-top", viewport.offsetTop + "px");
            if (atBottom) messages.scrollTop = messages.scrollHeight;
        };
        viewport.addEventListener("resize", fitViewport);
        viewport.addEventListener("scroll", fitViewport);
        fitViewport();
    }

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

    const encryptionToggle =
        document.getElementById("encryption-toggle");

    const encryptionPassphrase =
        document.getElementById("encryption-passphrase");

    const passphraseSection =
        document.getElementById("passphrase-section");

    const encryptionStatus =
        document.getElementById("encryption-status");


    // Application state

    let activeProtocol = null;
    let authToken = null;

    const TOKEN_KEY = "chat_token";
    const USERNAME_KEY = "chat_username";
    const PROTOCOL_KEY = "chat_protocol";

    const historyRequests = new Map();


    // =========================
    // PER-CHAT ENCRYPTION
    // =========================

    const encryptionSettings = new Map();

    function getEncryptionSettings(peer) {

        if (!encryptionSettings.has(peer)) {

            encryptionSettings.set(peer, {
                enabled: false,
                passphrase: ""
            });
        }

        return encryptionSettings.get(peer);
    }

    function refreshEncryptionControls() {

        const peer = ChatView.currentContact;

        encryptionToggle.disabled = !peer;

        encryptionPassphrase.disabled = !peer;

        if (!peer) {

            encryptionToggle.checked = false;

            encryptionPassphrase.value = "";

            passphraseSection.hidden = true;

            encryptionStatus.textContent =
                "Select a conversation first";

            return;
        }

        const settings = getEncryptionSettings(peer);

        encryptionToggle.checked = settings.enabled;

        encryptionPassphrase.value = settings.passphrase;

        passphraseSection.hidden = !settings.enabled;

        if (!settings.enabled) {

            encryptionStatus.textContent =
                "Encryption disabled for " + peer;

        } else if (!settings.passphrase) {

            encryptionStatus.textContent =
                "Shared passphrase required";

        } else {

            encryptionStatus.textContent =
                "Encryption enabled for " + peer;
        }
    }

    function updateEncryptionSettings() {

        const peer = ChatView.currentContact;

        if (!peer) return;

        const settings = getEncryptionSettings(peer);

        settings.enabled = encryptionToggle.checked;

        settings.passphrase = encryptionPassphrase.value;

        ChatView.setPassphrase(
            peer,
            settings.enabled ? settings.passphrase : ""
        );

        refreshEncryptionControls();
    }

    function resetEncryptionSettings() {

        encryptionSettings.clear();

        ChatView.clearPassphrases();

        encryptionToggle.checked = false;

        encryptionPassphrase.value = "";

        refreshEncryptionControls();
    }

    encryptionToggle.addEventListener(
        "change",
        updateEncryptionSettings
    );

    encryptionPassphrase.addEventListener(
        "input",
        updateEncryptionSettings
    );


    // =========================
    // CONTACTS
    // =========================

    function setContactUnread(username, isUnread) {

        const contact = Array.from(contactsList.children)
            .find(item => item.dataset.username === username);

        if (contact) {

            contact.classList.toggle(
                "has-unread",
                Boolean(isUnread)
            );
        }
    }

    function addContact(username, online, { snapshot = false } = {}) {

        if (!Protocol.validUsername(username)) return;

        if (username === ChatView.currentUser) return;

        const existing = Array.from(contactsList.children)
            .find(item => item.dataset.username === username);

        if (existing) {
            if (!snapshot && typeof online === "boolean") {
                existing.dataset.online = online;
                existing.querySelector(".contact-presence").textContent = online ? "Online" : "Offline";
            }
            return;
        }

        const item = document.createElement("li");

        const nameSpan = document.createElement("span");

        nameSpan.className = "contact-name";

        nameSpan.textContent = username;

        const unreadDot = document.createElement("span");

        unreadDot.className = "unread-dot";

        unreadDot.setAttribute(
            "aria-label",
            "New unseen message"
        );

        const initial = document.createElement("span");
        initial.className = "contact-initial";
        initial.setAttribute("aria-hidden", "true");
        initial.textContent = username.charAt(0).toUpperCase();
        item.append(initial, nameSpan);

        const presence = document.createElement("span");
        presence.className = "contact-presence";
        presence.textContent = online ? "Online" : "Offline";
        item.appendChild(presence);

        item.appendChild(unreadDot);

        item.dataset.username = username;
        item.dataset.online = !!online;

        item.tabIndex = 0;

        item.setAttribute("role", "button");

        if (ChatView.currentContact === username) {

            item.classList.add("active");
        }

        item.addEventListener("click", () => {

            openConversation(username);
        });

        item.addEventListener("keydown", event => {

            if (
                event.key === "Enter" ||
                event.key === " "
            ) {

                event.preventDefault();

                openConversation(username);
            }
        });

        contactsList.appendChild(item);
    }

    async function loadRegisteredContacts(token) {
        try {
            const response = await fetch("/api/users", {
                headers: { Authorization: "Bearer " + token }
            });
            if (!response.ok) throw new Error("HTTP " + response.status);
            const { users } = await response.json();
            if (authToken !== token) return;
            for (const { username, online } of users) {
                addContact(username, online, { snapshot: true });
            }
        } catch (error) {
            if (authToken === token) console.warn("Could not load registered contacts", error);
        }
    }


    // =========================
    // CONVERSATION HISTORY
    // =========================

    async function loadConversationHistory(peer) {

        if (!authToken || !peer) return;

        if (
            activeProtocol === "ws" &&
            WSClient.socket?.readyState !== WebSocket.OPEN
        ) {

            console.log(
                "Offline: history loading postponed."
            );

            return;
        }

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
                        "History request failed: " +
                        response.status
                    );
                }

                const data = await response.json();

                if (
                    authToken !== token ||
                    ChatView.currentUser !== currentUsername
                ) {

                    return;
                }

                ChatView.mergeHistory(
                    peer,
                    data.messages
                );

                if (ChatView.currentContact === peer) {

                    ChatView.clearTemporaryErrors();
                }

            } catch (error) {

                console.error(
                    "History loading failed:",
                    error
                );

                if (
                    authToken !== token ||
                    ChatView.currentUser !== currentUsername ||
                    ChatView.currentContact !== peer
                ) {

                    return;
                }

                if (
                    activeProtocol === "ws" &&
                    WSClient.socket?.readyState !== WebSocket.OPEN
                ) {

                    return;
                }

                ChatView.showError(
                    "Could not load previous messages.",
                    true
                );

            } finally {

                if (historyRequests.get(peer) === request) {

                    historyRequests.delete(peer);
                }
            }

        })();

        historyRequests.set(peer, request);

        return request;
    }

    function openConversation(peer) {
        if (!Protocol.validUsername(peer)) return;

        if (peer === ChatView.currentUser) return;

        if (chatSection.classList.contains("contacts-open")) {
            setContactsOpen(false);
            contactsToggle.focus({ preventScroll: true });
        }
        addContact(peer);

        ChatView.open(peer);

        refreshEncryptionControls();

        loadConversationHistory(peer);
    }


    // =========================
    // HANDLE SERVER MESSAGES
    // =========================

    function handleMessage(message) {

        console.log("Received from server:", message);

        if (message.type === "REPLACED") {

            showReplaced();

            return;
        }

        if (message.type === "MSG") {

            const peer =
                message.from === ChatView.currentUser
                    ? message.to
                    : message.from;

            addContact(peer);

            ChatView.addMessage(message);

            if (
                message.from !== ChatView.currentUser &&
                message.from !== ChatView.currentContact
            ) {

                setContactUnread(message.from, true);
            }
        }

        if (message.type === "ACK") {

            ChatView.markSent(
                message.id,
                message.seq
            );
        }

        if (message.type === "PRESENCE") {

            if (Array.isArray(message.users)) {

                for (const username of message.users) {
                    if (!TeamTests.isTestAccount(username)) addContact(username, true);
                }
            } else if (!TeamTests.isTestAccount(message.user)) {
                addContact(message.user, !!message.online);
            }
        }

        if (message.type === "ERROR") {

            console.error(
                "Server error:",
                message.reason
            );

            if (message.ref_id) {

                ChatView.markFailed(message.ref_id);
            }

            ChatView.showError(
                "Message not delivered: " + message.reason
            );
        }
    }


    // =========================
    // SESSION MANAGEMENT
    // =========================

    function saveSession(username, token, protocol) {

        localStorage.setItem(TOKEN_KEY, token);

        localStorage.setItem(USERNAME_KEY, username);

        localStorage.setItem(PROTOCOL_KEY, protocol);
    }

    function clearSavedSession() {

        localStorage.removeItem(TOKEN_KEY);

        localStorage.removeItem(USERNAME_KEY);

        localStorage.removeItem(PROTOCOL_KEY);

        historyRequests.clear();

        authToken = null;

        resetEncryptionSettings();
    }


    // =========================
    // REPLACED BY ANOTHER CONNECTION
    // =========================

    // The same account opened the chat in another tab or on another
    // device, and the server kept that newer connection. This page
    // stops reconnecting but keeps the saved login; reloading it takes
    // the connection back.

    function showReplaced() {
        settingsDialog.close();

        activeProtocol = null;

        status.textContent =
            "This account is open in another tab or device. " +
            "Reload this page to use it here.";
    }


    // =========================
    // CONNECT TO CHAT
    // =========================

    function connectToChat(token, username, protocol) {
        setContactsOpen(false);

        authToken = token;

        ChatView.setCurrentUser(username);

        contactsList.replaceChildren();
        void loadRegisteredContacts(token);

        activeProtocol = null;

        resetEncryptionSettings();

        loginSection.hidden = true;

        chatSection.hidden = false;

        status.textContent = "Connecting...";

        connectButton.disabled = false;


        // PROTOCOL A - WEBSOCKET

        if (protocol === "ws") {

            activeProtocol = "ws";

            WSClient.onStatus = state => {

                if (authToken !== token) return;

                if (state === "connected") {

                    status.textContent =
                        "Connected via WebSocket";

                    loginSection.hidden = true;

                    chatSection.hidden = false;

                    ChatView.clearTemporaryErrors();

                    const peer = ChatView.currentContact;

                    if (peer) {

                        const previousRequest =
                            historyRequests.get(peer);

                        if (previousRequest) {

                            previousRequest.then(() => {

                                if (
                                    authToken === token &&
                                    ChatView.currentContact === peer
                                ) {

                                    loadConversationHistory(peer);
                                }
                            });

                        } else {

                            loadConversationHistory(peer);
                        }
                    }

                } else if (state === "reconnecting") {

                    status.textContent =
                        "Connection lost. Reconnecting...";

                } else if (state === "replaced") {

                    showReplaced();

                } else if (state === "rejected") {

                    activeProtocol = null;

                    WSClient.disconnect();

                    clearSavedSession();

                    ChatView.setCurrentUser(null);

                    refreshEncryptionControls();

                    loginSection.hidden = false;

                    chatSection.hidden = true;

                    status.textContent =
                        "Connection rejected. Please log in.";
                }
            };

            WSClient.connect(
                authToken,
                handleMessage,
                id => ChatView.markSent(id),
                username
            );
        }


        // PROTOCOL B - HTTP/SSE

        else {

            status.textContent =
                "Connecting via HTTP/SSE...";

            SSEClient.connect(
                authToken,
                handleMessage,
                username
            );

            const source = SSEClient.source;

            source.addEventListener("open", () => {

                if (
                    SSEClient.source !== source ||
                    authToken !== token
                ) return;

                activeProtocol = "sse";

                status.textContent =
                    "Connected via HTTP/SSE";

                loginSection.hidden = true;

                chatSection.hidden = false;

                ChatView.clearTemporaryErrors();

                if (ChatView.currentContact) {

                    loadConversationHistory(
                        ChatView.currentContact
                    );
                }
            });

            source.addEventListener("error", () => {

                if (
                    SSEClient.source !== source ||
                    authToken !== token
                ) return;

                status.textContent =
                    "HTTP/SSE connection lost. Reconnecting...";
            });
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

            alert(
                "Username must be 3-20 letters or numbers."
            );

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
                    username,
                    password
                })
            });

            const data = await response.json();

            if (!response.ok) {

                throw new Error(
                    data.error ||
                    data.reason ||
                    "Login failed."
                );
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

    registerButton.addEventListener("click", async () => {

        const username = usernameInput.value.trim();

        const password = passwordInput.value;

        if (!Protocol.validUsername(username)) {

            alert(
                "Username must be 3-20 letters or numbers."
            );

            return;
        }

        if (password.length < 6) {

            alert(
                "Password must contain at least 6 characters."
            );

            return;
        }

        registerButton.disabled = true;

        status.textContent = "Creating account...";

        try {

            const response = await fetch("/api/register", {

                method: "POST",

                headers: {
                    "Content-Type": "application/json"
                },

                body: JSON.stringify({
                    username,
                    password
                })
            });

            const data = await response.json();

            if (!response.ok) {

                throw new Error(
                    data.error ||
                    data.reason ||
                    "Registration failed."
                );
            }

            alert(
                "Account created successfully! You can now log in."
            );

            status.textContent =
                "Registration successful. Please log in.";

            passwordInput.value = "";

        } catch (error) {

            console.error(
                "Registration failed:",
                error
            );

            status.textContent = error.message;

        } finally {

            registerButton.disabled = false;
        }
    });


    // =========================
    // RESTORE SESSION
    // =========================

    function restoreSession() {

        const savedToken =
            localStorage.getItem(TOKEN_KEY);

        const savedUsername =
            localStorage.getItem(USERNAME_KEY);

        const savedProtocol =
            localStorage.getItem(PROTOCOL_KEY);

        if (!savedToken || !savedUsername) {

            loginSection.hidden = false;

            chatSection.hidden = true;

            status.textContent = "Not connected";

            return;
        }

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
        settingsDialog.close();

        activeProtocol = null;

        WSClient.disconnect();

        SSEClient.disconnect();

        clearSavedSession();

        ChatView.setCurrentUser(null);

        refreshEncryptionControls();

        contactsList.replaceChildren();

        recipientInput.value = "";

        messageInput.value = "";

        document.getElementById("chat-title").textContent =
            "Select a contact";

        loginSection.hidden = false;

        chatSection.hidden = true;

        passwordInput.value = "";

        status.textContent =
            "Logged out successfully.";
    });


    // =========================
    // SHARED ENCRYPTION FUNCTION
    // =========================

    function prepareMessage(peer, plaintext) {

        const settings = getEncryptionSettings(peer);

        if (!settings.enabled) {

            return {

                body: plaintext,

                enc: false,

                nonce: null
            };
        }

        if (!settings.passphrase) {

            throw new Error(
                "Please enter a shared passphrase."
            );
        }

        const encrypted = Crypto.encrypt(
            plaintext,
            settings.passphrase
        );

        return {

            body: encrypted.body,

            enc: true,

            nonce: encrypted.nonce
        };
    }


    // =========================
    // SEND MESSAGE
    // =========================

    async function sendMessage() {

        if (sendButton.disabled) return;

        if (!ChatView.currentUser || !activeProtocol) {

            alert("Please connect first.");

            return;
        }

        const recipient = recipientInput.value.trim();

        const plaintext = messageInput.value;

        if (!Protocol.validUsername(recipient)) {

            alert("Enter a valid recipient username.");

            return;
        }

        if (recipient === ChatView.currentUser) {

            alert("Choose another user as recipient.");

            return;
        }

        if (!plaintext.trim() || !Protocol.validBody(plaintext)) {

            alert(
                "Message must contain 1-2000 characters."
            );

            return;
        }

        openConversation(recipient);

        const sender = ChatView.currentUser;

        const token = authToken;

        const selectedProtocol = activeProtocol;

        try {

            sendButton.disabled = true;

            // Both protocols use the same encryption code.

            const payload = prepareMessage(
                recipient,
                plaintext
            );

            let message;


            // PROTOCOL A

            if (selectedProtocol === "ws") {

                message = WSClient.send(
                    recipient,
                    payload.body,
                    payload.enc,
                    payload.nonce
                );

                message.from = sender;

                message.deliveryStatus = "sending";

                ChatView.addMessage(message);
            }


            // PROTOCOL B

            else if (selectedProtocol === "sse") {

                const ack = await SSEClient.send(

                    recipient,

                    payload.body,

                    null,

                    payload.enc,

                    payload.nonce
                );

                if (
                    authToken !== token ||
                    ChatView.currentUser !== sender
                ) {

                    return;
                }

                if (!ack || ack.type !== "ACK") {

                    throw new Error(
                        "Invalid ACK received from server."
                    );
                }

                message = {

                    v: Protocol.VERSION,

                    type: "MSG",

                    id: ack.id,

                    seq: ack.seq,

                    from: sender,

                    to: recipient,

                    body: payload.body,

                    enc: payload.enc,

                    nonce: payload.nonce,

                    ts: Date.now(),

                    deliveryStatus: "sent"
                };

                ChatView.addMessage(message);

            } else {

                throw new Error(
                    "Unknown messaging protocol."
                );
            }

            // Only clear the original draft.

            if (messageInput.value === plaintext) {

                messageInput.value = "";
            }

        } catch (error) {

            console.error("Sending failed:", error);

            if (authToken === token) {

                ChatView.showError(error.message);
            }

        } finally {

            sendButton.disabled = false;
        }
    }


    // =========================
    // EVENT LISTENERS
    // =========================

    sendButton.addEventListener("pointerdown", event => {
        if (document.activeElement === messageInput) event.preventDefault();
    });

    sendButton.addEventListener(
        "click",
        sendMessage
    );

    messageInput.addEventListener("keydown", event => {

        if (
            event.key === "Enter" &&
            !mobileLayout.matches &&
            !event.shiftKey &&
            !event.isComposing
        ) {

            event.preventDefault();

            sendMessage();
        }
    });

    document.getElementById("recipient-form").addEventListener("submit", event => {
        event.preventDefault();
        const search = document.getElementById("recipient-search");
        const recipient = search.value.trim();
        if (!Protocol.validUsername(recipient) || recipient === ChatView.currentUser) return;
        openConversation(recipient);
        search.value = "";
    });


    // =========================
    // START APPLICATION
    // =========================

    resetEncryptionSettings();

    restoreSession();

});
