import { Client, Receiver } from "@upstash/qstash";

import { env } from "../env";
import { captureError } from "../observability/sentry";

// Arming scheduled work in QStash, and checking its calls (real time TDD,
// "Why QStash plus a 5-minute sweep"; NFR-6, NFR-11). Postgres is the source
// of truth: arming only asks QStash to call the due runner at the item's
// time. Without QSTASH_TOKEN, or when QStash refuses (the free plan's daily
// limit), items wait for the sweep, so arm() never throws.

export const DUE_KINDS = ["message", "reminder", "poll"] as const;
export type DueKind = (typeof DUE_KINDS)[number];
export type DueCall = { kind: DueKind; id: string };

// QStash delays messages by up to 7 days on the free plan.
export const QSTASH_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
export const DUE_PATH = "/api/realtime/due";

type Publisher = Pick<Client, "publishJSON">;
let publisherOverride: Publisher | null | undefined;

// Tests swap in a fake publisher; null behaves as if QStash were not configured.
export function setQStashPublisherForTests(publisher: Publisher | null | undefined) {
  publisherOverride = publisher;
}

function publisher(): Publisher | null {
  if (publisherOverride !== undefined) return publisherOverride;
  if (!env.QSTASH_TOKEN) return null;
  return new Client({ token: env.QSTASH_TOKEN, ...(env.QSTASH_URL ? { baseUrl: env.QSTASH_URL } : {}) });
}

// The URL QStash calls; signatures are checked against the same URL.
export function dueUrl(): string | null {
  const origin = env.NEXT_PUBLIC_APP_URL?.replace(/\/+$/, "");
  return origin ? `${origin}${DUE_PATH}` : null;
}

// Re-arming the same item for the same time is safe: QStash drops a message
// whose deduplication id it has seen. An edit arms a new time; the stale call
// is ignored by the runner because the item's due time moved.
export function dedupeId(kind: DueKind, id: string, dueAt: Date): string {
  return `${kind}:${id}:${Math.floor(dueAt.getTime() / 1000)}`;
}

// Returns whether QStash accepted the call, so callers record armedFor.
export async function arm(kind: DueKind, id: string, dueAt: Date, now = new Date()): Promise<boolean> {
  const client = publisher();
  const url = dueUrl();
  if (!client || !url) return false;
  if (dueAt.getTime() - now.getTime() > QSTASH_WINDOW_MS) return false;
  try {
    await client.publishJSON({
      url,
      body: { kind, id } satisfies DueCall,
      notBefore: Math.max(Math.floor(dueAt.getTime() / 1000), Math.floor(now.getTime() / 1000)),
      deduplicationId: dedupeId(kind, id, dueAt),
      retries: 3,
    });
    return true;
  } catch (error) {
    captureError(error, { area: "qstash", kind });
    return false;
  }
}

export function parseDueCall(body: string): DueCall | null {
  try {
    const value = JSON.parse(body) as Partial<DueCall>;
    if (typeof value.id !== "string" || !value.id || value.id.length > 64) return null;
    if (!DUE_KINDS.includes(value.kind as DueKind)) return null;
    return { kind: value.kind as DueKind, id: value.id };
  } catch {
    return null;
  }
}

// Checks the Upstash-Signature header with the current and next signing keys.
// Unsigned, invalid or unconfigured calls are refused (the route answers 401).
export async function verifyQStash(request: Request): Promise<{ valid: true; call: DueCall } | { valid: false }> {
  const signature = request.headers.get("upstash-signature");
  const url = dueUrl();
  if (!signature || !url || !env.QSTASH_CURRENT_SIGNING_KEY || !env.QSTASH_NEXT_SIGNING_KEY) return { valid: false };
  const body = await request.text();
  try {
    const receiver = new Receiver({ currentSigningKey: env.QSTASH_CURRENT_SIGNING_KEY, nextSigningKey: env.QSTASH_NEXT_SIGNING_KEY });
    const ok = await receiver.verify({ signature, body, url });
    const call = ok ? parseDueCall(body) : null;
    return call ? { valid: true, call } : { valid: false };
  } catch {
    return { valid: false };
  }
}
