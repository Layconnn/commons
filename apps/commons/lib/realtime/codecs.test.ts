import { describe, expect, it } from "vitest";

import { decodeDraftKey, decodeMessageCursor, directKindFor, directParticipants, dmKey, encodeDraftKey, encodeMessageCursor } from "./codecs";
import { GROUP_MAX, MAX_MESSAGE, TYPING_ENABLED, TYPING_MAX_PARTICIPANTS } from "./limits";

describe("message cursor", () => {
  it("round-trips (createdAt, id) and refuses anything else", () => {
    const cursor = { createdAt: new Date("2027-01-04T10:00:00.123Z"), id: "cmsg0000000000000000000001" };
    expect(decodeMessageCursor(encodeMessageCursor(cursor))).toEqual(cursor);
    expect(encodeMessageCursor(cursor)).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(decodeMessageCursor("not a cursor")).toBeNull();
    expect(decodeMessageCursor(btoa("2027-01-04T10:00:00Z|bad id!"))).toBeNull();
    expect(decodeMessageCursor(btoa("yesterday|cmsg0000000000000000000001"))).toBeNull();
  });
});

describe("direct and group keys", () => {
  it("one key per set of people, whatever the order (FR-11, FR-12)", () => {
    expect(dmKey(["cb", "ca", "cb"])).toBe("ca,cb");
    expect(directParticipants("cme", ["cz", "ca"])).toEqual(["ca", "cme", "cz"]);
    expect(dmKey(directParticipants("cme", []))).toBe("cme");
    expect(directKindFor(["ca"])).toBe("DIRECT");
    expect(directKindFor(["ca", "cb"])).toBe("DIRECT");
    expect(directKindFor(["ca", "cb", "cc"])).toBe("GROUP");
  });

  it("draft keys carry the other people", () => {
    expect(decodeDraftKey(encodeDraftKey(["cuser000002", "cuser000001"]))).toEqual(["cuser000001", "cuser000002"]);
    expect(decodeDraftKey(encodeDraftKey([]))).toEqual([]);
    expect(decodeDraftKey("garbage")).toBeNull();
  });
});

describe("limits", () => {
  it("match the FRD", () => {
    expect(MAX_MESSAGE).toBe(4000);
    expect(GROUP_MAX).toBe(9);
    expect(TYPING_MAX_PARTICIPANTS).toBe(50);
    expect(TYPING_ENABLED).toBe(true);
  });
});
