import { dayIn, dayKey } from "../../../lib/pages/verification";
import { prisma } from "../../db/prisma";
import { captureError } from "../../observability/sentry";
import { notificationService } from "../../services/notification.service";
import { emitPage } from "../page-live";
import type { SweepStep } from "./types";

// Verification due (knowledge FRD, FR-60): pages whose verifiedUntil is today
// or earlier in the owner's time zone and not yet notified for that date get
// one page_verification_due event (dedupe verify:<pageId>:<day>), then
// verificationNotifiedFor is set.
//
// Candidates are read up to the latest calendar day anywhere (UTC+14), then
// each is checked in its owner's zone, so the SQL never parses a stored zone
// name. The claim is a conditional update on verificationNotifiedFor, so two
// sweeps running at once, or a run that stopped half way, tell the owner
// once per expiry; verifying again resets it for the new date. The page's
// open tabs refetch it (page.changed), so the badge turns to "Needs review".

const BATCH = 100;

type Candidate = {
  id: string;
  workspaceId: string;
  access: "WORKSPACE" | "LOCKED" | "PRIVATE";
  createdById: string | null;
  ownerId: string;
  verifiedUntil: Date;
  timeZone: string | null;
};

export const verificationsDue: SweepStep = async (now, deadline) => {
  const horizon = dayIn(now, "Etc/GMT-14");
  let count = 0;
  let after = "";
  for (;;) {
    if (Date.now() >= deadline) return { done: false, count };
    const candidates = await prisma.$queryRaw<Candidate[]>`
      SELECT p."id", p."workspaceId", p."access"::text AS "access", p."createdById", p."ownerId", p."verifiedUntil", up."timeZone"
      FROM "Page" p
      LEFT JOIN "UserPreference" up ON up."userId" = p."ownerId"
      WHERE p."verifiedUntil" IS NOT NULL AND p."verifiedUntil" <= ${horizon}
        AND p."archivedAt" IS NULL AND p."ownerId" IS NOT NULL
        AND p."verificationNotifiedFor" IS DISTINCT FROM p."verifiedUntil"
        AND p."id" > ${after}
      ORDER BY p."id" ASC
      LIMIT ${BATCH}`;
    if (!candidates.length) return { done: true, count };
    after = candidates.at(-1)!.id;
    for (const page of candidates) {
      if (Date.now() >= deadline) return { done: false, count };
      // Not yet the expiry day where the owner lives.
      if (page.verifiedUntil.getTime() > dayIn(now, page.timeZone).getTime()) continue;
      try {
        const claimed = await prisma.page.updateMany({
          where: {
            id: page.id, ownerId: page.ownerId, verifiedUntil: page.verifiedUntil, archivedAt: null,
            OR: [{ verificationNotifiedFor: null }, { verificationNotifiedFor: { not: page.verifiedUntil } }],
          },
          data: { verificationNotifiedFor: page.verifiedUntil },
        });
        if (claimed.count !== 1) continue;
        await notificationService.enqueuePageEvent({
          kind: "page_verification_due",
          actorUserId: page.ownerId,
          workspaceId: page.workspaceId,
          pageId: page.id,
          ownerId: page.ownerId,
          day: dayKey(page.verifiedUntil),
        });
        emitPage({ id: page.id, workspaceId: page.workspaceId, access: page.access, createdById: page.createdById }, "page.changed");
        count += 1;
      } catch (error) {
        captureError(error, { area: "knowledge-sweep", step: "verificationsDue", pageId: page.id });
      }
    }
    if (candidates.length < BATCH) return { done: true, count };
  }
};
