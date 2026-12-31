import { fromBase64, toBase64 } from "./base64";

// The encrypted relay (knowledge TDD, "Why encrypt on the relay"; NFR-11).
// Document changes and cursors on a page channel are sealed with AES-256-GCM
// under a per-page key, so Ably carries ciphertext and ids only. The key is
// HKDF-SHA256(JWT_SECRET, salt "commons-doc-v1", info pageId), derived on the
// server and handed to readers by pageDoc.session. Web Crypto only, so the
// browser and the server share this module.

const SALT = new TextEncoder().encode("commons-doc-v1");
const IV_BYTES = 12;

function subtle(): SubtleCrypto {
  const api = globalThis.crypto?.subtle;
  if (!api) throw new Error("Web Crypto is not available.");
  return api;
}

// Server only: the raw 32-byte key for a page.
export async function derivePageKey(secret: string, pageId: string): Promise<Uint8Array> {
  const base = await subtle().importKey("raw", new TextEncoder().encode(secret), "HKDF", false, ["deriveBits"]);
  const bits = await subtle().deriveBits({ name: "HKDF", hash: "SHA-256", salt: SALT, info: new TextEncoder().encode(pageId) }, base, 256);
  return new Uint8Array(bits);
}

const imported = new Map<string, Promise<CryptoKey>>();

function aesKey(key: Uint8Array): Promise<CryptoKey> {
  const id = toBase64(key);
  let found = imported.get(id);
  if (!found) {
    found = subtle().importKey("raw", key as BufferSource, "AES-GCM", false, ["encrypt", "decrypt"]);
    imported.set(id, found);
    // A tab opens a few pages; keep the cache small.
    if (imported.size > 16) imported.delete(imported.keys().next().value as string);
  }
  return found;
}

// iv (12 bytes) followed by the ciphertext and tag, as base64.
export async function seal(key: Uint8Array, bytes: Uint8Array): Promise<string> {
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const cipher = new Uint8Array(await subtle().encrypt({ name: "AES-GCM", iv }, await aesKey(key), bytes as BufferSource));
  const out = new Uint8Array(IV_BYTES + cipher.length);
  out.set(iv, 0);
  out.set(cipher, IV_BYTES);
  return toBase64(out);
}

// Throws when the key is wrong or the message was changed.
export async function open(key: Uint8Array, sealed: string): Promise<Uint8Array> {
  const bytes = fromBase64(sealed);
  if (bytes.length <= IV_BYTES) throw new Error("Sealed message too short.");
  const plain = await subtle().decrypt({ name: "AES-GCM", iv: bytes.subarray(0, IV_BYTES) as BufferSource }, await aesKey(key), bytes.subarray(IV_BYTES) as BufferSource);
  return new Uint8Array(plain);
}
