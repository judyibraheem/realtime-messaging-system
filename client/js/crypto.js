/*
 * M1.4 - Symmetric end-to-end encryption
 */

const Crypto = {

    // Generate a 32-byte key from the passphrase.
    deriveKey(pass) {
        const bytes = nacl.util.decodeUTF8(pass);
        return nacl.hash(bytes).slice(0, 32);
    },

    // Encrypt a message.
    encrypt(text, pass) {

        if (typeof pass !== "string" || !pass.length) {
            throw new Error("Passphrase is required.");
        }

        const key = this.deriveKey(pass);

        const nonce = nacl.randomBytes(24);

        const message = nacl.util.decodeUTF8(text);

        const encrypted = nacl.secretbox(
            message,
            nonce,
            key
        );

        return {
            body: nacl.util.encodeBase64(encrypted),
            nonce: nacl.util.encodeBase64(nonce)
        };
    },

    // Decrypt a message.
    decrypt(body, nonce, pass) {

        try {

            if (typeof pass !== "string" || !pass.length) {
                return null;
            }

            const key = this.deriveKey(pass);

            const encrypted =
                nacl.util.decodeBase64(body);

            const nonceBytes =
                nacl.util.decodeBase64(nonce);

            const decrypted = nacl.secretbox.open(
                encrypted,
                nonceBytes,
                key
            );

            if (!decrypted) {
                return null;
            }

            return nacl.util.encodeUTF8(decrypted);

        } catch (error) {

            return null;
        }
    }
};