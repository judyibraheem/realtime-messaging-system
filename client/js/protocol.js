

const Protocol = {

    VERSION: 1,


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


    makeHello(username) {

        return {

            v: this.VERSION,

            type: "HELLO",

            username: username
        };
    },


    encode(message) {

        return JSON.stringify(message);
    },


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


    validUsername(username) {

        return typeof username === "string" &&
               /^[A-Za-z0-9]{3,20}$/.test(username);
    },


    validBody(body) {

        if (typeof body !== "string") {

            return false;
        }

        const length = Array.from(body).length;

        return length >= 1 && length <= 2000;
    }
};
