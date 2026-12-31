// @vitest-environment node
import { randomBytes } from "node:crypto";

import { describe, expect, it } from "vitest";

import { signPayload, verifySignature } from "./signature";

// Webhook signatures (work FRD, FR-50, NFR-2): the HMAC of the raw bytes,
// compared in constant time.
// Throwaway keys made for each run.
const secret = randomBytes(24).toString("hex");
const otherSecret = randomBytes(24).toString("hex");
const body = new TextEncoder().encode(JSON.stringify({ action: "opened", number: 1 }));

describe("webhook signatures", () => {
  it("accepts GitHub's sha256= signature of the raw body", () => {
    expect(verifySignature(body, signPayload(body, secret), secret)).toBe(true);
    // Upper-case hex from a proxy still matches.
    expect(verifySignature(body, `sha256=${signPayload(body, secret).slice(7).toUpperCase()}`, secret)).toBe(true);
  });

  it("refuses a missing, malformed, wrong-secret or tampered signature", () => {
    expect(verifySignature(body, null, secret)).toBe(false);
    expect(verifySignature(body, "", secret)).toBe(false);
    expect(verifySignature(body, "sha1=abc", secret)).toBe(false);
    expect(verifySignature(body, "sha256=short", secret)).toBe(false);
    expect(verifySignature(body, signPayload(body, otherSecret), secret)).toBe(false);
    const tampered = new TextEncoder().encode(JSON.stringify({ action: "opened", number: 2 }));
    expect(verifySignature(tampered, signPayload(body, secret), secret)).toBe(false);
    expect(verifySignature(body, signPayload(body, secret), "")).toBe(false);
  });
});
