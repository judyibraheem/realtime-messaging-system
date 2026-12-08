
const Crypto = {

    // Convert bytes to Base64.

    encodeBase64(bytes) {

        let binary = "";

        for (const byte of bytes) {

            binary += String.fromCharCode(byte);
        }

        return btoa(binary);
    },


    // Convert Base64 to bytes.

    decodeBase64(text) {

        const binary = atob(text);

        return Uint8Array.from(
            binary,
            char => char.charCodeAt(0)
        );
    },


    // Derive a 32-byte encryption key.

    deriveKey(passphrase) {

        const bytes = new TextEncoder().encode(
            passphrase
        );

        return nacl.hash(bytes).slice(0, 32);
    },


    // Encrypt plaintext.

    encrypt(text, passphrase) {

        if (
            typeof passphrase !== "string" ||
            !passphrase.length
        ) {

            throw new Error(
                "Passphrase is required."
            );
        }

        const key = this.deriveKey(passphrase);

        const nonce = nacl.randomBytes(24);

        const message = new TextEncoder().encode(text);

        const encrypted = nacl.secretbox(
            message,
            nonce,
            key
        );

        return {

            body: this.encodeBase64(encrypted),

            nonce: this.encodeBase64(nonce)
        };
    },


    // Decrypt ciphertext.

    decrypt(body, nonce, passphrase) {

        try {

            if (
                typeof passphrase !== "string" ||
                !passphrase.length
            ) {

                return null;
            }

            const key = this.deriveKey(passphrase);

            const encrypted =
                this.decodeBase64(body);

            const nonceBytes =
                this.decodeBase64(nonce);

            const decrypted = nacl.secretbox.open(
                encrypted,
                nonceBytes,
                key
            );

            if (!decrypted) {

                return null;
            }

            return new TextDecoder(
                "utf-8",
                { fatal: true }
            ).decode(decrypted);

        } catch (error) {

            return null;
        }
    }
};
