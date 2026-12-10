import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";

const VERSION = "v1";
const NONCE_BYTES = 12;
const TAG_BYTES = 16;

/**
 * Encrypts provider API keys at rest with AES-256-GCM. The key comes from the
 * server's AUTH_SECRET through HKDF, so a database dump alone cannot reveal
 * it. Each value gets a random nonce. The owner's user id is bound in as
 * associated data, so a ciphertext copied to another row does not decrypt.
 */
export interface SecretBox {
  seal(plaintext: string, ownerId: string): string;
  open(sealed: string, ownerId: string): string;
}

export function createSecretBox(serverSecret: string): SecretBox {
  if (serverSecret.length === 0) throw new Error("A server secret is required.");
  const key = Buffer.from(
    hkdfSync("sha256", serverSecret, "openbowl-ai-settings", "provider-api-key-v1", 32),
  );

  return {
    seal(plaintext, ownerId) {
      const nonce = randomBytes(NONCE_BYTES);
      const cipher = createCipheriv("aes-256-gcm", key, nonce);
      cipher.setAAD(Buffer.from(ownerId, "utf8"));
      const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
      const tag = cipher.getAuthTag();
      return `${VERSION}.${Buffer.concat([nonce, tag, ciphertext]).toString("base64")}`;
    },

    open(sealed, ownerId) {
      const [version, payload] = sealed.split(".", 2);
      if (version !== VERSION || !payload) throw new Error("UNSUPPORTED_SECRET_FORMAT");
      const bytes = Buffer.from(payload, "base64");
      if (bytes.length <= NONCE_BYTES + TAG_BYTES) throw new Error("UNSUPPORTED_SECRET_FORMAT");
      const nonce = bytes.subarray(0, NONCE_BYTES);
      const tag = bytes.subarray(NONCE_BYTES, NONCE_BYTES + TAG_BYTES);
      const ciphertext = bytes.subarray(NONCE_BYTES + TAG_BYTES);
      const decipher = createDecipheriv("aes-256-gcm", key, nonce);
      decipher.setAAD(Buffer.from(ownerId, "utf8"));
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
    },
  };
}
