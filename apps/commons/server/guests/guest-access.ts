import { Prisma } from "../../app/generated/prisma/client";

// Guest-aware hooks (H7 TDD, Foundation; FRD FR-20). The guest-aware places
// call these with their final signatures; row 1 ships them closed (every
// hook answers "no access"), so a guest is refused everywhere exactly like a
// non-member. Row 4 replaces the bodies with the grant checks.

type Db = Prisma.TransactionClient;

export type GuestConversationAccess = { grantId: string; access: "PARTICIPATE" };
export type GuestPageAccess = { grantId: string; access: "READ" | "COMMENT" };
export type GuestDecisionAccess = { grantId: string; access: "PARTICIPATE" };

// In requireConversation: a guest is a participant only through a CHANNEL
// grant (read, post, react, thread); the public-channel read path stays closed.
export async function guestConversationAccess(db: Db, userId: string, conversationId: string): Promise<GuestConversationAccess | null> {
  void db; void userId; void conversationId;
  return null;
}

// OR-ed into readablePageFilter: pages the guest holds a PAGE grant for.
export function guestPageGrantSql(userId: string, alias = "p"): Prisma.Sql {
  void userId; void alias;
  return Prisma.sql`FALSE`;
}

// The same for readablePageWhere (Prisma queries).
export function guestPageWhere(userId: string): Prisma.PageWhereInput {
  void userId;
  return { id: { in: [] } };
}

// In requirePage, modes read and comment only.
export async function guestPageAccess(db: Db, userId: string, pageId: string): Promise<GuestPageAccess | null> {
  void db; void userId; void pageId;
  return null;
}

// In decisionService.getById and the dissent and reaction services: read the
// record, react, and record, edit and withdraw their own dissent.
export async function guestDecisionAccess(db: Db, userId: string, decisionId: string): Promise<GuestDecisionAccess | null> {
  void db; void userId; void decisionId;
  return null;
}
