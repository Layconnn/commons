import type { AiFeature, AiOutcome, UsageSummary } from "@repo/validators/intelligence";
import type { Prisma } from "../../app/generated/prisma/client";

import { WORKSPACE_PER_DAY } from "../../lib/ai/limits";
import { prismaTx } from "../db/prisma";

// The usage log (H6 TDD, AI core; FRD FR-7, FR-8). One row per AI request,
// made, refused, cached or failed: counts and an outcome, never a question,
// prompt, source text or output.

type Db = Prisma.TransactionClient;

export type UsageRecord = {
  workspaceId: string;
  userId: string | null;
  feature: AiFeature;
  model: string;
  outcome: AiOutcome;
  inputTokens?: number;
  outputTokens?: number;
  sourceCount?: number;
  latencyMs?: number;
};

const count = (value: number | undefined) => Math.max(0, Math.round(Number.isFinite(value) ? value! : 0));

export async function recordAiUsage(record: UsageRecord, db: Db = prismaTx): Promise<bigint> {
  const row = await db.aiUsage.create({
    data: {
      workspaceId: record.workspaceId,
      userId: record.userId,
      feature: record.feature,
      model: record.model.slice(0, 120),
      outcome: record.outcome,
      inputTokens: count(record.inputTokens),
      outputTokens: count(record.outputTokens),
      sourceCount: count(record.sourceCount),
      latencyMs: count(record.latencyMs),
    },
    select: { id: true },
  });
  return row.id;
}

// Requests that count toward the day: those that reached the model.
const MADE: AiOutcome[] = ["OK", "NOT_FOUND", "INVALID", "ERROR"];

// The usage panel (FR-8): today against the workspace limit, the last days by
// feature, and the share of rated outputs marked helpful.
export async function usageSummary(workspaceId: string, days: number, db: Db = prismaTx, now = new Date()): Promise<UsageSummary> {
  const todayStart = new Date(`${now.toISOString().slice(0, 10)}T00:00:00.000Z`);
  const since = new Date(todayStart.getTime() - (days - 1) * 24 * 60 * 60 * 1000);
  const [rows, today, ratings] = await Promise.all([
    db.$queryRaw<Array<{ day: Date; feature: AiFeature; requests: bigint }>>`
      SELECT date_trunc('day', "createdAt") AS day, "feature", count(*) AS requests
      FROM "AiUsage"
      WHERE "workspaceId" = ${workspaceId} AND "createdAt" >= ${since} AND "outcome"::text NOT IN ('LIMITED', 'BUSY', 'UNAVAILABLE')
      GROUP BY 1, 2
      ORDER BY 1, 2`,
    db.aiUsage.count({ where: { workspaceId, createdAt: { gte: todayStart }, outcome: { in: MADE } } }),
    db.aiFeedback.groupBy({ by: ["rating"], where: { workspaceId, createdAt: { gte: since } }, _count: true }),
  ]);
  const rated = ratings.reduce((sum, row) => sum + row._count, 0);
  const helpful = ratings.find((row) => row.rating === "HELPFUL")?._count ?? 0;
  return {
    today: { requests: today, limit: WORKSPACE_PER_DAY },
    days: rows.map((row) => ({ day: row.day.toISOString().slice(0, 10), feature: row.feature, requests: Number(row.requests) })),
    helpfulShare: rated ? helpful / rated : null,
    ratings: rated,
  };
}
