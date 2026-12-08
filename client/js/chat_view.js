
/*
 * Chat View
 *
 * Manages separate conversations for different contacts.
 * Displays sent and received messages with timestamps.
 */

const ChatView = {

    // Store conversations by contact username.
    conversations: {},

    // Currently selected contact.
    currentContact: null,

    // Logged-in username.
    currentUser: null,

    // Set the username of this client.
    setCurrentUser(username) {
        this.currentUser = username;

        // Clear the in-memory conversations when switching accounts.
        this.conversations = {};
        this.currentContact = null;
    },

    // Open a conversation with a specific contact.
    open(contact) {
        if (!contact) return;

        this.currentContact = contact;

        if (!this.conversations[contact]) {
            this.conversations[contact] = [];
        }

        document.getElementById("chat-title").textContent =
            "Chat with " + contact;

        document.getElementById("recipient").value = contact;

        const contactsList = document.getElementById("online-users");

        if (contactsList) {
            Array.from(contactsList.children).forEach(item => {
                const isSelected = item.dataset.username === contact;

                item.classList.toggle("active", isSelected);

                if (isSelected) {
                    item.classList.remove("has-unread");
                }
            });
        }

        this.render();
    },

    // Add one new message without creating duplicates.
    addMessage(msg) {
        if (!msg || msg.type !== "MSG") return;

        const contact = msg.from === this.currentUser
            ? msg.to
            : msg.from;

        if (!contact) return;

        if (!this.conversations[contact]) {
            this.conversations[contact] = [];
        }

        // Prevent duplicate messages using their IDs.
        if (msg.id && this.conversations[contact].some(
            existing => existing.id === msg.id
        )) {
            return;
        }

        this.conversations[contact].push(msg);

        // Keep messages in conversation sequence order when available.
        this.conversations[contact].sort((a, b) => {
            if (Number.isInteger(a.seq) && Number.isInteger(b.seq)) {
                return a.seq - b.seq;
            }

            return 0;
        });

        if (this.currentContact === contact) {
            this.render();
        }
    },

    // Merge messages retrieved from the database.
    // Existing live messages are preserved.
    mergeHistory(contact, messages) {

        if (!contact || !Array.isArray(messages)) return;

        if (!this.conversations[contact]) {
            this.conversations[contact] = [];
        }

        const conversation = this.conversations[contact];

        const existingIds = new Set(
            conversation.map(msg => msg.id)
        );

        messages.forEach(msg => {

            if (!msg || msg.type !== "MSG") return;

            // Only add messages that aren't already displayed.
            if (!existingIds.has(msg.id)) {
                conversation.push(msg);
                existingIds.add(msg.id);
            }
        });

        // Display the conversation in sequence order.
        conversation.sort((a, b) => {

            if (
                Number.isInteger(a.seq) &&
                Number.isInteger(b.seq)
            ) {
                return a.seq - b.seq;
            }

            return 0;
        });

        if (this.currentContact === contact) {
            this.render();
        }
    },

    // Display an error in the current conversation.
    showError(reason) {
        const container = document.getElementById("messages");
        const error = document.createElement("div");

        error.className = "message error";
        error.textContent = "Error: " + reason;

        container.appendChild(error);
        container.scrollTop = container.scrollHeight;
    },

    // Draw the messages for the selected contact.
    render() {
        const container = document.getElementById("messages");

        container.replaceChildren();

        if (!this.currentContact) return;

        const history =
            this.conversations[this.currentContact] || [];

        history.forEach(msg => {

            const bubble = document.createElement("div");

            const isSent = msg.from === this.currentUser;

            bubble.className =
                "message " + (isSent ? "sent" : "received");

            const text = document.createElement("div");
            text.textContent = msg.body;

            const time = document.createElement("span");
            time.className = "message-time";

            const timestamp = Number(msg.ts);

            time.textContent = Number.isFinite(timestamp)
                ? new Date(timestamp).toLocaleTimeString(
                    [], { hour: "2-digit", minute: "2-digit" }
                )
                : "";

            bubble.appendChild(text);
            bubble.appendChild(time);

            container.appendChild(bubble);
        });

        container.scrollTop = container.scrollHeight;
    }
};
