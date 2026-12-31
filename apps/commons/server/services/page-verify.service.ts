import type { PageInput, PageVerification, VerifyPageInput } from "@repo/validators/page";

import { formatDay } from "../../lib/pages/labels";
import { verificationEnd, verificationView } from "../../lib/pages/verification";
import { prisma } from "../db/prisma";
import { AppError } from "../errors/app-error";
import { emitPage } from "../pages/page-live";
import { PAGE_IN_TRASH, requirePage } from "../pages/page.access";
import { memberLabel, recordActivity } from "./activity.service";

// Verified pages (knowledge TDD, APIs; FRD F13, FR-59 to FR-63). The owner or
// a workspace manager verifies a page for a period (30, 90, 180 or 365 days
// from today in their time zone) or until a chosen day 1 to 730 days ahead;
// verifying again starts a new period, and removing clears it. Who, when and
// until when are stored on the page with the editors since (the document
// store adds them as they edit, FR-61). Private pages and templates cannot be
// verified (requirePage "verify"), nor pages in the trash. A page without an
// owner is assigned one first, so someone is told when it runs out (FR-63).
//
// Live: PAGE_VERIFIED becomes page.changed with g on the workspace channel
// (server/live/fromActivity.ts), which refetches the page, the tree, the
// browser, search and "Needs you" (lib/live/rules.ts); removing emits the
// same notice through emitPage. Verified pages are never private, so nothing
// here can reach a ws: channel about a private page.

export const VERIFY_DATE_RANGE = "Choose a date from tomorrow up to two years ahead.";
export const VERIFY_NEEDS_OWNER = "Choose an owner for this page before verifying it.";
export const VERIFY_PRIVATE = "Private pages can't be verified.";

async function timeZoneOf(userId: string | null): Promise<string | null> {
  if (!userId) return null;
  const preference = await prisma.userPreference.findUnique({ where: { userId }, select: { timeZone: true } });
  return preference?.timeZone ?? null;
}

const verificationSelect = {
  id: true, workspaceId: true, title: true, access: true, createdById: true, ownerId: true,
  verifiedAt: true, verifiedByLabel: true, verifiedUntil: true, editorsSinceVerified: true,
} as const;

export const pageVerifyService = {
  // Verify or verify again (FR-59, FR-62).
  async verify(userId: string, input: VerifyPageInput, now = new Date()): Promise<PageVerification> {
    const page = await requirePage(prisma, userId, input.pageId, "verify");
    if (page.access === "PRIVATE") throw new AppError("FORBIDDEN", VERIFY_PRIVATE);
    if (page.archivedAt) throw new AppError("FORBIDDEN", PAGE_IN_TRASH);
    if (!page.ownerId) throw new AppError("BAD_REQUEST", VERIFY_NEEDS_OWNER);

    const until = verificationEnd(input.days !== undefined ? { days: input.days } : { until: input.until! }, await timeZoneOf(userId), now);
    if (!until) throw new AppError("BAD_REQUEST", VERIFY_DATE_RANGE);

    const updated = await prisma.$transaction(async (tx) => {
      const label = await memberLabel(tx, userId);
      // Only while it is still shared, owned and out of the trash: a change
      // that raced this request wins, and the caller is asked to retry.
      const result = await tx.page.updateMany({
        where: { id: page.id, access: { not: "PRIVATE" }, ownerId: { not: null }, archivedAt: null },
        data: {
          verifiedAt: now, verifiedById: userId, verifiedByLabel: label, verifiedUntil: until,
          verificationNotifiedFor: null, editorsSinceVerified: [],
        },
      });
      if (result.count !== 1) throw new AppError("CONFLICT", "This page just changed. Reload it and try again.");
      const row = await tx.page.findUniqueOrThrow({ where: { id: page.id }, select: verificationSelect });
      await recordActivity(tx, {
        workspaceId: row.workspaceId, actorUserId: userId, actorLabel: label, kind: "PAGE_VERIFIED",
        subjectType: "PAGE", subjectId: row.id, summary: { title: row.title, until: formatDay(until) },
      });
      return row;
    });

    const view = verificationView(updated, await timeZoneOf(updated.ownerId), now);
    // Always set: the row was just written with every verification field.
    return view!;
  },

  // Remove verification (FR-62). Removing from a page that is not verified is a no-op.
  async remove(userId: string, input: PageInput): Promise<{ ok: true }> {
    const page = await requirePage(prisma, userId, input.pageId, "verify");
    const result = await prisma.page.updateMany({
      where: { id: page.id, verifiedAt: { not: null } },
      data: {
        verifiedAt: null, verifiedById: null, verifiedByLabel: null, verifiedUntil: null,
        verificationNotifiedFor: null, editorsSinceVerified: [],
      },
    });
    if (result.count) emitPage({ id: page.id, workspaceId: page.workspaceId, access: page.access, createdById: page.createdById }, "page.changed", { by: userId });
    return { ok: true };
  },
};
