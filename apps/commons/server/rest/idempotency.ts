import { createHash } from "node:crypto";

import { API_IDEMPOTENCY_SECONDS } from "../../lib/enterprise/limits";
import { redis } from "../cache/redis";
import { captureError } from "../observability/sentry";
import { RestError } from "./errors";

// Idempotency-Key on writes (H7 FR-37): for 24 hours, the same token sending
// the same key and the same request gets the first answer again and nothing
// is created twice. Only successful answers are kept, so a refused request
// can be corrected and retried. Without Redis a write still works; proposals
// then keep their own key in the database.

// Long enough for the slowest write; a crash frees the key after it.
const PENDING_SECONDS = 60;
const KEY = /^[\x21-\x7e]{8,128}$/;

type Stored = { fingerprint: string; status?: number; body?: unknown };
export type IdempotentResult = { status: number; body: unknown; replayed: boolean };

const sha256 = (text: string) => createHash("sha256").update(text, "utf8").digest("base64url");

export function readIdempotencyKey(headers: Headers): string | null {
  const key = headers.get("idempotency-key");
  if (key === null) return null;
  if (!KEY.test(key)) throw new RestError("invalid_request", "Idempotency-Key must be 8 to 128 visible characters without spaces.");
  return key;
}

// A key for the services' own idempotency, unique to the token.
export const serviceKey = (tokenId: string, key: string) => `api:${tokenId}:${sha256(key)}`;

export async function withIdempotency(input: { tokenId: string; key: string; method: string; path: string; body: string }, work: () => Promise<{ status: number; body: unknown }>): Promise<IdempotentResult> {
  const name = `idem:${input.tokenId}:${sha256(input.key)}`;
  const fingerprint = sha256([input.method, input.path, input.body].join("\n"));
  let held = false;
  try {
    held = (await redis.set(name, JSON.stringify({ fingerprint } satisfies Stored), "EX", PENDING_SECONDS, "NX")) === "OK";
    if (!held) {
      const raw = await redis.get(name);
      const stored = raw ? (JSON.parse(raw) as Stored) : null;
      if (stored && stored.fingerprint !== fingerprint) throw new RestError("conflict", "This Idempotency-Key was used with a different request.");
      if (stored?.status === undefined) throw new RestError("conflict", "A request with this Idempotency-Key is still running.");
      return { status: stored.status, body: stored.body, replayed: true };
    }
  } catch (error) {
    if (error instanceof RestError) throw error;
    captureError(error, { area: "rest-idempotency" });
  }
  try {
    const result = await work();
    if (held) await redis.set(name, JSON.stringify({ fingerprint, ...result } satisfies Stored), "EX", API_IDEMPOTENCY_SECONDS).catch((error: unknown) => captureError(error, { area: "rest-idempotency" }));
    return { ...result, replayed: false };
  } catch (error) {
    if (held) await redis.del(name).catch(() => undefined);
    throw error;
  }
}
