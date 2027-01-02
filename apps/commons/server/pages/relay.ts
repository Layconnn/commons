import { docChannel, type DocMessage } from "@repo/validators/page-doc";

import { derivePageKey, seal } from "../../lib/pages/crypto";
import { RELAY_INLINE_MAX } from "../../lib/pages/limits";
import { env } from "../env";
import { liveDriver } from "../live/drivers";
import { captureError } from "../observability/sentry";

// The encrypted relay of a page's changes (knowledge TDD, "Relay"; NFR-11).
// After the server stored an update it publishes it, sealed with the page
// key, as "u" on doc:<pageId>; over RELAY_INLINE_MAX only the seq goes out
// and clients pull. Never throws: a missed relay is caught up by the next
// pull (gap, focus, reconnect or polling).

const keys = new Map<string, Promise<Uint8Array>>();

// The page key from JWT_SECRET (HKDF), cached per process.
export function pageKey(pageId: string): Promise<Uint8Array> {
  let key = keys.get(pageId);
  if (!key) {
    key = derivePageKey(env.JWT_SECRET, pageId);
    keys.set(pageId, key);
    if (keys.size > 500) keys.delete(keys.keys().next().value as string);
  }
  return key;
}

export async function relayUpdate(pageId: string, change: { seq: number; update: Uint8Array; by: string | null }): Promise<void> {
  const driver = liveDriver();
  if (!driver || typeof driver.publishDoc !== "function") return;
  try {
    const sealed = await seal(await pageKey(pageId), change.update);
    const message: DocMessage = sealed.length > RELAY_INLINE_MAX
      ? { t: "u", seq: change.seq, big: true, by: change.by }
      : { t: "u", seq: change.seq, data: sealed, by: change.by };
    await driver.publishDoc(docChannel(pageId), "u", JSON.stringify(message));
  } catch (error) {
    captureError(error, { area: "page-relay", driver: driver.name });
  }
}

// Cursors for the local driver (row 9, pageDoc.awareness): a browser's sealed
// awareness update, published for it with its clientId.
export async function relayAwareness(pageId: string, sealed: string, clientId: string): Promise<void> {
  const driver = liveDriver();
  if (!driver || typeof driver.publishDoc !== "function") return;
  try {
    const message: DocMessage = { t: "a", data: sealed };
    await driver.publishDoc(docChannel(pageId), "a", JSON.stringify(message), { clientId });
  } catch (error) {
    captureError(error, { area: "page-relay", driver: driver.name });
  }
}
