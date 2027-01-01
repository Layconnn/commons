import { AsyncLocalStorage } from "node:async_hooks";

import { channelsFor, liveNoticeSchema, type LiveNotice } from "@repo/validators/live";

import { captureError } from "../observability/sentry";
import { liveDriver, type ChannelBatch } from "./drivers";

// Collecting and publishing change notices (live updates TDD, "Server"; FR-1).
// Services call emitLive() where a change happens. Inside a request the
// notices wait in a collector and are published only after the request's
// work succeeded, so a rolled-back change never announces itself.

export type LiveNoticeInput = Omit<LiveNotice, "at">;

const collector = new AsyncLocalStorage<LiveNotice[]>();

export function emitLive(notice: LiveNoticeInput) {
  const full = { ...notice, at: Date.now() };
  const pending = collector.getStore();
  if (pending) pending.push(full);
  // Outside a request (background jobs), the change is already saved.
  else void publishChanges([full]);
}

// Runs work with a collector; publishes what it collected if keep(result).
export async function withLiveChanges<T>(work: () => Promise<T>, keep: (result: T) => boolean = () => true): Promise<T> {
  const pending: LiveNotice[] = [];
  const result = await collector.run(pending, work);
  if (pending.length && keep(result)) await publishChanges(pending);
  return result;
}

const key = (notice: LiveNotice) => [notice.k, notice.w, notice.u, notice.d, notice.c, notice.x, notice.t, notice.p, notice.g, notice.i, notice.j, notice.s].join("|");

const CHANNELS_AT_ONCE = 100;
const REVOKES_AT_ONCE = 20;

// Groups notices by channel and sends them in one request. Never throws:
// pages still catch up when they reconnect or become visible.
export async function publishChanges(notices: LiveNotice[]) {
  const driver = liveDriver();
  if (!driver || notices.length === 0) return;
  const byChannel = new Map<string, Map<string, LiveNotice>>();
  const revoke = new Set<string>();
  for (const notice of notices) {
    const parsed = liveNoticeSchema.safeParse(notice);
    if (!parsed.success) {
      captureError(new Error("Invalid live notice"), { kind: notice.k });
      continue;
    }
    for (const channel of channelsFor(parsed.data)) {
      const forChannel = byChannel.get(channel) ?? new Map<string, LiveNotice>();
      forChannel.set(key(parsed.data), parsed.data);
      byChannel.set(channel, forChannel);
    }
    // A removed member loses their live connection at once (NFR-7). So does
    // someone whose two-step or whose workspace's rule changed (H7 FR-84):
    // they connect again with the channels they may hear now.
    if ((parsed.data.k === "membership.removed" || parsed.data.k === "twostep.changed") && parsed.data.u) revoke.add(parsed.data.u);
  }
  const batches: ChannelBatch[] = [...byChannel].map(([channel, unique]) => ({ channel, notices: [...unique.values()] }));
  try {
    for (let at = 0; at < batches.length; at += CHANNELS_AT_ONCE) await driver.publish(batches.slice(at, at + CHANNELS_AT_ONCE));
  } catch (error) {
    captureError(error, { area: "live", driver: driver.name });
  }
  // One that fails leaves the others to end.
  const people = [...revoke];
  for (let at = 0; at < people.length; at += REVOKES_AT_ONCE) {
    const ended = await Promise.allSettled(people.slice(at, at + REVOKES_AT_ONCE).map((userId) => driver.revokeUser(userId)));
    for (const result of ended) if (result.status === "rejected") captureError(result.reason, { area: "live", driver: driver.name, step: "revoke" });
  }
}
