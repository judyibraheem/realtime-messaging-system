
/*
 * CSEN 503 - Member 4
 * Chat Interface Controller
 * WebSocket + HTTP/SSE integration
 */

document.addEventListener("DOMContentLoaded", () => {

    const loginSection = document.getElementById("login-section");
    const chatSection = document.getElementById("chat-section");
    const usernameInput = document.getElementById("username");
    const passwordInput = document.getElementById("password");
    const connectButton = document.getElementById("connect-btn");
    const status = document.getElementById("connection-status");
    const recipientInput = document.getElementById("recipient");
    const messageInput = document.getElementById("message-input");
    const sendButton = document.getElementById("send-btn");
    const contactsList = document.getElementById("online-users");
    const protocolSelect = document.getElementById("protocol-select");

    let activeProtocol = null;
    let authToken = null;

    // Add an online contact to the sidebar.
    function addContact(username) {
        if (!Protocol.validUsername(username)) return;
        if (username === ChatView.currentUser) return;

        const exists = Array.from(contactsList.children)
            .some(item => item.dataset.username === username);

        if (exists) return;

        const item = document.createElement("li");
        item.textContent = username;
        item.dataset.username = username;
        item.tabIndex = 0;
        item.setAttribute("role", "button");

        function openContact() {
            ChatView.open(username);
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

    // Handle messages from either protocol.
    function handleMessage(message) {
        console.log("Received from server:", message);

        if (message.type === "MSG") {
            addContact(message.from);
            ChatView.addMessage(message);
        }

        if (message.type === "PRESENCE") {
            if (message.online) {
                addContact(message.user);
            } else {
                const contact = Array.from(contactsList.children)
                    .find(item =>
                        item.dataset.username === message.user
                    );

                if (contact) {
                    contactsList.removeChild(contact);
                }
            }
        }

        if (message.type === "ERROR") {
    console.error("Server error:", message.reason);

    // WebSocket displays server errors directly.
    // SSE handles failures through its retry mechanism.
    if (activeProtocol === "ws") {
        ChatView.showError(
            "Message not delivered: " + message.reason
        );
    }
}
    }

    // Connect to the selected protocol.
    connectButton.addEventListener("click", async() => {

        const username = usernameInput.value.trim();
        const password = passwordInput.value;

        if (!Protocol.validUsername(username)) {
            alert("Username must be 3-20 letters or numbers.");
            return;
        }

        const selectedProtocol = protocolSelect.value;

connectButton.disabled = true;
status.textContent = "Logging in...";

try {
    // Authenticate the user first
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
        throw new Error(data.error || "Login failed");
    }

    // Save the username and token returned by the server
    authToken = data.token;

    ChatView.setCurrentUser(data.username);

    // Clear contacts from any previous session
    contactsList.replaceChildren();

    status.textContent = "Connecting...";

} catch (error) {
    console.error("Login failed:", error);

    status.textContent = error.message;

    connectButton.disabled = false;
    return;
}

        // Clear contacts from any previous session.
        contactsList.replaceChildren();

        if (selectedProtocol === "ws") {

            
            WSClient.connect(authToken, handleMessage);

            const socket = WSClient.socket;

            socket.addEventListener("open", () => {
                console.log("WebSocket connected!");

                activeProtocol = "ws";

                status.textContent = "Connected via WebSocket";

                loginSection.hidden = true;
                chatSection.hidden = false;

                connectButton.disabled = false;
            });

            socket.addEventListener("error", error => {
                console.error("WebSocket error:", error);

                status.textContent =
                    "Connection failed. Username may already be in use.";

                loginSection.hidden = false;
                chatSection.hidden = true;

                connectButton.disabled = false;
            });

            socket.addEventListener("close", event => {
                console.log(
                    "WebSocket closed:",
                    event.code,
                    event.reason
                );

                // Ignore events from an older socket.
                if (WSClient.socket !== socket) return;

                activeProtocol = null;

                loginSection.hidden = false;
                chatSection.hidden = true;

                ChatView.setCurrentUser(null);

                connectButton.disabled = false;

                if (event.code === 1008) {
                    status.textContent =
                        event.reason || "Connection rejected";
                } else if (event.code === 1006) {
                    status.textContent =
                        "Connection rejected or interrupted. " +
                        "Username may already be in use.";
                } else {
                    status.textContent =
                        "Disconnected from WebSocket";
                }
            });

        
} else {
    activeProtocol = null;

    status.textContent = "Connecting via HTTP/SSE...";
    loginSection.hidden = false;
    chatSection.hidden = true;

    SSEClient.connect(authToken, handleMessage);

    const source = SSEClient.source;

    source.onopen = () => {
        if (SSEClient.source !== source) return;

        activeProtocol = "sse";
        status.textContent = "Connected via HTTP/SSE";

        loginSection.hidden = true;
        chatSection.hidden = false;
        connectButton.disabled = false;
    };

    source.onerror = () => {
        if (SSEClient.source !== source) return;

        if (activeProtocol === "sse") {
            status.textContent = "HTTP/SSE connection lost. Reconnecting...";
        } else {
            source.close();
            status.textContent = "HTTP/SSE connection failed. Username may already be in use.";
            loginSection.hidden = false;
            chatSection.hidden = true;
        }

        connectButton.disabled = false;
    };
}

    });

    // Send a message using the active protocol.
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

        ChatView.open(recipient);

        try {
            sendButton.disabled = true;

            let message;

            if (activeProtocol === "ws") {

                message = WSClient.send(recipient, body);

                // Required for outgoing message rendering.
                message.from = ChatView.currentUser;

            } else {

                const result = await SSEClient.send(recipient, body);

                if (!result.ok) {
                    alert("Message could not be delivered.");
                    return;
                }

                message = {
                    v: 1,
                    type: "MSG",
                    id: result.id,
                    from: ChatView.currentUser,
                    to: recipient,
                    body: body,
                    ts: Date.now()
                };
            }

            // Display the outgoing message.
            ChatView.addMessage(message);

            messageInput.value = "";
            messageInput.focus();

        } catch (error) {
    console.error("Sending failed:", error);

    if (activeProtocol === "sse") {
        ChatView.showError("Message failed after retries.");
    } else {
        alert("Failed to send message.");
    }

    } finally {
            sendButton.disabled = false;
        }
    }

    sendButton.addEventListener("click", sendMessage);

    // Enter sends a message.
    messageInput.addEventListener("keydown", event => {
        if (event.key === "Enter" && !event.isComposing) {
            event.preventDefault();
            sendMessage();
        }
    });

    // Open the selected conversation.
    recipientInput.addEventListener("change", () => {

        const recipient = recipientInput.value.trim();

        if (
            Protocol.validUsername(recipient) &&
            recipient !== ChatView.currentUser
        ) {
            ChatView.open(recipient);
        }
    });

});
