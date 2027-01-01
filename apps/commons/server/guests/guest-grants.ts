import type { GuestGrantInput, GuestGrantKind } from "@repo/validators/enterprise";

import type { ConversationKind, Prisma } from "../../app/generated/prisma/client";
import { liveDriver } from "../live/drivers";
import { emitLive } from "../live/publish";
import { captureError } from "../observability/sentry";
import { canReadPage } from "../pages/page.access";
import { emitConversation, emitToUsers } from "../realtime/audience";
import { canReadConversation } from "../services/conversation.access";
import { messageService } from "../services/message.service";

// Sharing one channel, page or decision with a guest, and taking it back (H7
// TDD, Guests; FRD FR-20, FR-22). The invite, the Guests page, joining and
// removal all come through here, so a grant always means the same rows.

type Db = Prisma.TransactionClient;
type Tx = Prisma.TransactionClient;

export type GrantTarget = {
  kind: GuestGrantKind;
  id: string;
  title: string;
  href: string;
  // A private channel or page: named only to people who can open it.
  private: boolean;
  conversation: { id: string; workspaceId: string; kind: ConversationKind } | null;
};

export const targetHref = (workspaceId: string, kind: GuestGrantKind, id: string) =>
  `/workspace/${workspaceId}/${kind === "CHANNEL" ? "c" : kind === "PAGE" ? "pages" : "decisions"}/${id}`;

// What is being shared, if the person sharing it may: a channel that is not
// archived (a private one only if they are in it), an ordinary page they can
// read, or a decision. granterId null (their account is gone) can no longer
// vouch for anything private.
export async function resolveGrantTarget(db: Db, workspaceId: string, granterId: string | null, grant: Pick<GuestGrantInput, "kind" | "targetId">): Promise<GrantTarget | null> {
  const base = { id: grant.targetId, href: targetHref(workspaceId, grant.kind, grant.targetId) };
  if (grant.kind === "CHANNEL") {
    const channel = await db.conversation.findFirst({
      where: { id: grant.targetId, workspaceId, archivedAt: null, kind: { in: ["PUBLIC_CHANNEL", "PRIVATE_CHANNEL"] } },
      select: { id: true, workspaceId: true, kind: true, name: true },
    });
    if (!channel) return null;
    const isPrivate = channel.kind === "PRIVATE_CHANNEL";
    if (isPrivate && !(granterId && await canReadConversation(db, granterId, channel.id))) return null;
    return { ...base, kind: "CHANNEL", title: `#${channel.name ?? ""}`, private: isPrivate, conversation: { id: channel.id, workspaceId: channel.workspaceId, kind: channel.kind } };
  }
  if (grant.kind === "PAGE") {
    const page = await db.page.findFirst({
      where: { id: grant.targetId, workspaceId, kind: "PAGE", databaseId: null, isTemplate: false, archivedAt: null },
      select: { id: true, title: true, access: true },
    });
    if (!page) return null;
    const isPrivate = page.access === "PRIVATE";
    if (isPrivate && !(granterId && await canReadPage(db, granterId, page.id))) return null;
    return { ...base, kind: "PAGE", title: page.title.trim() || "Untitled", private: isPrivate, conversation: null };
  }
  const decision = await db.decision.findFirst({ where: { id: grant.targetId, workspaceId, deletedAt: null }, select: { question: true } });
  return decision ? { ...base, kind: "DECISION", title: decision.question, private: false, conversation: null } : null;
}

// What the audit log calls it: private things are not named to every admin.
export const auditLabelOf = (target: Pick<GrantTarget, "kind" | "title" | "private">) =>
  target.private ? (target.kind === "CHANNEL" ? "a private channel" : "a private page") : target.title;

const targetColumns = (grant: Pick<GuestGrantInput, "kind" | "targetId">) => ({
  conversationId: grant.kind === "CHANNEL" ? grant.targetId : null,
  pageId: grant.kind === "PAGE" ? grant.targetId : null,
  decisionId: grant.kind === "DECISION" ? grant.targetId : null,
});

const targetWhere = (grant: Pick<GuestGrantInput, "kind" | "targetId">): Prisma.GuestGrantWhereInput =>
  (grant.kind === "CHANNEL" ? { conversationId: grant.targetId } : grant.kind === "PAGE" ? { pageId: grant.targetId } : { decisionId: grant.targetId });

// Gives the guest one thing: the grant row, and for a channel their place in
// it with its line ("Ada added Lin."). Sharing a page again changes its
// access. line: who the channel's line is by, and what it says.
export async function applyGrant(tx: Tx, input: {
  workspaceId: string;
  guestId: string;
  grant: GuestGrantInput;
  target: GrantTarget;
  grantedById: string | null;
  line: { actor: { userId: string | null; label: string }; action: "added" | "joined" };
}): Promise<{ id: string; createdAt: Date; created: boolean }> {
  const { workspaceId, guestId, grant, target } = input;
  const existing = await tx.guestGrant.findFirst({ where: { workspaceId, userId: guestId, ...targetWhere(grant) }, select: { id: true, createdAt: true } });
  const row = existing
    ? await tx.guestGrant.update({ where: { id: existing.id }, data: { access: grant.access, grantedById: input.grantedById }, select: { id: true, createdAt: true } })
    : await tx.guestGrant.create({
      data: { workspaceId, userId: guestId, kind: grant.kind, ...targetColumns(grant), access: grant.access, grantedById: input.grantedById },
      select: { id: true, createdAt: true },
    });
  if (target.conversation) {
    const { count } = await tx.conversationMember.createMany({ data: [{ conversationId: target.id, workspaceId, userId: guestId, lastReadAt: new Date() }], skipDuplicates: true });
    if (count) {
      await tx.conversation.update({ where: { id: target.id }, data: { memberCount: { increment: count } } });
      await messageService.postSystem(tx, target.conversation, input.line.actor, input.line.action === "joined" ? { action: "joined" } : { action: "added", userIds: [guestId] });
      await emitConversation(target.conversation, { k: "conversation.changed", ...(input.line.actor.userId ? { by: input.line.actor.userId } : {}) }, tx);
    }
  }
  return { ...row, created: !existing };
}

// Takes one thing back: the grant, their place in the channel, and the
// notifications that would still point at it.
export async function revokeGrant(tx: Tx, input: {
  grant: { id: string; workspaceId: string; userId: string; conversationId: string | null; pageId: string | null; decisionId: string | null };
  actor: { userId: string; label: string };
}): Promise<void> {
  const { grant, actor } = input;
  await tx.guestGrant.delete({ where: { id: grant.id } });
  if (grant.conversationId) {
    const conversation = await tx.conversation.findUnique({ where: { id: grant.conversationId }, select: { id: true, workspaceId: true, kind: true } });
    const { count } = await tx.conversationMember.deleteMany({ where: { conversationId: grant.conversationId, userId: grant.userId } });
    if (conversation && count) {
      const after = await tx.conversation.update({ where: { id: conversation.id }, data: { memberCount: { decrement: count } }, select: { memberCount: true } });
      // A private channel left empty is archived (real time FR-5).
      if (after.memberCount > 0) await messageService.postSystem(tx, conversation, actor, { action: "removed", userIds: [grant.userId] });
      else if (conversation.kind === "PRIVATE_CHANNEL") await tx.conversation.updateMany({ where: { id: conversation.id, archivedAt: null }, data: { archivedAt: new Date() } });
      await emitConversation(conversation, { k: "conversation.changed", by: actor.userId }, tx);
      if (conversation.kind === "PRIVATE_CHANNEL") emitToUsers(conversation, { k: "conversation.changed", by: actor.userId }, [grant.userId]);
    }
  }
  const pointing: Prisma.NotificationWhereInput[] = [
    ...(grant.conversationId ? [{ conversationId: grant.conversationId }] : []),
    ...(grant.pageId ? [{ pageId: grant.pageId }] : []),
    ...(grant.decisionId ? [{ metadata: { path: ["decisionId"], equals: grant.decisionId } }] : []),
  ];
  const { count } = await tx.notification.deleteMany({ where: { workspaceId: grant.workspaceId, recipientUserId: grant.userId, OR: pointing } });
  if (count) emitLive({ k: "notification.read", u: grant.userId, by: actor.userId });
}

// After a page is unshared: their live connection is issued again without the
// page's channel (as when a page becomes private). Best effort.
export async function revokeLiveChannels(userId: string): Promise<void> {
  try {
    await liveDriver()?.revokeUser(userId);
  } catch (error) {
    captureError(error, { area: "guest-revoke" });
  }
}

// The Guests page, the guest's own list and every open item follow.
export function emitGuestChanged(workspaceId: string, guestId: string, by: string | null) {
  emitLive({ k: "guest.changed", w: workspaceId, u: guestId, ...(by ? { by } : {}) });
}
