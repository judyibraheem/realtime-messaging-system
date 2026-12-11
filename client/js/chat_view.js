
/*
 * Chat View
 *
 * Supports:
 * - Separate conversations
 * - Conversation history
 * - Duplicate prevention
 * - Sequence ordering
 * - Message delivery status
 * - Per-conversation encryption
 * - Client-side decryption
 */

const ChatView = {

    conversations: Object.create(null),

    currentContact: null,

    currentUser: null,

    passphrases: new Map(),


    // =========================
    // SET CURRENT USER
    // =========================

    setCurrentUser(username) {

        this.currentUser = username;

        this.conversations = Object.create(null);

        this.currentContact = null;

        this.passphrases.clear();

        this.render();
    },


    // =========================
    // ENCRYPTION SETTINGS
    // =========================

    setPassphrase(peer, passphrase) {

        if (!peer) return;

        if (passphrase) {

            this.passphrases.set(
                peer,
                passphrase
            );

        } else {

            this.passphrases.delete(peer);
        }

        if (this.currentContact === peer) {

            this.render();
        }
    },

    clearPassphrases() {

        this.passphrases.clear();

        this.render();
    },


    // =========================
    // OPEN CONVERSATION
    // =========================

    open(contact) {

        if (!contact) return;

        this.currentContact = contact;

        if (!this.conversations[contact]) {

            this.conversations[contact] = [];
        }

        document.getElementById("chat-title").textContent =
            "Chat with " + contact;

        document.getElementById("recipient").value =
            contact;

        const contactsList =
            document.getElementById("online-users");

        if (contactsList) {

            Array.from(contactsList.children)
                .forEach(item => {

                    const isSelected =
                        item.dataset.username === contact;

                    item.classList.toggle(
                        "active",
                        isSelected
                    );

                    if (isSelected) {

                        item.classList.remove(
                            "has-unread"
                        );
                    }
                });
        }

        this.render();
    },


    // =========================
    // SORT CONVERSATION
    // =========================

    sortConversation(contact) {

        const conversation =
            this.conversations[contact];

        if (!conversation) return;

        conversation.sort((a, b) => {

            const aHasSeq = Number.isInteger(a.seq);

            const bHasSeq = Number.isInteger(b.seq);

            if (aHasSeq && bHasSeq) {

                return a.seq - b.seq;
            }

            if (aHasSeq) return -1;

            if (bHasSeq) return 1;

            return Number(a.ts || 0) -
                   Number(b.ts || 0);
        });
    },


    // =========================
    // ADD MESSAGE
    // =========================

    addMessage(msg) {

        if (!msg || msg.type !== "MSG") return;

        const contact =
            msg.from === this.currentUser
                ? msg.to
                : msg.from;

        if (!contact) return;

        if (!this.conversations[contact]) {

            this.conversations[contact] = [];
        }

        const conversation =
            this.conversations[contact];

        const existing = msg.id
            ? conversation.find(
                item => item.id === msg.id
            )
            : null;

        if (existing) {

            // Update an existing message when
            // server metadata becomes available.

            if (Number.isInteger(msg.seq)) {

                Object.assign(existing, msg);

                if (existing.from === this.currentUser) {

                    existing.deliveryStatus = "sent";
                }
            }

        } else {

            const message = { ...msg };

            if (
                message.from === this.currentUser &&
                !message.deliveryStatus
            ) {

                message.deliveryStatus =
                    Number.isInteger(message.seq)
                        ? "sent"
                        : "sending";
            }

            conversation.push(message);
        }

        this.sortConversation(contact);

        if (this.currentContact === contact) {

            this.render();
        }
    },


    // =========================
    // MERGE HISTORY
    // =========================

    mergeHistory(contact, messages) {

        if (
            !contact ||
            !Array.isArray(messages)
        ) {

            return;
        }

        if (!this.conversations[contact]) {

            this.conversations[contact] = [];
        }

        const conversation =
            this.conversations[contact];

        const existingMessages = new Map(
            conversation.map(
                msg => [msg.id, msg]
            )
        );

        for (const msg of messages) {

            if (!msg || msg.type !== "MSG") {

                continue;
            }

            const existing =
                existingMessages.get(msg.id);

            if (existing) {

                Object.assign(existing, msg);

                if (existing.from === this.currentUser) {

                    existing.deliveryStatus = "sent";
                }

            } else {

                const message = { ...msg };

                if (message.from === this.currentUser) {

                    message.deliveryStatus = "sent";
                }

                conversation.push(message);

                existingMessages.set(
                    message.id,
                    message
                );
            }
        }

        this.sortConversation(contact);

        if (this.currentContact === contact) {

            this.render();
        }
    },


    // =========================
    // MARK MESSAGE AS SENT
    // =========================

    markSent(id, seq = null) {

        if (!id) return;

        for (const contact of Object.keys(
            this.conversations
        )) {

            const message =
                this.conversations[contact]
                    .find(item => item.id === id);

            if (!message) continue;

            if (message.from !== this.currentUser) {

                continue;
            }

            message.deliveryStatus = "sent";

            if (Number.isInteger(seq)) {

                message.seq = seq;
            }

            this.sortConversation(contact);

            if (this.currentContact === contact) {

                this.render();
            }

            return;
        }
    },


    // =========================
    // MARK FAILED MESSAGE
    // =========================

    markFailed(id) {

        if (!id) return;

        for (const contact of Object.keys(
            this.conversations
        )) {

            const message =
                this.conversations[contact]
                    .find(item => item.id === id);

            if (!message) continue;

            message.deliveryStatus = "failed";

            if (this.currentContact === contact) {

                this.render();
            }

            return;
        }
    },


    // =========================
    // DISPLAY ERROR
    // =========================

    showError(reason, temporary = false) {

        const container =
            document.getElementById("messages");

        const error = document.createElement("div");

        error.className = "message error";

        if (temporary) {

            error.classList.add("temporary-error");
        }

        error.textContent = "Error: " + reason;

        container.appendChild(error);

        container.scrollTop = container.scrollHeight;
    },


    // =========================
    // CLEAR TEMPORARY ERRORS
    // =========================

    clearTemporaryErrors() {

        const container =
            document.getElementById("messages");

        container.querySelectorAll(
            ".temporary-error"
        ).forEach(error => error.remove());
    },


    // =========================
    // DECRYPT MESSAGE FOR DISPLAY
    // =========================

    getDisplayBody(msg) {

        if (msg.enc !== true) {

            return msg.body;
        }

        const peer =
            msg.from === this.currentUser
                ? msg.to
                : msg.from;

        const passphrase =
            this.passphrases.get(peer);

        if (!passphrase) {

            return "🔒 Encrypted message — enter shared passphrase";
        }

        if (
            typeof Crypto === "undefined" ||
            typeof Crypto.decrypt !== "function"
        ) {

            return "🔒 Encryption library unavailable";
        }

        // Decrypt only for display.
        // The original stored body remains ciphertext.

        const plaintext = Crypto.decrypt(
            msg.body,
            msg.nonce,
            passphrase
        );

        if (plaintext === null) {

            return "🔒 Cannot decrypt (wrong passphrase or invalid message)";
        }

        return "🔒 " + plaintext;
    },


    // =========================
    // RENDER CONVERSATION
    // =========================

    render() {

        const container =
            document.getElementById("messages");

        const scrollTop = container.scrollTop;
        const followLatest = container.dataset.contact !== this.currentContact ||
            container.scrollHeight - container.clientHeight - scrollTop < 32;
        container.dataset.contact = this.currentContact ?? "";
        container.replaceChildren();

        if (!this.currentContact) return;

        const history =
            this.conversations[this.currentContact] || [];

        for (const msg of history) {

            const bubble = document.createElement("div");

            const isSent =
                msg.from === this.currentUser;

            bubble.className =
                "message " +
                (isSent ? "sent" : "received");

            const text = document.createElement("div");

            text.textContent =
                this.getDisplayBody(msg);

            text.style.overflowWrap = "anywhere";

            text.style.whiteSpace = "pre-wrap";

            bubble.appendChild(text);


            // Encryption indicator.

            if (msg.enc === true) {

                const encryptionLabel =
                    document.createElement("small");

                encryptionLabel.className =
                    "encryption-label";

                encryptionLabel.textContent =
                    "Encrypted message";

                encryptionLabel.style.display = "block";

                encryptionLabel.style.fontSize = "10px";

                encryptionLabel.style.opacity = "0.75";

                bubble.appendChild(encryptionLabel);
            }


            // Timestamp.

            const time = document.createElement("span");

            time.className = "message-time";

            const timestamp = Number(msg.ts);

            time.textContent =
                Number.isFinite(timestamp)
                    ? new Date(timestamp).toLocaleTimeString(
                        [],
                        {
                            hour: "2-digit",
                            minute: "2-digit"
                        }
                    )
                    : "";

            bubble.appendChild(time);


            // Delivery status for outgoing messages.

            if (isSent) {

                const delivery =
                    document.createElement("small");

                delivery.className = "delivery-status";

                delivery.style.display = "block";

                delivery.style.fontSize = "10px";

                delivery.style.opacity = "0.8";

                if (msg.deliveryStatus === "failed") {

                    delivery.textContent = "Not delivered";

                } else if (
                    msg.deliveryStatus === "sent" ||
                    Number.isInteger(msg.seq)
                ) {

                    delivery.textContent = "✓ Sent";

                } else {

                    delivery.textContent = "Sending...";
                }

                bubble.appendChild(delivery);
            }

            container.appendChild(bubble);
        }

        container.scrollTop = followLatest ? container.scrollHeight : scrollTop;
    }
};
