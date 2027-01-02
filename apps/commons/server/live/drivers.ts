import { createHmac, randomBytes } from "node:crypto";

import type { LiveNotice } from "@repo/validators/live";

import { redis } from "../cache/redis";
import { env } from "../env";

// Live updates transports (live updates TDD, "Drivers"). "ably" publishes over
// Ably's REST API and signs subscribe-only tokens for browsers; "local" uses
// Redis pub/sub and the /api/live/stream route, for development and CI.

export type ChannelBatch = { channel: string; notices: LiveNotice[] };

export type AblyTokenRequest = {
  keyName: string;
  ttl: number;
  capability: string;
  clientId: string;
  timestamp: number;
  nonce: string;
  mac: string;
};

export interface LiveDriver {
  name: "ably" | "local";
  publish(batches: ChannelBatch[]): Promise<void>;
  // One message on a page channel doc:<pageId> (knowledge TDD, Live updates):
  // sealed document changes ("u") and, for the local driver only, cursors
  // relayed for a browser ("a", with that browser's clientId).
  publishDoc(channel: string, name: string, data: string, options?: { clientId?: string }): Promise<void>;
  // Ends a user's live connections at once, for example when they lose access.
  revokeUser(userId: string): Promise<void>;
}

const ABLY_REST = "https://rest.ably.io";
export const TOKEN_TTL_MS = 30 * 60 * 1000;
export const LOCAL_PREFIX = "live:";

function ablyKey() {
  const key = env.ABLY_API_KEY;
  if (!key) throw new Error("ABLY_API_KEY is not set.");
  const [keyName, secret] = [key.slice(0, key.indexOf(":")), key.slice(key.indexOf(":") + 1)];
  return { key, keyName, secret };
}

// On per-user (MAU) pricing, requests that do not declare themselves as the
// server are counted as a user; clientType=server keeps them out of the count.
async function ablyRequest(path: string, body: unknown, fetcher: typeof fetch) {
  const { key } = ablyKey();
  const response = await fetcher(`${ABLY_REST}${path}?clientType=server`, {
    method: "POST",
    headers: { authorization: `Basic ${Buffer.from(key).toString("base64")}`, "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(3000),
  });
  if (!response.ok) throw new Error(`Ably ${path} answered ${response.status}`);
}

export function createAblyDriver(fetcher: typeof fetch = fetch): LiveDriver {
  return {
    name: "ably",
    // One batch request for every channel the change touches.
    publish: (batches) => ablyRequest("/messages", batches.map((batch) => ({
      channels: [batch.channel],
      messages: batch.notices.map((notice) => ({ name: "change", data: JSON.stringify(notice) })),
    })), fetcher),
    // Published with the API key, so the message carries no clientId: that is
    // how browsers tell the server's changes from anything a browser sent.
    publishDoc: (channel, name, data, options) => ablyRequest(`/channels/${encodeURIComponent(channel)}/messages`, { name, data, ...(options?.clientId ? { clientId: options.clientId } : {}) }, fetcher),
    revokeUser: (userId) => ablyRequest(`/keys/${encodeURIComponent(ablyKey().keyName)}/revokeTokens`, { targets: [`clientId:${userId}`] }, fetcher),
  };
}

// What a browser may do on a channel: subscribe everywhere, and also take
// part in presence on workspace channels (real time TDD, Live updates; FR-30).
// Browsers publish only on page channels, and only cursors there: document
// changes go through the server (knowledge TDD, "Why browsers publish cursors
// but not changes"). Typing goes through the server (NFR-10).
export function channelCapability(channel: string): string[] {
  if (channel.startsWith("ws:")) return ["subscribe", "presence"];
  if (channel.startsWith("doc:")) return ["subscribe", "publish"];
  return ["subscribe"];
}

// A signed token request the browser exchanges with Ably: on exactly the
// given channels, for this user, for TOKEN_TTL_MS. Ably binds the clientId,
// so nobody can appear in presence as someone else.
export function signAblyTokenRequest(userId: string, channels: string[], now = Date.now()): AblyTokenRequest {
  const { keyName, secret } = ablyKey();
  const capability = JSON.stringify(Object.fromEntries([...channels].sort().map((channel) => [channel, channelCapability(channel)])));
  const nonce = randomBytes(16).toString("hex");
  const text = `${keyName}\n${TOKEN_TTL_MS}\n${capability}\n${userId}\n${now}\n${nonce}\n`;
  const mac = createHmac("sha256", secret).update(text).digest("base64");
  return { keyName, ttl: TOKEN_TTL_MS, capability, clientId: userId, timestamp: now, nonce, mac };
}

export function createLocalDriver(): LiveDriver {
  return {
    name: "local",
    async publish(batches) {
      for (const batch of batches) {
        for (const notice of batch.notices) await redis.publish(`${LOCAL_PREFIX}${batch.channel}`, JSON.stringify(notice));
      }
    },
    async publishDoc(channel, name, data, options) {
      await redis.publish(`${LOCAL_PREFIX}${channel}`, JSON.stringify({ name, data, ...(options?.clientId ? { clientId: options.clientId } : {}) }));
    },
    // The stream route listens on the user's channel for this and closes.
    async revokeUser(userId) {
      await redis.publish(`${LOCAL_PREFIX}revoke`, userId);
    },
  };
}

let override: LiveDriver | null | undefined;

// Tests swap in a fake driver; null switches live updates off.
export function setLiveDriverForTests(driver: LiveDriver | null | undefined) {
  override = driver;
}

export function liveDriver(): LiveDriver | null {
  if (override !== undefined) return override;
  if (env.LIVE_DRIVER === "ably" && env.ABLY_API_KEY) return createAblyDriver();
  if (env.LIVE_DRIVER === "local") return createLocalDriver();
  return null;
}
