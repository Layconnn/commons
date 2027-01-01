import { TRPCError } from "@trpc/server";

import type { AiLimit, AiTerms } from "@repo/validators/intelligence";
import type { Prisma } from "../../app/generated/prisma/client";

import { APP_PER_MINUTE, BUSY_DEFAULT_MS, BUSY_MAX_MS, USER_PER_DAY, USER_PER_MINUTE, WORKSPACE_PER_DAY } from "../../lib/ai/limits";
import { addDays, fromWallTime, toWallTime } from "../../lib/realtime/zoned";
import { redis } from "../cache/redis";
import { prismaTx } from "../db/prisma";
import { AppError } from "../errors/app-error";
import { createRateLimitGuardByKey } from "../middleware/rateLimit";
import { limitMessage } from "../../lib/ai/labels";
import { appDailyCap, aiTerms } from "./config";
import { AiStateCause } from "./errors";

// Quotas and the busy pause (H6 TDD, AI core; FRD FR-5, FR-6). Daily counters
// live in Redis (INCR + EXPIRE 48 h): a member's day in their time zone, a
// workspace's and the app's in UTC. Per-minute budgets reuse the shared
// sliding-window limiter. Without Redis, today's usage rows that reached the
// model are counted instead. Cached answers never count.

type Db = Prisma.TransactionClient;

const COUNTER_TTL_SECONDS = 48 * 60 * 60;
const BUSY_KEY = "ai:busy";
const userMinute = createRateLimitGuardByKey({ routeKey: "ai-user-minute", limit: USER_PER_MINUTE, windowSeconds: 60 });
const appMinute = createRateLimitGuardByKey({ routeKey: "ai-app-minute", limit: APP_PER_MINUTE, windowSeconds: 60 });

export type QuotaViewer = { userId: string; workspaceId: string; timeZone: string; now?: Date };

// What a reservation incremented, so a call that never reached the model is refunded.
export type AiReservation = { keys: string[] };

function safeZone(timeZone: string): string {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return timeZone;
  } catch {
    return "UTC";
  }
}

// "2027-01-03" in the zone at this instant.
export function zonedDate(now: Date, timeZone: string): string {
  const wall = toWallTime(now, safeZone(timeZone));
  return `${wall.year}-${String(wall.month).padStart(2, "0")}-${String(wall.day).padStart(2, "0")}`;
}

// The next 00:00 in the zone after this instant.
export function nextMidnight(now: Date, timeZone: string): Date {
  const zone = safeZone(timeZone);
  const wall = toWallTime(now, zone);
  return fromWallTime({ ...addDays(wall, 1), hour: 0, minute: 0 }, zone);
}

function startOfDay(now: Date, timeZone: string): Date {
  const zone = safeZone(timeZone);
  const wall = toWallTime(now, zone);
  return fromWallTime({ year: wall.year, month: wall.month, day: wall.day, hour: 0, minute: 0 }, zone);
}

export function quotaKeys(viewer: QuotaViewer) {
  const now = viewer.now ?? new Date();
  const utcDay = now.toISOString().slice(0, 10);
  return {
    user: `ai:u:${viewer.userId}:${zonedDate(now, viewer.timeZone)}`,
    workspace: `ai:w:${viewer.workspaceId}:${utcDay}`,
    app: `ai:app:${utcDay}`,
  };
}

export function limitedError(limit: AiLimit, workspaceName: string, resetsAt: Date, terms: AiTerms = aiTerms()): AppError {
  const aiState = { state: "limited" as const, terms, limit, resetsAt: resetsAt.toISOString() };
  return new AppError("PRECONDITION_FAILED", limitMessage(aiState, workspaceName), { cause: new AiStateCause(aiState) });
}

function resetFor(limit: AiLimit, viewer: QuotaViewer): Date {
  const now = viewer.now ?? new Date();
  return limit === "user" ? nextMidnight(now, viewer.timeZone) : nextMidnight(now, "UTC");
}

// Usage rows that reached the model, for when Redis cannot answer.
const COUNTED_OUTCOMES = ["OK", "NOT_FOUND", "INVALID"] as const;

async function countedFromUsage(db: Db, viewer: QuotaViewer) {
  const now = viewer.now ?? new Date();
  const utcStart = startOfDay(now, "UTC");
  const [user, workspace, app] = await Promise.all([
    db.aiUsage.count({ where: { userId: viewer.userId, createdAt: { gte: startOfDay(now, viewer.timeZone), lte: now }, outcome: { in: [...COUNTED_OUTCOMES] } } }),
    db.aiUsage.count({ where: { workspaceId: viewer.workspaceId, createdAt: { gte: utcStart, lte: now }, outcome: { in: [...COUNTED_OUTCOMES] } } }),
    db.aiUsage.count({ where: { createdAt: { gte: utcStart, lte: now }, outcome: { in: [...COUNTED_OUTCOMES] } } }),
  ]);
  return { user, workspace, app };
}

function firstOver(counts: { user: number; workspace: number; app: number }, cap: number, inclusive: boolean): AiLimit | null {
  const over = (value: number, limit: number) => (inclusive ? value > limit : value >= limit);
  if (over(counts.user, USER_PER_DAY)) return "user";
  if (over(counts.workspace, WORKSPACE_PER_DAY)) return "workspace";
  if (over(counts.app, cap)) return "app";
  return null;
}

async function checkMinute(viewer: QuotaViewer, workspaceName: string): Promise<void> {
  const guards: Array<[AiLimit, () => Promise<void>]> = [
    ["user", () => userMinute(viewer.userId, "ai-quota")],
    ["app", () => appMinute("app", "ai-quota")],
  ];
  for (const [limit, guard] of guards) {
    try {
      await guard();
    } catch (error) {
      if (error instanceof TRPCError && error.code === "TOO_MANY_REQUESTS") {
        throw limitedError(limit, workspaceName, new Date((viewer.now ?? new Date()).getTime() + 60_000));
      }
      // Without the shared limiter the daily quotas still hold.
    }
  }
}

// Takes one request from every budget, or refuses with the limit's state
// without touching any (FR-5). The caller refunds it with releaseAiRequest
// when the model was never reached.
export async function reserveAiRequest(viewer: QuotaViewer & { workspaceName: string }, db: Db = prismaTx): Promise<AiReservation> {
  const cap = appDailyCap();
  if (cap <= 0) throw limitedError("app", viewer.workspaceName, resetFor("app", viewer));
  await checkMinute(viewer, viewer.workspaceName);
  const keys = quotaKeys(viewer);
  let counts: { user: number; workspace: number; app: number };
  try {
    const result = await redis.multi()
      .incr(keys.user).expire(keys.user, COUNTER_TTL_SECONDS)
      .incr(keys.workspace).expire(keys.workspace, COUNTER_TTL_SECONDS)
      .incr(keys.app).expire(keys.app, COUNTER_TTL_SECONDS)
      .exec();
    if (!result || result.some(([error]) => error)) throw new Error("Redis refused the quota counters.");
    counts = { user: Number(result[0]![1]), workspace: Number(result[2]![1]), app: Number(result[4]![1]) };
  } catch {
    const used = await countedFromUsage(db, viewer);
    const over = firstOver(used, cap, false);
    if (over) throw limitedError(over, viewer.workspaceName, resetFor(over, viewer));
    return { keys: [] };
  }
  const over = firstOver(counts, cap, true);
  if (over) {
    await releaseAiRequest({ keys: [keys.user, keys.workspace, keys.app] });
    throw limitedError(over, viewer.workspaceName, resetFor(over, viewer));
  }
  return { keys: [keys.user, keys.workspace, keys.app] };
}

export async function releaseAiRequest(reservation: AiReservation): Promise<void> {
  if (!reservation.keys.length) return;
  try {
    const pipeline = redis.multi();
    for (const key of reservation.keys) pipeline.decr(key);
    await pipeline.exec();
  } catch {
    // A lost refund costs the member one request; never fail the response.
  }
}

// Requests left today for the member and the workspace (intelligence.state).
export async function quotaLeft(viewer: QuotaViewer, db: Db = prismaTx): Promise<{ user: number; workspace: number; app: number }> {
  const keys = quotaKeys(viewer);
  let used: { user: number; workspace: number; app: number };
  try {
    const [user, workspace, app] = await redis.mget(keys.user, keys.workspace, keys.app);
    used = { user: Number(user ?? 0), workspace: Number(workspace ?? 0), app: Number(app ?? 0) };
  } catch {
    used = await countedFromUsage(db, viewer);
  }
  return {
    user: Math.max(0, USER_PER_DAY - used.user),
    workspace: Math.max(0, WORKSPACE_PER_DAY - used.workspace),
    app: Math.max(0, appDailyCap() - used.app),
  };
}

// The busy pause (FR-6): every instance reads the Redis key; this instance
// also remembers it, in case Redis is away.
let busyUntil = 0;

export function retryAfterMs(header: string | undefined | null): number {
  if (!header) return BUSY_DEFAULT_MS;
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds > 0) return Math.min(BUSY_MAX_MS, Math.round(seconds * 1000));
  const date = Date.parse(header);
  if (Number.isFinite(date)) return Math.min(BUSY_MAX_MS, Math.max(1000, date - Date.now()));
  return BUSY_DEFAULT_MS;
}

export async function markBusy(ms: number, now = Date.now()): Promise<void> {
  const duration = Math.min(BUSY_MAX_MS, Math.max(1000, Math.round(ms)));
  busyUntil = Math.max(busyUntil, now + duration);
  try {
    await redis.set(BUSY_KEY, "1", "PX", duration);
  } catch {
    // The local pause still holds on this instance.
  }
}

// Milliseconds left in the pause, or 0.
export async function busyFor(now = Date.now()): Promise<number> {
  const local = Math.max(0, busyUntil - now);
  try {
    const ttl = await redis.pttl(BUSY_KEY);
    return Math.max(local, ttl > 0 ? ttl : 0);
  } catch {
    return local;
  }
}

// Tests end a pause they started.
export async function clearBusy(): Promise<void> {
  busyUntil = 0;
  try {
    await redis.del(BUSY_KEY);
  } catch {
    // Nothing to clear.
  }
}
