import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";

import { env } from "../env";

// Sealed secrets (H7 TDD, Foundation; FRD FR-5, NFR-3): SSO client secrets
// and webhook signing secrets. AES-256-GCM with a random 12-byte IV and a key
// per purpose, derived with HKDF from SECRETS_ENCRYPTION_KEY, or from
// JWT_SECRET with the label "commons-secrets-v1:<purpose>" while that is not
// set (rotating JWT_SECRET then means re-entering SSO secrets and rotating
// webhook secrets). Format: "v1:<iv>.<tag>.<data>", base64url. A value
// sealed for one purpose never opens under another. Tokens are never sealed:
// only their SHA-256 hash is stored (tokens.ts). totp.ts keeps its own sealing.

export type SealPurpose = "sso-client-secret" | "webhook-secret";

function keyFor(purpose: SealPurpose): Buffer {
  if (env.SECRETS_ENCRYPTION_KEY) {
    return Buffer.from(hkdfSync("sha256", env.SECRETS_ENCRYPTION_KEY, "commons-secrets", `commons-secrets-v1:${purpose}`, 32));
  }
  return Buffer.from(hkdfSync("sha256", env.JWT_SECRET, "commons-jwt-derived", `commons-secrets-v1:${purpose}`, 32));
}

export function seal(plain: string, purpose: SealPurpose): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keyFor(purpose), iv);
  cipher.setAAD(Buffer.from(purpose, "utf8"));
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return `v1:${[iv, cipher.getAuthTag(), data].map((part) => part.toString("base64url")).join(".")}`;
}

// Throws when the value was sealed for another purpose, under another key, or was changed.
export function unseal(sealed: string, purpose: SealPurpose): string {
  if (!sealed.startsWith("v1:")) throw new Error("Unknown sealed value format.");
  const [iv, tag, data] = sealed.slice(3).split(".");
  if (!iv || !tag || data === undefined) throw new Error("Unknown sealed value format.");
  const decipher = createDecipheriv("aes-256-gcm", keyFor(purpose), Buffer.from(iv, "base64url"));
  decipher.setAAD(Buffer.from(purpose, "utf8"));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(data, "base64url")), decipher.final()]).toString("utf8");
}
