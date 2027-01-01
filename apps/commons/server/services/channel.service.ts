import {
  CHANNEL_KINDS,
  type AddChannelMembersInput,
  type BrowseChannelsInput,
  type ChannelBrowseItem,
  type ChannelCreationPolicy,
  type ChannelMemberItem,
  type ChannelMembersInput,
  type ChannelRefInput,
  type CreateChannelInput,
  type RemoveChannelMemberInput,
  type SetChannelCreationPolicyInput,
  type UpdateChannelInput,
} from "@repo/validators/conversation";
import type { SystemMetadata } from "@repo/validators/message";
import { Prisma, type WorkspaceRole } from "../../app/generated/prisma/client";

import { ERROR_COPY } from "../../lib/realtime/labels";
import { prisma } from "../db/prisma";
import { AppError } from "../errors/app-error";
import { emitLive } from "../live/publish";
import { emitConversation, emitToUsers } from "../realtime/audience";
import { recordActivity } from "./activity.service";
import { CONVERSATION_NOT_FOUND, isChannelSteward, requireConversation, type AccessibleConversation } from "./conversation.access";
import { actorLabel, type Tx } from "./decision-record";
import { notificationService } from "./notification.service";
import { canPerformWorkspaceAction, WORKSPACE_ACTIONS } from "./workspace.permissions";
import { fullMemberWhere } from "../enterprise/membership";
import { recordAudit } from "../enterprise/audit";
import { bumpCapabilityVersion } from "../enterprise/capabilities";
import { notHeldSql } from "../two-step/context";

// Channels (real time FRD, F1 to F3, FR-1 to FR-10; TDD, APIs). Public
// channels are found in Browse and read by any member; private channels exist
// only for their participants (requireConversation answers NOT_FOUND to
// everyone else, NFR-2). Each change locks the channel row, so joins, leaves,
// removals and archiving are applied one at a time and the participant count
// stays true. Changes post a system line ("Ada joined."); public channels
// also write CHANNEL_* activity events in the same transaction (FR-64), which
// are their live notices. Private channels' notices go only to participants'
// own channels through emitConversation.

const NOT_A_MEMBER = "You are not a member of this workspace.";
const GENERAL_PROTECTED = {
  leave: "Everyone stays in #general, so it can't be left.",
  archive: "#general can't be archived.",
  rename: "#general can't be renamed.",
  remove: "Nobody can be removed from #general.",
} as const;
const STEWARDS_ONLY = "Only the channel's creator or a workspace manager can do that.";
const PARTICIPANTS_ONLY = "Join the channel to change its topic or description.";
const NOT_IN_CHANNEL = "You're not in this channel.";
const NOT_MEMBERS = "Only members of this workspace can be added to a channel.";
// Browse lists at most this many channels; the search box narrows it.
const BROWSE_LIMIT = 200;

type Actor = { userId: string; label: string };

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

const isManager = (role: WorkspaceRole) => canPerformWorkspaceAction(role, WORKSPACE_ACTIONS.UPDATE_WORKSPACE);

// The caller's role, with the membership row held through commit so a removal
// from the workspace and a channel change have a clear order.
async function lockMember(tx: Tx, workspaceId: string, userId: string): Promise<Actor & { role: WorkspaceRole }> {
  const rows = await tx.$queryRaw<Array<{ role: WorkspaceRole; name: string | null; username: string }>>`
    SELECT m."role", u."name", u."username"
    FROM "WorkspaceMember" m JOIN "User" u ON u."id" = m."userId" -- membership: full
    WHERE m."workspaceId" = ${workspaceId} AND m."userId" = ${userId} AND m."role" <> 'GUEST' AND ${notHeldSql(userId, Prisma.sql`m."workspaceId"`)}
    FOR SHARE OF m
  `;
  const row = rows[0];
  if (!row) throw new AppError("FORBIDDEN", NOT_A_MEMBER);
  return { userId, role: row.role, label: actorLabel(row) };
}

async function memberRole(workspaceId: string, userId: string): Promise<WorkspaceRole> {
  const member = await prisma.workspaceMember.findFirst({ where: fullMemberWhere(workspaceId, userId), select: { role: true } });
  if (!member) throw new AppError("FORBIDDEN", NOT_A_MEMBER);
  return member.role;
}

// Exported for teams in channels (H7 FR-11, server/teams/team-channels.ts), with
// the steward checks, system lines and notices below.
// The channel locked for this transaction, checked for the caller. Direct and
// group messages are not channels: a participant hears NOT_FOUND here too.
export async function lockedChannel(tx: Tx, userId: string, input: ChannelRefInput) {
  const actor = await lockMember(tx, input.workspaceId, userId);
  await tx.$queryRaw`SELECT "id" FROM "Conversation" WHERE "id" = ${input.conversationId} AND "workspaceId" = ${input.workspaceId} FOR UPDATE`;
  const channel = await requireConversation(tx, userId, input.conversationId, "read", { workspaceId: input.workspaceId });
  if (!(CHANNEL_KINDS as readonly string[]).includes(channel.kind)) throw new AppError("NOT_FOUND", CONVERSATION_NOT_FOUND);
  return { actor, channel };
}

export function refuseArchived(channel: AccessibleConversation, userId: string) {
  if (!channel.archivedAt) return;
  throw new AppError("FORBIDDEN", isChannelSteward(channel, userId) ? ERROR_COPY.archivedSteward : ERROR_COPY.archived);
}

export function requireSteward(channel: AccessibleConversation, userId: string) {
  if (!isChannelSteward(channel, userId)) throw new AppError("FORBIDDEN", STEWARDS_ONLY);
}

// A system line (FRD, States and copy), stored with its metadata so names
// render current. Written here in the change's transaction; its notice goes
// out with the change's after commit.
export async function systemLine(tx: Tx, channel: Pick<AccessibleConversation, "id" | "workspaceId">, actor: Actor, metadata: SystemMetadata): Promise<string> {
  const line = await tx.message.create({
    data: {
      workspaceId: channel.workspaceId, conversationId: channel.id, authorId: actor.userId, authorLabel: actor.label,
      kind: "SYSTEM", body: "", metadata: metadata as Prisma.InputJsonValue,
    },
    select: { id: true, createdAt: true },
  });
  await tx.conversation.update({ where: { id: channel.id }, data: { lastMessageAt: line.createdAt } });
  // Your own line is never unread for you.
  await tx.conversationMember.updateMany({ where: { conversationId: channel.id, userId: actor.userId, lastReadAt: { lt: line.createdAt } }, data: { lastReadAt: line.createdAt } });
  return line.id;
}

function channelEvent(tx: Tx, channel: { id: string; workspaceId: string }, actor: Actor, kind: "CHANNEL_CREATED" | "CHANNEL_UPDATED" | "CHANNEL_ARCHIVED" | "CHANNEL_UNARCHIVED", summary: Record<string, string>) {
  return recordActivity(tx, {
    workspaceId: channel.workspaceId, actorUserId: actor.userId, actorLabel: actor.label,
    kind, subjectType: "CHANNEL", subjectId: channel.id, summary,
  });
}

// Live notices for a change, sent after commit (emitLive collects them).
// Participants as of the end of the transaction hear it, and so do people who
// just left or were removed from a private channel (it leaves their sidebar).
// A public channel's change already reached the workspace through its
// activity event when `logged`.
export async function announce(tx: Tx, channel: Pick<AccessibleConversation, "id" | "workspaceId" | "kind">, actorId: string | undefined, options: { lines?: string[]; logged?: boolean; formerIds?: string[] } = {}) {
  for (const lineId of options.lines ?? []) await emitConversation(channel, { k: "message.created", c: lineId, by: actorId }, tx);
  if (!options.logged || channel.kind !== "PUBLIC_CHANNEL") await emitConversation(channel, { k: "conversation.changed", by: actorId }, tx);
  if (options.formerIds?.length && channel.kind !== "PUBLIC_CHANNEL") emitToUsers(channel, { k: "conversation.changed", by: actorId }, options.formerIds);
}

// A private channel whose last participant left is archived (FR-5).
export async function archiveIfEmpty(tx: Tx, channel: Pick<AccessibleConversation, "id" | "kind">) {
  if (channel.kind !== "PRIVATE_CHANNEL") return;
  await tx.conversation.updateMany({ where: { id: channel.id, memberCount: { lte: 0 }, archivedAt: null }, data: { archivedAt: new Date() } });
}

async function policyOf(workspaceId: string): Promise<ChannelCreationPolicy> {
  const workspace = await prisma.workspace.findUnique({ where: { id: workspaceId }, select: { channelCreation: true } });
  return workspace?.channelCreation ?? "MEMBERS";
}

const canCreateWith = (policy: ChannelCreationPolicy, role: WorkspaceRole) => policy === "MEMBERS" || isManager(role);

export const channelService = {
  // FR-1, FR-2, FR-9: the creator is the only participant. A public channel
  // writes CHANNEL_CREATED; a private one tells only its creator's tabs.
  async create(userId: string, input: CreateChannelInput): Promise<{ conversationId: string; name: string }> {
    try {
      return await prisma.$transaction(async (tx) => {
        const actor = await lockMember(tx, input.workspaceId, userId);
        const workspace = await tx.workspace.findUniqueOrThrow({ where: { id: input.workspaceId }, select: { channelCreation: true } });
        if (!canCreateWith(workspace.channelCreation, actor.role)) throw new AppError("FORBIDDEN", ERROR_COPY.managersOnly);
        const taken = await tx.conversation.findFirst({ where: { workspaceId: input.workspaceId, name: input.name }, select: { id: true } });
        if (taken) throw new AppError("CONFLICT", ERROR_COPY.nameTaken(input.name));
        const kind = input.visibility === "PUBLIC" ? "PUBLIC_CHANNEL" : "PRIVATE_CHANNEL";
        const created = await tx.conversation.create({
          data: {
            workspaceId: input.workspaceId, kind, name: input.name, description: input.description || null,
            createdById: userId, createdByLabel: actor.label, memberCount: 1,
            members: { create: { userId } },
          },
          select: { id: true, workspaceId: true, kind: true, name: true },
        });
        if (kind === "PUBLIC_CHANNEL") await channelEvent(tx, created, actor, "CHANNEL_CREATED", { name: input.name });
        else await emitConversation({ ...created, participantIds: [userId] }, { k: "conversation.changed", by: userId });
        return { conversationId: created.id, name: input.name };
      });
    } catch (error) {
      // Two people choosing the same name at once: the unique index decides.
      if (isUniqueViolation(error)) throw new AppError("CONFLICT", ERROR_COPY.nameTaken(input.name));
      throw error;
    }
  },

  // FR-3, FR-7: public channels only, by name; archived ones on their own tab.
  async browse(userId: string, input: BrowseChannelsInput): Promise<ChannelBrowseItem[]> {
    await memberRole(input.workspaceId, userId);
    const query = input.query?.replace(/^#+/, "").trim().toLowerCase();
    const rows = await prisma.conversation.findMany({
      where: {
        workspaceId: input.workspaceId,
        kind: "PUBLIC_CHANNEL",
        archivedAt: input.archived ? { not: null } : null,
        ...(query ? { OR: [{ name: { contains: query } }, { description: { contains: query, mode: "insensitive" as const } }] } : {}),
      },
      orderBy: [{ isGeneral: "desc" }, { name: "asc" }],
      take: BROWSE_LIMIT,
      select: { id: true, name: true, description: true, memberCount: true, archivedAt: true, members: { where: { userId }, select: { userId: true } } },
    });
    return rows.map((row) => ({
      id: row.id, name: row.name ?? "", description: row.description, memberCount: row.memberCount,
      joined: row.members.length > 0, archivedAt: row.archivedAt,
    }));
  },

  // F2, FR-3: a public channel; posts "Ada joined.". Joining twice changes nothing.
  async join(userId: string, input: ChannelRefInput): Promise<{ conversationId: string }> {
    await prisma.$transaction(async (tx) => {
      const { actor, channel } = await lockedChannel(tx, userId, input);
      if (channel.participant) return;
      refuseArchived(channel, userId);
      await tx.conversationMember.create({ data: { conversationId: channel.id, workspaceId: channel.workspaceId, userId } });
      await tx.conversation.update({ where: { id: channel.id }, data: { memberCount: { increment: 1 } } });
      const line = await systemLine(tx, channel, actor, { action: "joined" });
      await announce(tx, channel, userId, { lines: [line] });
    });
    return { conversationId: input.conversationId };
  },

  // FR-5, FR-8: never #general; the last participant leaving a private
  // channel archives it.
  async leave(userId: string, input: ChannelRefInput): Promise<{ conversationId: string }> {
    await prisma.$transaction(async (tx) => {
      const { actor, channel } = await lockedChannel(tx, userId, input);
      if (channel.isGeneral) throw new AppError("FORBIDDEN", GENERAL_PROTECTED.leave);
      if (!channel.participant) throw new AppError("BAD_REQUEST", NOT_IN_CHANNEL);
      await tx.conversationMember.delete({ where: { conversationId_userId: { conversationId: channel.id, userId } } });
      const after = await tx.conversation.update({ where: { id: channel.id }, data: { memberCount: { decrement: 1 } }, select: { memberCount: true } });
      const line = after.memberCount > 0 ? await systemLine(tx, channel, actor, { action: "left" }) : null;
      await archiveIfEmpty(tx, channel);
      await announce(tx, channel, userId, { lines: line ? [line] : [], formerIds: [userId] });
    });
    return { conversationId: input.conversationId };
  },

  // FR-4: any participant adds workspace members, up to 50 at once. People
  // added to a private channel get CHANNEL_ADDED.
  async addMembers(userId: string, input: AddChannelMembersInput): Promise<{ added: number }> {
    const result = await prisma.$transaction(async (tx) => {
      const { actor, channel } = await lockedChannel(tx, userId, input);
      refuseArchived(channel, userId);
      if (!channel.participant) throw new AppError("FORBIDDEN", "Join the channel to add people.");
      const members = await tx.workspaceMember.findMany({ where: { ...fullMemberWhere(channel.workspaceId), userId: { in: input.userIds } }, select: { userId: true } });
      if (members.length !== input.userIds.length) throw new AppError("BAD_REQUEST", NOT_MEMBERS);
      const existing = await tx.conversationMember.findMany({ where: { conversationId: channel.id, userId: { in: input.userIds } }, select: { userId: true } });
      const already = new Set(existing.map((row) => row.userId));
      const added = input.userIds.filter((id) => !already.has(id));
      if (!added.length) return { channel, actor, added };
      await tx.conversationMember.createMany({ data: added.map((id) => ({ conversationId: channel.id, workspaceId: channel.workspaceId, userId: id })) });
      await tx.conversation.update({ where: { id: channel.id }, data: { memberCount: { increment: added.length } } });
      const line = await systemLine(tx, channel, actor, { action: "added", userIds: added });
      await announce(tx, channel, userId, { lines: [line] });
      return { channel, actor, added };
    });
    // After commit, best effort: the people are in even if the notice fails.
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
  },

  // FR-4: stewards remove participants, never from #general. Removing
  // yourself is Leave.
  async removeMember(userId: string, input: RemoveChannelMemberInput): Promise<{ removed: boolean }> {
    await prisma.$transaction(async (tx) => {
      const { actor, channel } = await lockedChannel(tx, userId, input);
      if (channel.isGeneral) throw new AppError("FORBIDDEN", GENERAL_PROTECTED.remove);
      requireSteward(channel, userId);
      refuseArchived(channel, userId);
      if (input.userId === userId) throw new AppError("BAD_REQUEST", "Choose Leave channel to leave it yourself.");
      const removed = await tx.conversationMember.deleteMany({ where: { conversationId: channel.id, userId: input.userId } });
      if (!removed.count) throw new AppError("NOT_FOUND", "They're not in this channel.");
      // A guest was here through a grant, which goes with them (H7 FR-22).
      const grants = await tx.guestGrant.deleteMany({ where: { workspaceId: channel.workspaceId, userId: input.userId, conversationId: channel.id } });
      if (grants.count) emitLive({ k: "guest.changed", w: channel.workspaceId, u: input.userId, by: userId });
      const after = await tx.conversation.update({ where: { id: channel.id }, data: { memberCount: { decrement: 1 } }, select: { memberCount: true } });
      const line = after.memberCount > 0 ? await systemLine(tx, channel, actor, { action: "removed", userIds: [input.userId] }) : null;
      await archiveIfEmpty(tx, channel);
      await announce(tx, channel, userId, { lines: line ? [line] : [], formerIds: [input.userId] });
    });
    return { removed: true };
  },

  // F3 People: participants by name, with their workspace role and whether
  // they can steward the channel.
  async members(userId: string, input: ChannelMembersInput): Promise<ChannelMemberItem[]> {
    const channel = await requireConversation(prisma, userId, input.conversationId, "read", { workspaceId: input.workspaceId, guests: true });
    if (!(CHANNEL_KINDS as readonly string[]).includes(channel.kind)) throw new AppError("NOT_FOUND", CONVERSATION_NOT_FOUND);
    const rows = await prisma.conversationMember.findMany({
      where: { conversationId: channel.id },
      select: {
        joinedAt: true,
        viaTeamId: true,
        membership: { select: { role: true, user: { select: { id: true, name: true, username: true, avatarKey: true } } } },
      },
    });
    // "via @platform" (H7 FR-11); guests cannot see teams.
    const teamIds = channel.role === "GUEST" ? [] : [...new Set(rows.flatMap((row) => (row.viaTeamId ? [row.viaTeamId] : [])))];
    const teams = new Map((teamIds.length ? await prisma.team.findMany({ where: { id: { in: teamIds } }, select: { id: true, handle: true } }) : []).map((team) => [team.id, team.handle]));
    return rows
      .map((row) => {
        const person = row.membership.user;
        const role = row.membership.role;
        return {
          id: person.id, label: actorLabel(person), username: person.username, avatarKey: person.avatarKey,
          role, joinedAt: row.joinedAt, steward: isChannelSteward({ createdById: channel.createdById, role }, person.id),
          viaTeam: (row.viaTeamId && teams.get(row.viaTeamId)) || null,
        };
      })
      .sort((a, b) => a.label.localeCompare(b.label, "en", { sensitivity: "base" }));
  },

  // FR-6: participants change the topic and description; stewards rename
  // (never #general). Each real change posts a system line and, for a public
  // channel, writes CHANNEL_UPDATED.
  async update(userId: string, input: UpdateChannelInput): Promise<{ conversationId: string; name: string }> {
    try {
      return await prisma.$transaction(async (tx) => {
        const { actor, channel } = await lockedChannel(tx, userId, input);
        refuseArchived(channel, userId);
        const current = await tx.conversation.findUniqueOrThrow({ where: { id: channel.id }, select: { name: true, topic: true, description: true } });
        const name = input.name !== undefined && input.name !== current.name ? input.name : undefined;
        const topic = input.topic !== undefined && (input.topic || null) !== current.topic ? input.topic || null : undefined;
        const description = input.description !== undefined && (input.description || null) !== current.description ? input.description || null : undefined;
        if (name !== undefined) {
          if (channel.isGeneral) throw new AppError("FORBIDDEN", GENERAL_PROTECTED.rename);
          requireSteward(channel, userId);
          const taken = await tx.conversation.findFirst({ where: { workspaceId: channel.workspaceId, name, id: { not: channel.id } }, select: { id: true } });
          if (taken) throw new AppError("CONFLICT", ERROR_COPY.nameTaken(name));
        }
        if ((topic !== undefined || description !== undefined) && !channel.participant) throw new AppError("FORBIDDEN", PARTICIPANTS_ONLY);
        const finalName = name ?? current.name ?? "";
        if (name === undefined && topic === undefined && description === undefined) return { conversationId: channel.id, name: finalName };

        await tx.conversation.update({
          where: { id: channel.id },
          data: { ...(name !== undefined ? { name } : {}), ...(topic !== undefined ? { topic } : {}), ...(description !== undefined ? { description } : {}) },
        });
        const lines: string[] = [];
        const isPublic = channel.kind === "PUBLIC_CHANNEL";
        if (name !== undefined) {
          lines.push(await systemLine(tx, channel, actor, { action: "renamed", name }));
          if (isPublic) await channelEvent(tx, channel, actor, "CHANNEL_UPDATED", { name, previousName: current.name ?? "", change: "renamed" });
        }
        if (topic !== undefined) {
          lines.push(await systemLine(tx, channel, actor, { action: "topic", ...(topic ? { topic } : {}) }));
          if (isPublic) await channelEvent(tx, channel, actor, "CHANNEL_UPDATED", { name: finalName, change: "topic" });
        }
        if (description !== undefined) {
          lines.push(await systemLine(tx, channel, actor, { action: "description" }));
          if (isPublic) await channelEvent(tx, channel, actor, "CHANNEL_UPDATED", { name: finalName, change: "description" });
        }
        await announce(tx, channel, userId, { lines, logged: true });
        return { conversationId: channel.id, name: finalName };
      });
    } catch (error) {
      if (isUniqueViolation(error) && input.name) throw new AppError("CONFLICT", ERROR_COPY.nameTaken(input.name));
      throw error;
    }
  },

  // FR-7: read-only for everyone, still in search and Browse → Archived.
  // Scheduled messages to it fail when they come due (the due runner checks
  // requireConversation(..., "post"), FR-44), so unarchiving first lets them send.
  async archive(userId: string, input: ChannelRefInput): Promise<{ conversationId: string }> {
    await prisma.$transaction(async (tx) => {
      const { actor, channel } = await lockedChannel(tx, userId, input);
      if (channel.isGeneral) throw new AppError("FORBIDDEN", GENERAL_PROTECTED.archive);
      requireSteward(channel, userId);
      if (channel.archivedAt) return;
      // The line goes in before the channel closes, as the last thing said.
      const line = await systemLine(tx, channel, actor, { action: "archived" });
      await tx.conversation.update({ where: { id: channel.id }, data: { archivedAt: new Date(), archivedById: userId } });
      if (channel.kind === "PUBLIC_CHANNEL") await channelEvent(tx, channel, actor, "CHANNEL_ARCHIVED", { name: channel.name ?? "" });
      await announce(tx, channel, userId, { lines: [line], logged: true });
    });
    return { conversationId: input.conversationId };
  },

  async unarchive(userId: string, input: ChannelRefInput): Promise<{ conversationId: string }> {
    await prisma.$transaction(async (tx) => {
      const { actor, channel } = await lockedChannel(tx, userId, input);
      requireSteward(channel, userId);
      if (!channel.archivedAt) return;
      await tx.conversation.update({ where: { id: channel.id }, data: { archivedAt: null, archivedById: null } });
      const line = await systemLine(tx, channel, actor, { action: "unarchived" });
      if (channel.kind === "PUBLIC_CHANNEL") await channelEvent(tx, channel, actor, "CHANNEL_UNARCHIVED", { name: channel.name ?? "" });
      await announce(tx, channel, userId, { lines: [line], logged: true });
    });
    return { conversationId: input.conversationId };
  },

  // FR-9: whether the viewer may create channels, and change the setting.
  async creationPolicy(userId: string, input: { workspaceId: string }): Promise<{ policy: ChannelCreationPolicy; canCreate: boolean; canChange: boolean }> {
    const role = await memberRole(input.workspaceId, userId);
    const policy = await policyOf(input.workspaceId);
    return { policy, canCreate: canCreateWith(policy, role), canChange: isManager(role) };
  },

  // Only managers change it; every member's Create item follows live.
  async setCreationPolicy(userId: string, input: SetChannelCreationPolicyInput) {
    await prisma.$transaction(async (tx) => {
      const actor = await lockMember(tx, input.workspaceId, userId);
      if (!isManager(actor.role)) throw new AppError("FORBIDDEN", "Only managers can change who creates channels.");
      const { channelCreation: before } = await tx.workspace.findUniqueOrThrow({ where: { id: input.workspaceId }, select: { channelCreation: true } });
      await tx.workspace.update({ where: { id: input.workspaceId }, data: { channelCreation: input.policy } });
      if (before !== input.policy) {
        // CREATE_CHANNEL's policy changed (H7 FR-15): the same admin event as on the permissions page.
        const words = { MEMBERS: "Members", MANAGERS: "Admins" } as const;
        await recordAudit(tx, {
          workspaceId: input.workspaceId, actor: { type: "USER", userId, role: actor.role }, action: "POLICY_CHANGED",
          target: { type: "CAPABILITY", id: "CREATE_CHANNEL", label: "Create channels" },
          details: { capability: "CREATE_CHANNEL", capabilityLabel: "Create channels", from: words[before], to: words[input.policy] },
        });
      }
    });
    // The setting is CREATE_CHANNEL's policy (H7 FR-17).
    await bumpCapabilityVersion(input.workspaceId);
    emitLive({ k: "workspace.updated", w: input.workspaceId, by: userId });
    return this.creationPolicy(userId, input);
  },
};
