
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

        ChatView.setCurrentUser(username);

        loginSection.hidden = true;
        chatSection.hidden = false;

        status.textContent =
            "Local demo - not connected to server";
    });

    // Create and display a message locally.
    function sendMessage() {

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
        addContact(recipient);
        ChatView.open(recipient);

        // Use Member 4's shared protocol helper.
        const message = Protocol.makeMsg(recipient, body);

        // Mark this as a sent message.
        message.from = ChatView.currentUser;

        // Store and display the message.
        ChatView.addMessage(message);

        messageInput.value = "";
        messageInput.focus();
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

            addContact(recipient);
            ChatView.open(recipient);
        }
    });

});
