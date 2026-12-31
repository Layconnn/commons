// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  process.env.DATABASE_URL ??= "postgresql://unused:unused@localhost:5432/unused";
  process.env.REDIS_URL ??= "redis://localhost:6379";
  process.env.JWT_SECRET ??= "test-jwt-secret-123456789";
});

import { DRAFT_TOKEN_TTL_MS } from "../../lib/ai/limits";
import { draftTokenMatches, issueDraftToken, verifyDraftToken } from "./draft-token";

// Draft tokens (H6 FRD, FR-35): bound to the member and the source, for an hour.
describe("draft tokens", () => {
  const now = Date.UTC(2027, 0, 3, 10);
  const token = issueDraftToken({ userId: "u1", sourceKind: "discussion", sourceId: "d1", now });

  it("verifies for the same member and source within the hour", () => {
    expect(verifyDraftToken(token, "u1", "discussion", "d1", now + 1000)).toBe(true);
  });

  it("refuses another member, source or kind, an expired token and a tampered one", () => {
    expect(verifyDraftToken(token, "u2", "discussion", "d1", now)).toBe(false);
    expect(verifyDraftToken(token, "u1", "discussion", "d2", now)).toBe(false);
    expect(verifyDraftToken(token, "u1", "message", "d1", now)).toBe(false);
    expect(verifyDraftToken(token, "u1", "discussion", "d1", now + DRAFT_TOKEN_TTL_MS + 1)).toBe(false);
    const [payload, signature] = token.split(".");
    const forged = Buffer.from(JSON.stringify({ u: "u2", k: "discussion", s: "d1", e: now + 10_000 })).toString("base64url");
    expect(verifyDraftToken(`${forged}.${signature}`, "u2", "discussion", "d1", now)).toBe(false);
    expect(verifyDraftToken(`${payload}.${signature}x`, "u1", "discussion", "d1", now)).toBe(false);
    expect(verifyDraftToken("not-a-token", "u1", "discussion", "d1", now)).toBe(false);
  });

  it("matches the decision create input it was issued for", () => {
    expect(draftTokenMatches(token, "u1", { sourceDiscussionId: "d1" }, now)).toBe(true);
    expect(draftTokenMatches(token, "u1", { sourceMessageId: "d1" }, now)).toBe(false);
    expect(draftTokenMatches(undefined, "u1", { sourceDiscussionId: "d1" }, now)).toBe(false);
    const selection = issueDraftToken({ userId: "u1", sourceKind: "selection", sourceId: "p1", now });
    expect(draftTokenMatches(selection, "u1", { sourcePageId: "p1" }, now)).toBe(true);
    const message = issueDraftToken({ userId: "u1", sourceKind: "message", sourceId: "m1", now });
    expect(draftTokenMatches(message, "u1", { sourceMessageId: "m1" }, now)).toBe(true);
  });
});
