import { describe, expect, it } from "vitest";

import { fromBase64, toBase64 } from "./base64";
import { derivePageKey, open, seal } from "./crypto";

// The encrypted relay (knowledge TDD, test plan; NFR-11).

describe("page keys", () => {
  it("derives the same 32-byte key for a page and different keys for different pages or secrets", async () => {
    const a = await derivePageKey("secret-one-123456", "page-1");
    expect(a).toHaveLength(32);
    expect(toBase64(await derivePageKey("secret-one-123456", "page-1"))).toBe(toBase64(a));
    expect(toBase64(await derivePageKey("secret-one-123456", "page-2"))).not.toBe(toBase64(a));
    expect(toBase64(await derivePageKey("secret-two-123456", "page-1"))).not.toBe(toBase64(a));
  });
});

describe("seal and open", () => {
  it("round trips, with a fresh IV each time", async () => {
    const key = await derivePageKey("secret-one-123456", "page-1");
    const bytes = new TextEncoder().encode("a Yjs update");
    const first = await seal(key, bytes);
    const second = await seal(key, bytes);
    expect(first).not.toBe(second);
    expect(new TextDecoder().decode(await open(key, first))).toBe("a Yjs update");
  });

  it("fails with the wrong key or a changed message", async () => {
    const key = await derivePageKey("secret-one-123456", "page-1");
    const other = await derivePageKey("secret-one-123456", "page-2");
    const sealed = await seal(key, new Uint8Array([1, 2, 3]));
    await expect(open(other, sealed)).rejects.toThrow();
    const tampered = fromBase64(sealed);
    tampered[tampered.length - 1] ^= 1;
    await expect(open(key, toBase64(tampered))).rejects.toThrow();
    await expect(open(key, "AAAA")).rejects.toThrow();
  });
});

describe("base64", () => {
  it("round trips large arrays", () => {
    const bytes = new Uint8Array(200_000).map((_, index) => index % 256);
    expect(fromBase64(toBase64(bytes))).toEqual(bytes);
  });
});
