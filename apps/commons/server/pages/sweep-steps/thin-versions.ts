import { DAILY_DAYS, KEEP_ALL_MS, MAX_VERSIONS, versionsToThin } from "../../../lib/pages/retention";
import { prisma } from "../../db/prisma";
import { captureError } from "../../observability/sentry";
import type { SweepStep } from "./types";

// Version retention (knowledge FRD, FR-43; NFR-12): all automatic versions
// from the last 24 hours, the latest per day for 30 days and the latest per
// week after that, plus every named and "Before restore" version, at most 300
// per page. The rules live in lib/pages/retention.ts; this step finds the
// pages that have something to thin (two thinnable versions older than a day
// in the same UTC day or week, or over the cap) and deletes the rest, a batch
// of pages at a time until the deadline. Timestamps are stored in UTC, as
// the retention rules count days and weeks.

const BATCH = 50;

export const thinVersions: SweepStep = async (now, deadline) => {
  const keepAllSince = new Date(now.getTime() - KEEP_ALL_MS);
  const dailySince = new Date(now.getTime() - DAILY_DAYS * 24 * 60 * 60 * 1000);
  let count = 0;
  const failed = new Set<string>();
  for (;;) {
    if (Date.now() >= deadline) return { done: false, count };
    const pages = await prisma.$queryRaw<{ pageId: string }[]>`
      SELECT "pageId" FROM (
        SELECT "pageId" FROM "PageVersion"
        WHERE "kind" IN ('AUTO', 'RESTORE') AND "createdAt" < ${keepAllSince}
        GROUP BY "pageId",
          CASE WHEN "createdAt" >= ${dailySince}
            THEN 'd' || to_char("createdAt"::date, 'YYYY-MM-DD')
            ELSE 'w' || to_char(date_trunc('week', "createdAt")::date, 'YYYY-MM-DD') END
        HAVING count(*) > 1
        UNION
        SELECT "pageId" FROM "PageVersion" GROUP BY "pageId" HAVING count(*) > ${MAX_VERSIONS}
      ) candidates
      ORDER BY "pageId"
      LIMIT ${BATCH + failed.size}`;
    const todo = pages.filter((row) => !failed.has(row.pageId));
    if (!todo.length) return { done: true, count };
    let progressed = 0;
    for (const { pageId } of todo) {
      if (Date.now() >= deadline) return { done: false, count };
      try {
        const versions = await prisma.pageVersion.findMany({ where: { pageId }, select: { id: true, kind: true, createdAt: true } });
        const drop = versionsToThin(versions, now);
        if (drop.length) {
          const { count: deleted } = await prisma.pageVersion.deleteMany({ where: { pageId, id: { in: drop } } });
          count += deleted;
          progressed += 1;
        } else {
          // Nothing the rules would drop (only kept kinds over the cap).
          failed.add(pageId);
        }
      } catch (error) {
        captureError(error, { area: "knowledge-sweep", step: "thinVersions", pageId });
        failed.add(pageId);
      }
    }
    if (!progressed && todo.length < BATCH) return { done: true, count };
  }
};
