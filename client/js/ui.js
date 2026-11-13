
/*
 * CSEN 503 - Member 4
 * Chat Interface Controller
 *
 * Local demonstration only.
 * Network communication will be integrated later.
 */

document.addEventListener("DOMContentLoaded", () => {

    const loginSection =
        document.getElementById("login-section");

    const chatSection =
        document.getElementById("chat-section");

    const usernameInput =
        document.getElementById("username");

    const connectButton =
        document.getElementById("connect-btn");

    const status =
        document.getElementById("connection-status");

    const recipientInput =
        document.getElementById("recipient");

    const messageInput =
        document.getElementById("message-input");

    const sendButton =
        document.getElementById("send-btn");

    const contactsList =
        document.getElementById("online-users");

    const protocolSelect =
        document.getElementById("protocol-select");

    // Add a contact to the sidebar.
    function addContact(username) {

        if (!Protocol.validUsername(username)) {
            return;
        }

        if (username === ChatView.currentUser) {
            return;
        }

        const exists = Array.from(
            contactsList.children
        ).some(item => item.dataset.username === username);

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

    // Log in locally.
    connectButton.addEventListener("click", () => {

        const username = usernameInput.value.trim();

        if (!Protocol.validUsername(username)) {
            alert("Username must be 3-20 letters or numbers.");
            return;
        }

        const selectedProtocol = protocolSelect.value;
    
        ChatView.setCurrentUser(username);

        const client = selectedProtocol === "ws" ? WSClient : SSEClient;

        client.connect(username, message => {
            console.log("Received from server:", message);
            if (message.type === "MSG") {
        addContact(message.from);
        ChatView.addMessage(message);
    }
     if (message.type === "PRESENCE") {
        if (message.online) {
            addContact(message.user);
        }
        else {
            const contact = Array.from(
                contactsList.children
            ).find(item => item.dataset.username === message.user);
            if (contact) {
                contactsList.removeChild(contact);
            }
        }}
        if (message.type === "ERROR") {
    console.error("Delivery error:", message.reason);

    ChatView.showError(
        "Message not delivered: " + message.reason
    );
}
        });



        loginSection.hidden = true;
        chatSection.hidden = false;

        if (selectedProtocol === "ws") {
    status.textContent = "Connecting via WebSocket...";

    WSClient.socket.onopen = () => {
        status.textContent = "Connected via WebSocket";
        console.log("WebSocket connection established!");
    };

    WSClient.socket.onclose = () => {
        status.textContent = "Disconnected from WebSocket";
    };

    WSClient.socket.onerror = error => {
        console.error("WebSocket error:", error);
        status.textContent = "WebSocket connection error";
    };
} else {
    status.textContent = "Connecting via HTTP/SSE...";

    SSEClient.source.onopen = () => {
        status.textContent = "Connected via HTTP/SSE";
    };

    SSEClient.source.onerror = () => {
        status.textContent = "Reconnecting via HTTP/SSE...";
    };
}

   



    });

    // Create and display a message locally.
    async function sendMessage() {

        if (!ChatView.currentUser) {
            alert("Please enter your username first.");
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

        // Open the correct conversation.
        ChatView.open(recipient);

        // Use Member 4's shared protocol helper.
                // Send the message through HTTP POST.
        try {
            sendButton.disabled = true;

            const selectedProtocol = protocolSelect.value;

let message;

if (selectedProtocol === "ws") {
    // WebSocket sends through the persistent connection.
    message = WSClient.send(recipient, body);
    message.from = ChatView.currentUser;
} else {
    // HTTP/SSE sends through HTTP POST.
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

        // Store and display the message.
        ChatView.addMessage(message);

        messageInput.value = "";
        messageInput.focus();
    }
    catch (error) {
            console.error("Sending failed:", error);
            alert("Failed to send message.");

        } finally {
            sendButton.disabled = false;
        }
    }

    sendButton.addEventListener("click", sendMessage);

    // Press Enter to send a message.
    messageInput.addEventListener("keydown", event => {
        if (event.key === "Enter" && !event.isComposing) {
            event.preventDefault();
            sendMessage();
        }
    });

    // Open an existing conversation when recipient changes.
    recipientInput.addEventListener("change", () => {

        const recipient = recipientInput.value.trim();

        if (Protocol.validUsername(recipient) &&
            recipient !== ChatView.currentUser) {

        

            ChatView.open(recipient);
        }
    });

});
