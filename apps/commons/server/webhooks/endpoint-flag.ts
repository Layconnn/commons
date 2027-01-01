import { redis } from "../cache/redis";

// Whether a workspace has an endpoint that is on (H7 NFR-4): every activity
// write asks, and nearly every workspace has none, so "no" is one Redis read
// and no query. Only a read that finds nothing may write "0", and only when
// the key is absent (NX); turning an endpoint on writes "1" before it
// commits, so a slow reader can never hide a new endpoint. Without Redis the
// answer comes from the database each time.

const TTL_SECONDS = 300;
const flagKey = (workspaceId: string) => `wh:has:${workspaceId}`;

// Call before committing a new or re-enabled endpoint.
export async function markHasEndpoints(workspaceId: string): Promise<void> {
  await redis.set(flagKey(workspaceId), "1", "EX", TTL_SECONDS).catch(() => undefined);
}

export async function knownToHaveNone(workspaceId: string): Promise<boolean> {
  try {
    return (await redis.get(flagKey(workspaceId))) === "0";
  } catch {
    return false;
  }
}

export async function rememberNone(workspaceId: string): Promise<void> {
  await redis.set(flagKey(workspaceId), "0", "EX", TTL_SECONDS, "NX").catch(() => undefined);
}
