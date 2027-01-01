import type { Prisma } from "../../app/generated/prisma/client";
import { prisma } from "../db/prisma";
import { AppError } from "../errors/app-error";
import type { AccessibleConversation } from "../services/conversation.access";
import { announce, archiveIfEmpty, lockedChannel, refuseArchived, requireSteward, systemLine } from "../services/channel.service";
import { notificationService } from "../services/notification.service";
import { lockTeam, TEAM_ARCHIVED } from "./team-access";

// Teams in channels (H7 TDD, Teams; FRD FR-11). Adding a team joins its
// members who are not participants yet, marked with viaTeamId; from then on
// the team service keeps the channel in step through syncTeamChannels.
// Someone who was already in the channel keeps their own membership, so they
// stay when the team, or their place in it, goes.
//
// Every change locks the team, then the channel (channels in id order), so
// a person added to a team while the team is added to a channel is never
// missed. Leaving the workspace needs nothing here: conversation memberships
// go with the workspace membership.
type Db = Prisma.TransactionClient;
type Channel = Pick<AccessibleConversation, "id" | "workspaceId" | "kind" | "name">;
type Actor = { userId: string; label: string };

const GENERAL_HAS_EVERYONE = "Everyone is already in #general.";

const teamPeople = async (db: Db, teamId: string) =>
  (await db.teamMember.findMany({ where: { teamId, membership: { role: { not: "GUEST" } } }, select: { userId: true } })).map((row) => row.userId);

// Joins the people who are not in the channel yet; returns them.
async function joinThroughTeam(db: Db, channel: Channel, teamId: string, userIds: readonly string[], actor: Actor | undefined): Promise<string[]> {
  const existing = await db.conversationMember.findMany({ where: { conversationId: channel.id, userId: { in: [...userIds] } }, select: { userId: true } });
  const already = new Set(existing.map((row) => row.userId));
  const added = userIds.filter((id) => !already.has(id));
  if (!added.length) return [];
  await db.conversationMember.createMany({ data: added.map((userId) => ({ conversationId: channel.id, workspaceId: channel.workspaceId, userId, viaTeamId: teamId })) });
  await db.conversation.update({ where: { id: channel.id }, data: { memberCount: { increment: added.length } } });
  const line = actor ? await systemLine(db, channel, actor, { action: "added", userIds: added }) : null;
  await announce(db, channel, actor?.userId, { lines: line ? [line] : [] });
  return added;
}

// Removes the people whose only path to the channel was this team. Someone
// another team in the channel also brings in stays, through that team.
async function leaveThroughTeam(db: Db, channel: Channel, teamId: string, userIds: readonly string[], actor: Actor | undefined): Promise<string[]> {
  const joined = await db.conversationMember.findMany({ where: { conversationId: channel.id, viaTeamId: teamId, userId: { in: [...userIds] } }, select: { userId: true } });
  if (!joined.length) return [];
  const ids = joined.map((row) => row.userId);
  const others = await db.conversationTeam.findMany({
    where: { conversationId: channel.id, teamId: { not: teamId }, team: { archivedAt: null } },
    orderBy: { createdAt: "asc" },
    select: { teamId: true, team: { select: { members: { where: { userId: { in: ids } }, select: { userId: true } } } } },
  });
  const kept = new Map<string, string>();
  for (const other of others) for (const { userId } of other.team.members) if (!kept.has(userId)) kept.set(userId, other.teamId);
  for (const [userId, viaTeamId] of kept) {
    await db.conversationMember.update({ where: { conversationId_userId: { conversationId: channel.id, userId } }, data: { viaTeamId } });
  }
  const removed = ids.filter((id) => !kept.has(id));
  if (!removed.length) return [];
  await db.conversationMember.deleteMany({ where: { conversationId: channel.id, userId: { in: removed } } });
  const after = await db.conversation.update({ where: { id: channel.id }, data: { memberCount: { decrement: removed.length } }, select: { memberCount: true } });
  const line = actor && after.memberCount > 0 ? await systemLine(db, channel, actor, { action: "removed", userIds: removed }) : null;
  await archiveIfEmpty(db, channel);
  await announce(db, channel, actor?.userId, { lines: line ? [line] : [], formerIds: removed });
  return removed;
}

// After people join or leave a team, in the same transaction and with the
// team locked: the team's channels follow.
export async function syncTeamChannels(db: Db, teamId: string, change: { added: readonly string[]; removed: readonly string[]; actor?: Actor }): Promise<void> {
  if (!change.added.length && !change.removed.length) return;
  const links = await db.conversationTeam.findMany({ where: { teamId }, orderBy: { conversationId: "asc" }, select: { conversationId: true } });
  for (const { conversationId } of links) {
    await db.$queryRaw`SELECT "id" FROM "Conversation" WHERE "id" = ${conversationId} FOR UPDATE`;
    const channel = await db.conversation.findUniqueOrThrow({ where: { id: conversationId }, select: { id: true, workspaceId: true, kind: true, name: true } });
    await joinThroughTeam(db, channel, teamId, change.added, change.actor);
    await leaveThroughTeam(db, channel, teamId, change.removed, change.actor);
  }
}

// A channel steward (its creator or a manager) who can see the channel.
export async function addTeamToChannel(userId: string, input: { workspaceId: string; teamId: string; conversationId: string }): Promise<{ added: number }> {
  const result = await prisma.$transaction(async (tx) => {
    const team = await lockTeam(tx, input.teamId);
    if (team.archivedAt) throw new AppError("CONFLICT", TEAM_ARCHIVED);
    const { actor, channel } = await lockedChannel(tx, userId, { workspaceId: input.workspaceId, conversationId: input.conversationId });
    if (channel.isGeneral) throw new AppError("BAD_REQUEST", GENERAL_HAS_EVERYONE);
    requireSteward(channel, userId);
    refuseArchived(channel, userId);
    const { count } = await tx.conversationTeam.createMany({ data: [{ conversationId: channel.id, teamId: team.id, workspaceId: team.workspaceId, addedById: userId }], skipDuplicates: true });
    const added = await joinThroughTeam(tx, channel, team.id, await teamPeople(tx, team.id), actor);
    // Nobody new: the team still shows in the channel's people.
    if (count && !added.length) await announce(tx, channel, userId);
    return { actor, channel, added };
  }, { timeout: 15_000 });
  // After commit, best effort, as when people are added one by one.
  const recipients = result.added.filter((id) => id !== userId);
  if (result.channel.kind === "PRIVATE_CHANNEL" && recipients.length) {
    await notificationService.enqueueDirect({
      actorUserId: userId, workspaceId: input.workspaceId, type: "CHANNEL_ADDED", recipientUserIds: recipients,
      message: `${result.actor.label} added you to #${result.channel.name ?? ""}.`,
      dedupeKey: `channel-added:${result.channel.id}:${Date.now()}`,
      conversationId: result.channel.id,
    });
  }
  return { added: result.added.length };
}

export async function removeTeamFromChannel(userId: string, input: { workspaceId: string; teamId: string; conversationId: string }): Promise<{ removed: number }> {
  return prisma.$transaction(async (tx) => {
    const team = await lockTeam(tx, input.teamId);
    const { actor, channel } = await lockedChannel(tx, userId, { workspaceId: input.workspaceId, conversationId: input.conversationId });
    requireSteward(channel, userId);
    refuseArchived(channel, userId);
    const { count } = await tx.conversationTeam.deleteMany({ where: { conversationId: channel.id, teamId: team.id } });
    if (!count) throw new AppError("NOT_FOUND", "That team isn't in this channel.");
    const via = await tx.conversationMember.findMany({ where: { conversationId: channel.id, viaTeamId: team.id }, select: { userId: true } });
    const removed = await leaveThroughTeam(tx, channel, team.id, via.map((row) => row.userId), actor);
    if (!removed.length) await announce(tx, channel, userId);
    return { removed: removed.length };
  }, { timeout: 15_000 });
}
