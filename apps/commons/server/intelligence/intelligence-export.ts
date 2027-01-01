import type { AiFeature } from "@repo/validators/intelligence";

import { prisma } from "../db/prisma";

// Intelligence in an account export (H6 FRD, FR-50; TDD, row 8): the AI
// preferences, the ratings the person gave (feature, rating, reason, date)
// and how many AI requests they made, by feature and month.
//
// Nothing generated is exported: questions, answers, briefs and drafts are
// never stored outside the short-lived cache, and the usage log holds counts
// only (FR-7). Decisions keep their aiAssisted flag in `decisions`.

export async function exportIntelligence(userId: string) {
  const [preference, feedback, usage] = await Promise.all([
    prisma.userPreference.findUnique({ where: { userId }, select: { aiFeatures: true, aiDigest: true } }),
    prisma.aiFeedback.findMany({
      where: { userId },
      select: { workspaceId: true, feature: true, rating: true, reason: true, createdAt: true, updatedAt: true },
      orderBy: { createdAt: "asc" },
    }),
    prisma.$queryRaw<Array<{ month: Date; feature: AiFeature; requests: bigint }>>`
      SELECT date_trunc('month', "createdAt") AS month, "feature", count(*) AS requests
      FROM "AiUsage"
      WHERE "userId" = ${userId}
      GROUP BY 1, 2
      ORDER BY 1, 2`,
  ]);
  return {
    intelligence: {
      // The defaults apply until the person changes them (FR-4).
      preferences: { aiFeatures: preference?.aiFeatures ?? true, aiDigest: preference?.aiDigest ?? true },
      feedback: feedback.map((row) => ({ workspaceId: row.workspaceId, feature: row.feature, rating: row.rating, reason: row.reason, ratedAt: row.createdAt, updatedAt: row.updatedAt })),
      usage: usage.map((row) => ({ month: row.month.toISOString().slice(0, 7), feature: row.feature, requests: Number(row.requests) })),
    },
  };
}
