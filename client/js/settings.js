
const ChatSettings = {
    username: "",
    protocol: "B",

    setUsername(username) {
        const cleaned = username.trim();

        if (!cleaned) {
            throw new Error("Username cannot be empty");
        }

        this.username = cleaned;
    },

    setProtocol(protocol) {
        if (protocol !== "A" && protocol !== "B") {
            throw new Error("Invalid protocol");
        }

        this.protocol = protocol;
    },

    getUsername() {
        return this.username;
    },

    getProtocol() {
        return this.protocol;
    }
};
