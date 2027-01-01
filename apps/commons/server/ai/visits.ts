import { Prisma } from "../../app/generated/prisma/client";

import { VISIT_FALLBACK_DAYS, VISIT_GAP_MS, VISIT_WRITE_MS } from "../../lib/ai/limits";
import { AppError } from "../errors/app-error";
import { emitLive } from "../live/publish";
import { fullMemberWhere } from "../enterprise/membership";
import { notHeldSql } from "../two-step/context";

// Visits (H6 TDD, AI core; FRD FR-17). A visit ends after 2 hours without
// activity. One conditional UPDATE, written at most every 5 minutes: when
// activity resumes after the gap, "since your last visit" starts where the
// previous visit ended; a first visit starts at the join date or 7 days ago,
// whichever is later.

type Db = Prisma.TransactionClient;

export type VisitResult = { written: boolean; moved: boolean; catchUpFrom: Date | null };

export async function touchVisit(db: Db, userId: string, workspaceId: string, now = new Date()): Promise<VisitResult> {
  const gapStart = new Date(now.getTime() - VISIT_GAP_MS);
  const throttle = new Date(now.getTime() - VISIT_WRITE_MS);
  const fallback = new Date(now.getTime() - VISIT_FALLBACK_DAYS * 24 * 60 * 60 * 1000);
  const rows = await db.$queryRaw<Array<{ moved: boolean; catchUpFrom: Date | null }>>`
    WITH prev AS (
      SELECT "id", "catchUpFrom" AS old FROM "WorkspaceMember" -- membership: full
      WHERE "workspaceId" = ${workspaceId} AND "userId" = ${userId} AND "role" <> 'GUEST' AND ${notHeldSql(userId, Prisma.sql`"workspaceId"`)}
      FOR UPDATE
    )
    UPDATE "WorkspaceMember" m SET -- membership: full (through prev)
      "catchUpFrom" = CASE
        WHEN m."lastActiveAt" IS NULL OR m."lastActiveAt" < ${gapStart}
          THEN coalesce(m."lastActiveAt", greatest(m."createdAt", ${fallback}::timestamp))
        ELSE m."catchUpFrom" END,
      "lastActiveAt" = ${now}
    FROM prev
    WHERE m."id" = prev."id" AND (m."lastActiveAt" IS NULL OR m."lastActiveAt" < ${throttle})
    RETURNING (m."catchUpFrom" IS DISTINCT FROM prev.old) AS moved, m."catchUpFrom" AS "catchUpFrom"`;
  const row = rows[0];
  if (!row) {
    // Not written: throttled, or not a member at all.
    const member = await db.workspaceMember.findFirst({ where: fullMemberWhere(workspaceId, userId), select: { catchUpFrom: true } });
    if (!member) throw new AppError("NOT_FOUND", "Workspace not found.");
    return { written: false, moved: false, catchUpFrom: member.catchUpFrom };
  }
  // The member's own tabs refresh Catch me up; never the workspace (personal).
  if (row.moved) emitLive({ k: "catchup.changed", w: workspaceId, u: userId, s: "p", by: userId });
  return { written: true, moved: row.moved, catchUpFrom: row.catchUpFrom };
}

// Where "since your last visit" starts when no visit was recorded yet.
export function visitFallback(joinedAt: Date, now = new Date()): Date {
  const fallback = new Date(now.getTime() - VISIT_FALLBACK_DAYS * 24 * 60 * 60 * 1000);
  return joinedAt > fallback ? joinedAt : fallback;
}
