import { createHmac, timingSafeEqual } from "node:crypto";

import type { DraftSourceKind } from "@repo/validators/intelligence";

import { DRAFT_TOKEN_TTL_MS } from "../../lib/ai/limits";
import { env } from "../env";

// Draft tokens (H6 TDD, AI core; FRD FR-35). A decision is stored as
// aiAssisted only with a token issued for that member and that source within
// the hour, so a crafted request cannot set the badge.

const LABEL = "ai-draft-v1";

const sign = (payload: string) => createHmac("sha256", env.JWT_SECRET).update(`${LABEL}.${payload}`).digest("base64url");

export function issueDraftToken(input: { userId: string; sourceKind: DraftSourceKind; sourceId: string; now?: number }): string {
  const expires = (input.now ?? Date.now()) + DRAFT_TOKEN_TTL_MS;
  const payload = Buffer.from(JSON.stringify({ u: input.userId, k: input.sourceKind, s: input.sourceId, e: expires })).toString("base64url");
  return `${payload}.${sign(payload)}`;
}

export function verifyDraftToken(token: string, userId: string, sourceKind: DraftSourceKind, sourceId: string, now = Date.now()): boolean {
  const [payload, signature, extra] = token.split(".");
  if (!payload || !signature || extra !== undefined) return false;
  const expected = Buffer.from(sign(payload));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return false;
  try {
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { u?: unknown; k?: unknown; s?: unknown; e?: unknown };
    return claims.u === userId && claims.k === sourceKind && claims.s === sourceId && typeof claims.e === "number" && claims.e > now;
  } catch {
    return false;
  }
}

// The decision create inputs a token can match: a discussion, a message (H3
// promote), or a page or a selection in it (H4 propose from page).
export function draftTokenMatches(token: string | undefined, userId: string, input: { sourceDiscussionId?: string; sourceMessageId?: string; sourcePageId?: string }, now = Date.now()): boolean {
  if (!token) return false;
  if (input.sourceDiscussionId) return verifyDraftToken(token, userId, "discussion", input.sourceDiscussionId, now);
  if (input.sourceMessageId) return verifyDraftToken(token, userId, "message", input.sourceMessageId, now);
  if (input.sourcePageId) return verifyDraftToken(token, userId, "page", input.sourcePageId, now) || verifyDraftToken(token, userId, "selection", input.sourcePageId, now);
  return false;
}
