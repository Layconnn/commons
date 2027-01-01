import { pageTitleOrUntitled } from "../../lib/pages/labels";
import { addDaysTo, REVIEW_WINDOW_DAYS, reviewLine } from "../../lib/pages/verification";
import { prisma } from "../db/prisma";
import type { NeedItem, NeedProvider } from "./home.service";
import { hasFullMember } from "../enterprise/membership";

// "Needs you" items for verified pages (knowledge FRD, FR-60): pages the
// member owns whose verification runs out within 7 days or has run out, as
// PAGE_REVIEW items with pageId set (Home ranks them beside revisits). Read
// from the dates, not from notifications, so verifying again or removing the
// verification clears the item at once (page.changed refetches
// home.needsYou). today is the member's calendar day (their time zone), so
// the window and "ran out" match the badge. Pages in the trash, templates
// and pages in workspaces they have left never show. Pages that need an
// owner are shown to managers on the page and in the browser's Needs review
// filter (FR-63), not here.
const LIMIT = 100;

export const verificationNeeds: NeedProvider = async ({ userId, today }) => {
  const pages = await prisma.page.findMany({
    where: {
      ownerId: userId,
      verifiedUntil: { not: null, lte: addDaysTo(today, REVIEW_WINDOW_DAYS) },
      archivedAt: null,
      isTemplate: false,
      access: { not: "PRIVATE" },
      workspace: { members: hasFullMember(userId) },
    },
    orderBy: [{ verifiedUntil: "asc" }, { id: "asc" }],
    take: LIMIT,
    select: { id: true, title: true, verifiedUntil: true, workspace: { select: { id: true, name: true } } },
  });
  return pages.map((page): NeedItem => {
    const until = page.verifiedUntil!;
    return {
      id: `page-review:${page.id}`,
      kind: "PAGE_REVIEW",
      workspace: page.workspace,
      title: pageTitleOrUntitled(page.title),
      actor: "Commons",
      discussionId: null,
      decisionId: null,
      pageId: page.id,
      at: until,
      notificationId: null,
      excerpt: reviewLine(until, until.getTime() <= today.getTime()),
      outcome: null,
      rationale: null,
      reviews: null,
      decisionVersion: null,
      replyToCommentId: null,
    };
  });
};
