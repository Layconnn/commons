import { createHash } from "node:crypto";

import type { AiFeature } from "@repo/validators/intelligence";
import type { Prisma } from "../../app/generated/prisma/client";

import { USAGE_RETENTION_DAYS } from "../../lib/ai/limits";
import { prismaTx } from "../db/prisma";
import type { SourceRef } from "./sources";

// The AI cache (H6 TDD, AI core; FRD FR-16, FR-48). Validated output, keyed
// by what produced it; per member unless shared by design (the digest brief,
// checks on decisions). Deleted when AI is turned off, when a member leaves
// and on erasure; pruned when expired.

type Db = Prisma.TransactionClient;

export function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

// Each source's ref and update time, in pack order.
export function sourceHash(sources: Pick<SourceRef, "type" | "refId" | "updatedAt">[]): string {
  return sha256(sources.map((source) => `${source.type}:${source.refId}:${source.updatedAt}`).join("|"));
}

export function cacheKey(parts: { feature: AiFeature; viewer: string | null; workspaceId: string; keyParts: unknown[]; sourceHash: string }): string {
  return sha256(JSON.stringify([parts.feature, parts.viewer ?? "shared", parts.workspaceId, parts.keyParts, parts.sourceHash]));
}

// Questions are compared case- and space-insensitively.
export function normalizeInput(text: string): string {
  return text.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
}

export type CachedOutput<T> = {
  id: string;
  output: T;
  sources: SourceRef[];
  sourceHash: string;
  usageId: bigint | null;
  createdAt: Date;
};

export async function readCache<T>(key: string, db: Db = prismaTx, now = new Date()): Promise<CachedOutput<T> | null> {
  const row = await db.aiCache.findUnique({ where: { key }, select: { id: true, output: true, sources: true, sourceHash: true, usageId: true, createdAt: true, expiresAt: true } });
  if (!row || row.expiresAt <= now) return null;
  return { id: row.id, output: row.output as T, sources: row.sources as SourceRef[], sourceHash: row.sourceHash, usageId: row.usageId, createdAt: row.createdAt };
}

// The newest unexpired entry matching a filter (cachedBrief, check choices).
export async function latestCache<T>(where: Prisma.AiCacheWhereInput, db: Db = prismaTx, now = new Date()): Promise<CachedOutput<T> | null> {
  const row = await db.aiCache.findFirst({
    where: { ...where, expiresAt: { gt: now } },
    orderBy: { createdAt: "desc" },
    select: { id: true, output: true, sources: true, sourceHash: true, usageId: true, createdAt: true },
  });
  return row ? { ...row, output: row.output as T, sources: row.sources as SourceRef[] } : null;
}

export async function writeCache(entry: {
  key: string;
  workspaceId: string;
  userId: string | null;
  feature: AiFeature;
  output: unknown;
  sources: SourceRef[];
  sourceHash: string;
  usageId: bigint | null;
  ttlMs: number;
}, db: Db = prismaTx, now = new Date()): Promise<string> {
  const data = {
    workspaceId: entry.workspaceId,
    userId: entry.userId,
    feature: entry.feature,
    output: entry.output as Prisma.InputJsonValue,
    sources: entry.sources as unknown as Prisma.InputJsonValue,
    sourceHash: entry.sourceHash,
    usageId: entry.usageId,
    createdAt: now,
    expiresAt: new Date(now.getTime() + entry.ttlMs),
  };
  const row = await db.aiCache.upsert({ where: { key: entry.key }, create: { key: entry.key, ...data }, update: data, select: { id: true } });
  return row.id;
}

// FR-2: turning AI off deletes every cached output of the workspace.
export async function deleteWorkspaceCache(tx: Db, workspaceId: string): Promise<number> {
  return (await tx.aiCache.deleteMany({ where: { workspaceId } })).count;
}

// FR-48: leaving a workspace deletes the member's cached output there.
export async function deleteMemberCache(tx: Db, workspaceId: string, userId: string): Promise<number> {
  return (await tx.aiCache.deleteMany({ where: { workspaceId, userId } })).count;
}

// FR-50: erasure deletes everything cached for the member.
export async function deleteUserCache(tx: Db, userId: string): Promise<number> {
  return (await tx.aiCache.deleteMany({ where: { userId } })).count;
}

// Expired cache rows and usage older than 90 days (FR-7, FR-16). Called by
// the daily digest run.
export async function pruneAi(now = new Date(), db: Db = prismaTx): Promise<{ cache: number; usage: number }> {
  const [cache, usage] = await Promise.all([
    db.aiCache.deleteMany({ where: { expiresAt: { lte: now } } }),
    db.aiUsage.deleteMany({ where: { createdAt: { lt: new Date(now.getTime() - USAGE_RETENTION_DAYS * 24 * 60 * 60 * 1000) } } }),
  ]);
  return { cache: cache.count, usage: usage.count };
}
