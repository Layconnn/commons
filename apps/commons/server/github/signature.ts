import { createHmac, timingSafeEqual } from "node:crypto";

// Webhook signatures (work TDD, Webhook; FRD FR-50, NFR-2): GitHub sends
// X-Hub-Signature-256 = "sha256=" + the hex HMAC-SHA256 of the raw body with
// the webhook secret. Verified on the raw bytes before anything parses them,
// with a constant-time comparison. Pure (no environment), so unit tests and
// the integration suite sign payloads the same way.

const PREFIX = "sha256=";
const HEX_LENGTH = 64;

export function signPayload(raw: Uint8Array | string, secret: string): string {
  return PREFIX + createHmac("sha256", secret).update(raw).digest("hex");
}

export function verifySignature(raw: Uint8Array, header: string | null | undefined, secret: string): boolean {
  if (!header || !secret) return false;
  const value = header.trim();
  if (!value.startsWith(PREFIX)) return false;
  const given = value.slice(PREFIX.length);
  if (given.length !== HEX_LENGTH || !/^[0-9a-f]+$/i.test(given)) return false;
  const expected = Buffer.from(signPayload(raw, secret).slice(PREFIX.length), "hex");
  const received = Buffer.from(given, "hex");
  // Both are 32 bytes here; timingSafeEqual needs equal lengths.
  return received.length === expected.length && timingSafeEqual(received, expected);
}
