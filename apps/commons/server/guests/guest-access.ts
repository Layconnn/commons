import type { Prisma } from "../../app/generated/prisma/client";
import { notHeldWhere } from "../two-step/context";

// What a guest may open (H7 TDD, Foundation; FRD FR-20). A guest is refused
// everywhere exactly like a non-member, except where a caller says
// `guests: true` to requireConversation or requirePage, and the decision
// record: those paths, and only those, come here and look for a grant. Lists
// (trees, search, pickers, Home) never do: a guest's list is guest.sharedWithMe.
//
// A grant works only while its holder is still a guest and before their end
// date, so access stops on time even if the sweep that removes them is late.

type Db = Prisma.TransactionClient;

export type GuestConversationAccess = { grantId: string; access: "PARTICIPATE" };
export type GuestPageAccess = { grantId: string; access: "READ" | "COMMENT" };
export type GuestDecisionAccess = { grantId: string; access: "PARTICIPATE" };

// membership: guest-aware (a current guest whose end date has not passed)
export const activeGuestWhere = (now = new Date()): Prisma.WorkspaceMemberWhereInput => ({ role: "GUEST", OR: [{ guestExpiresAt: null }, { guestExpiresAt: { gt: now } }] });

// In requireConversation: a guest is a participant only through a CHANNEL
// grant (read, post, react, thread); the public-channel read path stays closed.
export async function guestConversationAccess(db: Db, userId: string, conversationId: string): Promise<GuestConversationAccess | null> {
  const grant = await db.guestGrant.findFirst({
    where: { userId, conversationId, kind: "CHANNEL", membership: activeGuestWhere(), ...notHeldWhere(userId), conversation: { kind: { in: ["PUBLIC_CHANNEL", "PRIVATE_CHANNEL"] } } },
    select: { id: true },
  });
  return grant ? { grantId: grant.id, access: "PARTICIPATE" } : null;
}

// The pages shared with a guest: ordinary pages, not databases, rows,
// templates or the trash. A private page counts only when its creator shared
// it, so making a page private closes it to guests someone else invited.
export async function guestPageGrants(db: Db, userId: string, where: { workspaceId?: string; pageId?: string } = {}): Promise<Map<string, GuestPageAccess>> {
  const grants = await db.guestGrant.findMany({
    where: {
      userId, kind: "PAGE", ...where, membership: activeGuestWhere(), ...notHeldWhere(userId),
      page: { kind: "DOC", databaseId: null, isTemplate: false, archivedAt: null },
    },
    select: { id: true, pageId: true, access: true, grantedById: true, page: { select: { access: true, createdById: true } } },
  });
  return new Map(grants
    .filter((grant) => grant.page && (grant.page.access !== "PRIVATE" || (grant.grantedById !== null && grant.grantedById === grant.page.createdById)))
    .map((grant) => [grant.pageId!, { grantId: grant.id, access: grant.access === "COMMENT" ? "COMMENT" : "READ" }]));
}

// In requirePage, modes read and comment only.
export async function guestPageAccess(db: Db, userId: string, pageId: string): Promise<GuestPageAccess | null> {
  return (await guestPageGrants(db, userId, { pageId })).get(pageId) ?? null;
}

// In decisionService.getById and the dissent service: read the record, and
// record, edit and withdraw their own dissent.
export async function guestDecisionAccess(db: Db, userId: string, decisionId: string): Promise<GuestDecisionAccess | null> {
  const grant = await db.guestGrant.findFirst({
    where: { userId, decisionId, kind: "DECISION", membership: activeGuestWhere(), ...notHeldWhere(userId), decision: { deletedAt: null } },
    select: { id: true },
  });
  return grant ? { grantId: grant.id, access: "PARTICIPATE" } : null;
}

// Of these people, the ones who are guests of the workspace now, for the
// "Guest" label beside their names (FR-23).
export async function guestIdsAmong(db: Db, workspaceId: string, userIds: Iterable<string | null | undefined>): Promise<Set<string>> {
  const wanted = [...new Set([...userIds].filter((id): id is string => Boolean(id)))];
  if (!wanted.length) return new Set();
  // membership: guest-aware
  const rows = await db.workspaceMember.findMany({ where: { workspaceId, userId: { in: wanted }, role: "GUEST" }, select: { userId: true } });
  return new Set(rows.map((row) => row.userId));
}
