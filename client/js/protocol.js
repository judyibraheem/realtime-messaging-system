
 //Shared message creation helpers for the browser.


const Protocol = {

    VERSION: 1,

    // Generate a unique message ID.
    makeId() {
        if (typeof crypto !== "undefined" &&
            typeof crypto.randomUUID === "function") {
            return crypto.randomUUID();
        }

        return Date.now().toString(36) + "-" +
               Math.random().toString(36).slice(2);
    },

    // Create a chat message.
    makeMsg(to, body) {
        return {
            v: this.VERSION,
            type: "MSG",
            id: this.makeId(),
            to: to,
            body: body,
            ts: Date.now()
        };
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

            if (message === null ||
                typeof message !== "object" ||
                Array.isArray(message)) {
                return null;
            }

            return message;

        } catch (error) {
            return null;
        }
    },

    // Check whether a username follows the protocol rules.
    validUsername(username) {
        return typeof username === "string" &&
               /^[A-Za-z0-9]{3,20}$/.test(username);
    },

    // Check whether a message body is valid.
    validBody(body) {
        return typeof body === "string" &&
               body.length >= 1 &&
               body.length <= 2000;
    }
};
