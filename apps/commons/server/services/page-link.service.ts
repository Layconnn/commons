import type {
  BacklinkItem,
  DecisionCard,
  DecisionPages,
  PageDecisionItem,
  PageDecisionInput,
  PageEmbedsInput,
  PageInput,
} from "@repo/validators/page";

import { Prisma } from "../../app/generated/prisma/client";
import { prisma } from "../db/prisma";
import { AppError } from "../errors/app-error";
import { readablePageFilter, requirePage } from "../pages/page.access";
import { actorLabel } from "./decision-record";
import { APPROVING_STATES } from "./decision-review.service";
import { hasFullMember } from "../enterprise/membership";

// Links between pages and decisions (knowledge TDD, APIs; FRD FR-27 to FR-33).
// Every list reads the PageReference projection, which derive rebuilds from
// the document, so a link removed from the text leaves these lists on the next
// derive (FR-33). Source pages are always filtered through
// readablePageFilter: a private page's references are visible to its creator
// only, and trashed pages and templates never show (NFR-2, NFR-7).

type Db = Prisma.TransactionClient;

// A page lists at most this many backlinks or mentions (the newest edited first).
export const LINK_LIST_MAX = 200;

const cardSelect = {
  id: true,
  type: true,
  question: true,
  status: true,
  outcome: true,
  deletedAt: true,
  revisitAt: true,
  createdAt: true,
  owner: { select: { id: true, name: true, username: true } },
  reviews: { select: { state: true } },
  replacementLink: { select: { replacementDecision: { select: { id: true, question: true, deletedAt: true } } } },
} as const;

type CardRow = Prisma.DecisionGetPayload<{ select: typeof cardSelect }>;

// A decision that no longer exists (or never did) in the page's workspace.
export function deletedCard(id: string): DecisionCard {
  return { id, state: "deleted", type: null, question: null, status: null, outcome: null, owner: null, reviews: null, revisitAt: null, supersededBy: null };
}

function toCard(row: CardRow): DecisionCard {
  if (row.deletedAt) return deletedCard(row.id);
  // Withdrawn reviewers are no longer asked; "2 of 3 approved" counts the rest (H2 reviews).
  const active = row.reviews.filter((review) => review.state !== "WITHDRAWN");
  const replacement = row.replacementLink?.replacementDecision;
  return {
    id: row.id,
    state: "ok",
    type: row.type,
    question: row.question,
    status: row.status,
    // The outcome is shown once decided (FR-28); a proposal's draft outcome stays on its record.
    outcome: row.status === "PROPOSED" ? null : row.outcome,
    owner: row.owner ? { id: row.owner.id, label: actorLabel(row.owner) } : null,
    reviews: active.length ? { approved: active.filter((review) => APPROVING_STATES.includes(review.state)).length, requested: active.length } : null,
    revisitAt: row.revisitAt,
    supersededBy: replacement && !replacement.deletedAt ? { id: replacement.id, question: replacement.question } : null,
  };
}

// Cards for these decisions of one workspace, in the order asked; unknown,
// foreign and deleted ids come back as "deleted" cards.
export async function decisionCards(db: Db, workspaceId: string, decisionIds: readonly string[]): Promise<DecisionCard[]> {
  if (!decisionIds.length) return [];
  const rows = await db.decision.findMany({ where: { workspaceId, id: { in: [...new Set(decisionIds)] } }, select: cardSelect });
  const byId = new Map(rows.map((row) => [row.id, toCard(row)]));
  return decisionIds.map((id) => byId.get(id) ?? deletedCard(id));
}

type LinkRow = { pageId: string; title: string; icon: string | null; blockId: string; snippet: string };

// Readable pages (other than `exceptPageIds`) holding a reference that
// matches `target`, once per page with its first linking block.
async function linkingPages(userId: string, workspaceId: string, target: Prisma.Sql, exceptPageIds: string[]): Promise<BacklinkItem[]> {
  const except = exceptPageIds.length ? Prisma.sql`AND p."id" NOT IN (${Prisma.join(exceptPageIds)})` : Prisma.empty;
  const rows = await prisma.$queryRaw<(LinkRow & { lastEditedAt: Date | null })[]>`
    SELECT * FROM (
      SELECT DISTINCT ON (p."id") p."id" AS "pageId", p."title", p."icon", p."lastEditedAt", r."blockId", r."snippet"
      FROM "PageReference" r
      JOIN "Page" p ON p."id" = r."pageId"
      WHERE r."workspaceId" = ${workspaceId} AND ${target} ${except}
        AND ${readablePageFilter(userId)}
      ORDER BY p."id", r."createdAt" ASC, r."blockId" ASC
    ) linked
    ORDER BY linked."lastEditedAt" DESC NULLS LAST, linked."title" ASC, linked."pageId" ASC
    LIMIT ${LINK_LIST_MAX}`;
  return rows.map(({ pageId, title, icon, blockId, snippet }) => ({ pageId, title, icon, blockId, snippet }));
}

async function requireDecision(userId: string, input: PageDecisionInput) {
  const decision = await prisma.decision.findFirst({
    where: { id: input.decisionId, workspaceId: input.workspaceId, deletedAt: null, workspace: { members: hasFullMember(userId) } },
    select: { id: true, workspaceId: true, sourcePageId: true, sourcePageBlockId: true },
  });
  if (!decision) throw new AppError("NOT_FOUND", "Decision not found.");
  return decision;
}

export const pageLinkService = {
  // "Linked from" (FR-27): pages whose current content links to this one.
  async backlinks(userId: string, input: PageInput): Promise<BacklinkItem[]> {
    const page = await requirePage(prisma, userId, input.pageId, "read");
    return linkingPages(userId, page.workspaceId, Prisma.sql`r."targetPageId" = ${page.id} AND r."kind" = 'PAGE_LINK'`, [page.id]);
  },

  // "Decisions from this page" (FR-31): proposed from it, embedded in it, or
  // both, each once; deleted decisions leave the list (their embeds say so).
  async decisionsFrom(userId: string, input: PageInput): Promise<PageDecisionItem[]> {
    const page = await requirePage(prisma, userId, input.pageId, "read");
    const [sourced, embedded] = await Promise.all([
      prisma.decision.findMany({ where: { workspaceId: page.workspaceId, sourcePageId: page.id, deletedAt: null }, select: { id: true } }),
      prisma.pageReference.findMany({
        where: { pageId: page.id, kind: "DECISION_EMBED", targetDecisionId: { not: null } },
        select: { targetDecisionId: true },
      }),
    ]);
    const sourcedIds = new Set(sourced.map((row) => row.id));
    const embeddedIds = new Set(embedded.map((row) => row.targetDecisionId!));
    const ids = [...new Set([...sourcedIds, ...embeddedIds])];
    if (!ids.length) return [];
    const rows = await prisma.decision.findMany({ where: { workspaceId: page.workspaceId, id: { in: ids }, deletedAt: null }, select: cardSelect, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
    return rows.map((row) => ({ decision: toCard(row), sourced: sourcedIds.has(row.id), embedded: embeddedIds.has(row.id) }));
  },

  // A decision record's "Pages" (FR-32): its source page for readers of it
  // ("From a private page" otherwise), and the readable pages embedding or
  // linking it, the source left out.
  async forDecision(userId: string, input: PageDecisionInput): Promise<DecisionPages> {
    const decision = await requireDecision(userId, input);
    let source: DecisionPages["source"] = null;
    let sourceHidden = false;
    if (decision.sourcePageId) {
      const [readable] = await prisma.$queryRaw<{ id: string; title: string; icon: string | null }[]>`
        SELECT p."id", p."title", p."icon" FROM "Page" p
        WHERE p."id" = ${decision.sourcePageId} AND p."workspaceId" = ${decision.workspaceId} AND ${readablePageFilter(userId)}`;
      if (readable) source = { pageId: readable.id, title: readable.title, icon: readable.icon, blockId: decision.sourcePageBlockId };
      else {
        // A page in the trash is simply not shown; someone else's private page says so.
        const hidden = await prisma.page.findFirst({ where: { id: decision.sourcePageId, archivedAt: null }, select: { id: true } });
        sourceHidden = Boolean(hidden);
      }
    }
    const mentionedIn = await linkingPages(
      userId,
      decision.workspaceId,
      Prisma.sql`r."targetDecisionId" = ${decision.id} AND r."kind" IN ('DECISION_EMBED', 'DECISION_LINK')`,
      decision.sourcePageId ? [decision.sourcePageId] : [],
    );
    return { source, sourceHidden, mentionedIn };
  },

  // The live cards for a page's embeds and chips (FR-28, FR-29), in one call.
  async embeds(userId: string, input: PageEmbedsInput): Promise<DecisionCard[]> {
    const page = await requirePage(prisma, userId, input.pageId, "read");
    return decisionCards(prisma, page.workspaceId, input.decisionIds);
  },
};
