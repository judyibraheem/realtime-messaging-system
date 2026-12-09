
// Shared message creation helpers for the browser.

const Protocol = {

    VERSION: 1,

    // Generate a unique message ID.
    // Also works on phones using local HTTP.

    makeId() {

        if (
            typeof crypto !== "undefined" &&
            typeof crypto.randomUUID === "function"
        ) {
            return crypto.randomUUID();
        }

        return Date.now().toString(36) + "-" +
               Math.random().toString(36).slice(2);
    },

    // Create a normal or encrypted chat message.

    makeMsg(to, body, enc = false, nonce = null) {

        const message = {

            v: this.VERSION,

            type: "MSG",

            id: this.makeId(),

            to: to,

            body: body,

            ts: Date.now()
        };

        if (enc) {

            message.enc = true;

            message.nonce = nonce;
        }

        return message;
    },

    // Create a HELLO message.

    makeHello(username) {

        return {

            v: this.VERSION,

            type: "HELLO",

            username: username
        };
    },

    // Convert a message object into JSON text.

    encode(message) {

        return JSON.stringify(message);
    },

    // Convert JSON text into a message object.

    decode(rawText) {

        try {

            const message = JSON.parse(rawText);

            if (
                message === null ||
                typeof message !== "object" ||
                Array.isArray(message)
            ) {

                return null;
            }

            return message;

        } catch (error) {

            return null;
        }
    },

    // Validate username.

    validUsername(username) {

        return typeof username === "string" &&
               /^[A-Za-z0-9]{3,20}$/.test(username);
    },

    // Validate plaintext body.
    // Array.from counts Unicode code points,
    // including emojis.

    validBody(body) {

        if (typeof body !== "string") {

            return false;
        }

        const length = Array.from(body).length;

        return length >= 1 && length <= 2000;
    }
};
