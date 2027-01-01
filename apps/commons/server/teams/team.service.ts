import { DECISION_STATUSES } from "@repo/validators/decision";
import type {
  AddTeamMembersInput,
  CreateTeamInput,
  GetTeamInput,
  ListTeamsInput,
  MentionableTeamsInput,
  RemoveTeamMemberInput,
  SetTeamArchivedInput,
  SetTeamLeadInput,
  TeamChannelInput,
  TeamListItem,
  TeamMembership,
  TeamMemberView,
  TeamMentionItem,
  TeamOwnedInput,
  TeamOwnedPage,
  TeamsInChannelInput,
  TeamSummary,
  TeamView,
  UpdateTeamInput,
} from "@repo/validators/enterprise";
import { TASK_STATUSES } from "@repo/validators/task";
import { Prisma } from "../../app/generated/prisma/client";

import { MEMBERS_PER_TEAM, TEAM_MENTION_MAX_MEMBERS, TEAMS_PER_WORKSPACE } from "../../lib/enterprise/limits";
import { RESERVED_HANDLES } from "../../lib/enterprise/team-handles";
import { OPEN_STATUSES } from "../../lib/work/statuses";
import { prisma, prismaTx } from "../db/prisma";
import { bumpCapabilityVersion, capabilityAuthority } from "../enterprise/capabilities";
import { fullMemberWhere } from "../enterprise/membership";
import { AppError } from "../errors/app-error";
import { activityActorLabel, memberLabel, recordActivity } from "../services/activity.service";
import { requireConversation } from "../services/conversation.access";
import { notificationService } from "../services/notification.service";
import { getMembershipRole, requireWorkspaceAction } from "../services/workspace.access";
import { WORKSPACE_ACTIONS } from "../services/workspace.permissions";
import { lockTeam, requireTeam, requireTeamManager, requireTeamMemberManager, TEAM_ARCHIVED, TEAM_NOT_FOUND, type TeamRow } from "./team-access";
import { addTeamToChannel, removeTeamFromChannel, syncTeamChannels } from "./team-channels";

// Teams (H7 TDD, Teams; FRD FR-7 to FR-13): named groups of full members with
// a handle. Each change locks the team, writes one TEAM_* activity event in
// its transaction (which is also its live notice, team.changed), and bumps
// the capability version after commit, because a team's grants apply to its
// members while it is active. Teams are archived, never deleted.

type Tx = Prisma.TransactionClient;
type RequestContext = { requestId: string };

const GUESTS_REFUSED = "Guests can't join teams.";
const NOT_MEMBERS = "Only members of this workspace can join a team.";
const TEAM_FULL = `A team can have up to ${MEMBERS_PER_TEAM} people.`;
const TOO_MANY_TEAMS = `A workspace can have up to ${TEAMS_PER_WORKSPACE} active teams. Archive one first.`;
const OWNED_PAGE_SIZE = 25;
const MENTIONABLE_MAX = 6;

const person = { select: { id: true, name: true, username: true, avatarKey: true } } satisfies Prisma.UserDefaultArgs;
const memberSelect = { userId: true, isLead: true, createdAt: true, membership: { select: { user: person } } } satisfies Prisma.TeamMemberSelect;

const isUniqueViolation = (error: unknown) => error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
const handleTaken = (handle: string) => new AppError("CONFLICT", `@${handle} is already a team. Try another handle.`);

function memberView(row: Prisma.TeamMemberGetPayload<{ select: typeof memberSelect }>): TeamMemberView {
  const { user } = row.membership;
  return { userId: row.userId, label: activityActorLabel(user), username: user.username, avatarKey: user.avatarKey, isLead: row.isLead, addedAt: row.createdAt };
}

const byLabel = (a: { label: string }, b: { label: string }) => a.label.localeCompare(b.label, "en", { sensitivity: "base" });

async function requireFullMember(workspaceId: string, userId: string) {
  if (!(await getMembershipRole(workspaceId, userId))) throw new AppError("NOT_FOUND", "Workspace not found.");
}

// Serializes the changes that count a workspace's active teams.
const lockWorkspace = (tx: Tx, workspaceId: string) => tx.$queryRaw`SELECT "id" FROM "Workspace" WHERE "id" = ${workspaceId} FOR NO KEY UPDATE`;

async function requireRoomForTeam(tx: Tx, workspaceId: string) {
  await lockWorkspace(tx, workspaceId);
  if (await tx.team.count({ where: { workspaceId, archivedAt: null } }) >= TEAMS_PER_WORKSPACE) throw new AppError("BAD_REQUEST", TOO_MANY_TEAMS);
}

// Unique among the workspace's teams (archived ones too, so a restored team
// keeps its handle), and never a member's username, which would win (FR-10).
async function requireFreeHandle(tx: Tx, workspaceId: string, handle: string) {
  if (RESERVED_HANDLES.includes(handle)) throw new AppError("BAD_REQUEST", `@${handle} already mentions people in a channel. Try another handle.`);
  const team = await tx.team.findUnique({ where: { workspaceId_handle: { workspaceId, handle } }, select: { id: true } });
  if (team) throw handleTaken(handle);
  const member = await tx.workspaceMember.findFirst({ where: { ...fullMemberWhere(workspaceId), user: { username: { equals: handle, mode: "insensitive" } } }, select: { id: true } });
  if (member) throw new AppError("CONFLICT", `@${handle} is a member's username. Try another handle.`);
}

async function requireFullMembers(tx: Tx, workspaceId: string, userIds: readonly string[]) {
  // membership: guest-aware (a guest hears why they are refused)
  const rows = await tx.workspaceMember.findMany({ where: { workspaceId, userId: { in: [...userIds] } }, select: { role: true } });
  if (rows.some((row) => row.role === "GUEST")) throw new AppError("BAD_REQUEST", GUESTS_REFUSED);
  if (rows.length !== userIds.length) throw new AppError("BAD_REQUEST", NOT_MEMBERS);
}

async function summaryOf(teamId: string): Promise<TeamSummary> {
  const team = await prisma.team.findUniqueOrThrow({ where: { id: teamId }, select: { id: true, handle: true, name: true, archivedAt: true, _count: { select: { members: true } } } });
  return { id: team.id, handle: team.handle, name: team.name, memberCount: team._count.members, archived: Boolean(team.archivedAt) };
}

// TEAM_ADDED to the people added, never to someone who added themselves (FR-8).
async function notifyAdded(team: Pick<TeamRow, "id" | "workspaceId" | "handle">, actor: { userId: string; label: string }, added: readonly string[], context: RequestContext) {
  await notificationService.enqueueEnterpriseNotice({
    requestId: context.requestId, actorUserId: actor.userId, workspaceId: team.workspaceId, type: "TEAM_ADDED",
    recipientUserIds: added.filter((id) => id !== actor.userId),
    message: `${actor.label} added you to @${team.handle}.`,
    dedupeKey: `${team.id}:${Date.now()}`,
    metadata: { teamId: team.id, teamHandle: team.handle },
  });
}

function membersChanged(tx: Tx, team: TeamRow, actor: { userId: string; label: string }, counts: { added: number; removed: number }) {
  return recordActivity(tx, {
    workspaceId: team.workspaceId, actorUserId: actor.userId, actorLabel: actor.label,
    kind: "TEAM_MEMBERS_CHANGED", subjectType: "TEAM", subjectId: team.id, summary: { name: team.name, handle: team.handle, ...counts },
  });
}

export const teamService = {
  // FR-13: active teams, or the archived ones, by name.
  async list(userId: string, input: ListTeamsInput): Promise<TeamListItem[]> {
    await requireFullMember(input.workspaceId, userId);
    const rows = await prisma.team.findMany({
      where: { workspaceId: input.workspaceId, archivedAt: input.archived ? { not: null } : null },
      select: {
        id: true, handle: true, name: true, description: true, archivedAt: true, _count: { select: { members: true } },
        members: { where: { OR: [{ isLead: true }, { userId }] }, select: memberSelect },
      },
    });
    return rows.map((row) => ({
      id: row.id, handle: row.handle, name: row.name, description: row.description, memberCount: row._count.members, archived: Boolean(row.archivedAt),
      leads: row.members.filter((member) => member.isLead).map(memberView).sort(byLabel),
      mine: row.members.some((member) => member.userId === userId),
    })).sort((a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" }));
  },

  async get(userId: string, input: GetTeamInput): Promise<TeamView> {
    const role = await getMembershipRole(input.workspaceId, userId);
    const team = role ? await prisma.team.findUnique({
      where: { workspaceId_handle: { workspaceId: input.workspaceId, handle: input.handle } },
      select: {
        id: true, workspaceId: true, handle: true, name: true, description: true, archivedAt: true, createdAt: true, updatedAt: true,
        members: { select: memberSelect },
        // Only channels the viewer can see: a private channel's name stays with its participants.
        conversations: {
          where: { conversation: { archivedAt: null, OR: [{ kind: "PUBLIC_CHANNEL" }, { kind: "PRIVATE_CHANNEL", members: { some: { userId } } }] } },
          select: { conversation: { select: { id: true, name: true, kind: true } } },
        },
      },
    }) : null;
    if (!team) throw new AppError("NOT_FOUND", TEAM_NOT_FOUND);
    const canManage = Boolean(await capabilityAuthority(prismaTx, team.workspaceId, userId, "MANAGE_TEAMS"));
    const members = team.members.map(memberView).sort((a, b) => Number(b.isLead) - Number(a.isLead) || byLabel(a, b));
    return {
      id: team.id, workspaceId: team.workspaceId, handle: team.handle, name: team.name, description: team.description,
      memberCount: members.length, archived: Boolean(team.archivedAt),
      leads: members.filter((member) => member.isLead), members,
      channels: team.conversations
        .map(({ conversation }) => ({ id: conversation.id, name: conversation.name ?? "", kind: conversation.kind as "PUBLIC_CHANNEL" | "PRIVATE_CHANNEL" }))
        .sort((a, b) => a.name.localeCompare(b.name)),
      canManage, canManageMembers: canManage || members.some((member) => member.isLead && member.userId === userId),
      createdAt: team.createdAt, updatedAt: team.updatedAt,
    };
  },

  async create(userId: string, input: CreateTeamInput, context: RequestContext): Promise<TeamSummary> {
    await requireWorkspaceAction(input.workspaceId, userId, WORKSPACE_ACTIONS.MANAGE_TEAMS, context.requestId);
    const leads = new Set(input.leadIds);
    const people = [...new Set([...input.memberIds, ...input.leadIds])];
    if (people.length > MEMBERS_PER_TEAM) throw new AppError("BAD_REQUEST", TEAM_FULL);
    const created = await prisma.$transaction(async (tx) => {
      await requireRoomForTeam(tx, input.workspaceId);
      await requireFreeHandle(tx, input.workspaceId, input.handle);
      await requireFullMembers(tx, input.workspaceId, people);
      const actor = { userId, label: await memberLabel(tx, userId) };
      const team = await tx.team.create({
        data: { workspaceId: input.workspaceId, name: input.name, handle: input.handle, description: input.description || null, createdById: userId, createdByLabel: actor.label },
        select: { id: true, workspaceId: true, handle: true },
      });
      if (people.length) await tx.teamMember.createMany({ data: people.map((id) => ({ teamId: team.id, workspaceId: team.workspaceId, userId: id, isLead: leads.has(id), addedById: userId })) });
      await recordActivity(tx, {
        workspaceId: team.workspaceId, actorUserId: userId, actorLabel: actor.label,
        kind: "TEAM_CREATED", subjectType: "TEAM", subjectId: team.id, summary: { name: input.name, handle: input.handle, members: people.length },
      });
      return { team, actor };
    }).catch((error: unknown) => {
      if (isUniqueViolation(error)) throw handleTaken(input.handle);
      throw error;
    });
    await bumpCapabilityVersion(input.workspaceId);
    await notifyAdded(created.team, created.actor, people, context);
    return summaryOf(created.team.id);
  },

  async update(userId: string, input: UpdateTeamInput, context: RequestContext): Promise<TeamSummary> {
    await requireTeamManager(userId, input.teamId, context.requestId);
    await prisma.$transaction(async (tx) => {
      const team = await lockTeam(tx, input.teamId);
      const next = {
        name: input.name ?? team.name,
        handle: input.handle ?? team.handle,
        description: input.description === undefined ? team.description : input.description || null,
      };
      if (next.name === team.name && next.handle === team.handle && next.description === team.description) return;
      if (next.handle !== team.handle) await requireFreeHandle(tx, team.workspaceId, next.handle);
      await tx.team.update({ where: { id: team.id }, data: next });
      await recordActivity(tx, {
        workspaceId: team.workspaceId, actorUserId: userId, kind: "TEAM_UPDATED", subjectType: "TEAM", subjectId: team.id,
        summary: { name: next.name, handle: next.handle, ...(next.name !== team.name ? { previousName: team.name } : {}), ...(next.handle !== team.handle ? { previousHandle: team.handle } : {}) },
      });
    }).catch((error: unknown) => {
      if (isUniqueViolation(error) && input.handle) throw handleTaken(input.handle);
      throw error;
    });
    return summaryOf(input.teamId);
  },

  // FR-9: decisions, tasks, members and channels stay; mentions, new channels
  // and grants stop until it is restored.
  async setArchived(userId: string, input: SetTeamArchivedInput, context: RequestContext): Promise<TeamSummary> {
    const { workspaceId } = await requireTeamManager(userId, input.teamId, context.requestId);
    await prisma.$transaction(async (tx) => {
      if (!input.archived) await lockWorkspace(tx, workspaceId);
      const team = await lockTeam(tx, input.teamId);
      if (Boolean(team.archivedAt) === input.archived) return;
      if (!input.archived) await requireRoomForTeam(tx, workspaceId);
      await tx.team.update({ where: { id: team.id }, data: { archivedAt: input.archived ? new Date() : null } });
      await recordActivity(tx, {
        workspaceId, actorUserId: userId, kind: input.archived ? "TEAM_ARCHIVED" : "TEAM_RESTORED", subjectType: "TEAM", subjectId: team.id,
        summary: { name: team.name, handle: team.handle },
      });
    });
    await bumpCapabilityVersion(workspaceId);
    return summaryOf(input.teamId);
  },

  // FR-8: with lead, the people (already in the team or not) become leads.
  async addMembers(userId: string, input: AddTeamMembersInput, context: RequestContext): Promise<{ added: number }> {
    await requireTeamMemberManager(userId, input.teamId, context.requestId);
    const wanted = [...new Set(input.userIds)];
    const result = await prisma.$transaction(async (tx) => {
      const team = await lockTeam(tx, input.teamId);
      if (team.archivedAt) throw new AppError("CONFLICT", TEAM_ARCHIVED);
      await requireFullMembers(tx, team.workspaceId, wanted);
      const existing = await tx.teamMember.findMany({ where: { teamId: team.id }, select: { userId: true, isLead: true } });
      const current = new Map(existing.map((row) => [row.userId, row.isLead]));
      const added = wanted.filter((id) => !current.has(id));
      const promoted = input.lead ? wanted.filter((id) => current.get(id) === false) : [];
      if (existing.length + added.length > MEMBERS_PER_TEAM) throw new AppError("BAD_REQUEST", TEAM_FULL);
      const actor = { userId, label: await memberLabel(tx, userId) };
      if (!added.length && !promoted.length) return { team, actor, added };
      if (added.length) await tx.teamMember.createMany({ data: added.map((id) => ({ teamId: team.id, workspaceId: team.workspaceId, userId: id, isLead: Boolean(input.lead), addedById: userId })) });
      if (promoted.length) await tx.teamMember.updateMany({ where: { teamId: team.id, userId: { in: promoted } }, data: { isLead: true } });
      await syncTeamChannels(tx, team.id, { added, removed: [], actor });
      await membersChanged(tx, team, actor, { added: added.length, removed: 0 });
      return { team, actor, added };
    }, { timeout: 15_000 });
    await bumpCapabilityVersion(result.team.workspaceId);
    await notifyAdded(result.team, result.actor, result.added, context);
    return { added: result.added.length };
  },

  async removeMember(userId: string, input: RemoveTeamMemberInput, context: RequestContext): Promise<{ success: true }> {
    const { workspaceId } = await requireTeamMemberManager(userId, input.teamId, context.requestId);
    await prisma.$transaction(async (tx) => {
      const team = await lockTeam(tx, input.teamId);
      if (team.archivedAt) throw new AppError("CONFLICT", TEAM_ARCHIVED);
      const { count } = await tx.teamMember.deleteMany({ where: { teamId: team.id, userId: input.userId } });
      if (!count) throw new AppError("NOT_FOUND", "They're not in this team.");
      const actor = { userId, label: await memberLabel(tx, userId) };
      await syncTeamChannels(tx, team.id, { added: [], removed: [input.userId], actor });
      await membersChanged(tx, team, actor, { added: 0, removed: 1 });
    }, { timeout: 15_000 });
    await bumpCapabilityVersion(workspaceId);
    return { success: true };
  },

  async setLead(userId: string, input: SetTeamLeadInput, context: RequestContext): Promise<{ success: true }> {
    await requireTeamMemberManager(userId, input.teamId, context.requestId);
    await prisma.$transaction(async (tx) => {
      const team = await lockTeam(tx, input.teamId);
      if (team.archivedAt) throw new AppError("CONFLICT", TEAM_ARCHIVED);
      const member = await tx.teamMember.findUnique({ where: { teamId_userId: { teamId: team.id, userId: input.userId } }, select: { isLead: true } });
      if (!member) throw new AppError("NOT_FOUND", "They're not in this team.");
      if (member.isLead === input.lead) return;
      await tx.teamMember.update({ where: { teamId_userId: { teamId: team.id, userId: input.userId } }, data: { isLead: input.lead } });
      await membersChanged(tx, team, { userId, label: await memberLabel(tx, userId) }, { added: 0, removed: 0 });
    });
    return { success: true };
  },

  // FR-10: active teams for the composer, by handle or name.
  async mentionable(userId: string, input: MentionableTeamsInput): Promise<TeamMentionItem[]> {
    await requireFullMember(input.workspaceId, userId);
    const query = input.query.toLowerCase();
    const rows = await prisma.team.findMany({
      where: {
        workspaceId: input.workspaceId, archivedAt: null,
        ...(query ? { OR: [{ handle: { contains: query } }, { name: { contains: query, mode: "insensitive" as const } }] } : {}),
      },
      orderBy: { handle: "asc" },
      take: MENTIONABLE_MAX,
      select: { id: true, handle: true, name: true, _count: { select: { members: true } } },
    });
    return rows.map((row) => ({ id: row.id, handle: row.handle, name: row.name, memberCount: row._count.members, tooLarge: row._count.members > TEAM_MENTION_MAX_MEMBERS }));
  },

  // Each member's active teams, for the chips on the Members page (FR-13).
  async memberships(userId: string, input: { workspaceId: string }): Promise<TeamMembership[]> {
    await requireFullMember(input.workspaceId, userId);
    const rows = await prisma.teamMember.findMany({
      where: { workspaceId: input.workspaceId, team: { archivedAt: null } },
      select: { userId: true, teamId: true, isLead: true },
    });
    return rows;
  },

  // FR-11: the teams in a channel, for people who can see the channel.
  async inChannel(userId: string, input: TeamsInChannelInput): Promise<TeamSummary[]> {
    await requireFullMember(input.workspaceId, userId);
    const channel = await requireConversation(prisma, userId, input.conversationId, "read", { workspaceId: input.workspaceId });
    const rows = await prisma.conversationTeam.findMany({
      where: { conversationId: channel.id },
      orderBy: { team: { handle: "asc" } },
      select: { team: { select: { id: true, handle: true, name: true, archivedAt: true, _count: { select: { members: true } } } } },
    });
    return rows.map(({ team }) => ({ id: team.id, handle: team.handle, name: team.name, memberCount: team._count.members, archived: Boolean(team.archivedAt) }));
  },

  async addToChannel(userId: string, input: TeamChannelInput): Promise<{ added: number }> {
    const { team } = await requireTeam(userId, input.teamId);
    return addTeamToChannel(userId, { ...input, workspaceId: team.workspaceId });
  },

  async removeFromChannel(userId: string, input: TeamChannelInput): Promise<{ removed: number }> {
    const { team } = await requireTeam(userId, input.teamId);
    return removeTeamFromChannel(userId, { ...input, workspaceId: team.workspaceId });
  },

  // FR-12: the team page's Decisions and Tasks. Tasks are the open ones
  // unless a status is asked for.
  async owned(userId: string, input: TeamOwnedInput): Promise<TeamOwnedPage> {
    const { team } = await requireTeam(userId, input.teamId);
    const page = {
      orderBy: [{ updatedAt: "desc" as const }, { id: "desc" as const }],
      take: OWNED_PAGE_SIZE + 1,
      ...(input.cursor ? { cursor: { id: input.cursor }, skip: 1 } : {}),
    };
    const base = `/workspace/${team.workspaceId}`;
    if (input.kind === "decisions") {
      const status = DECISION_STATUSES.find((value) => value === input.status);
      if (input.status && !status) throw new AppError("BAD_REQUEST", "Unknown status.");
      const rows = await prisma.decision.findMany({
        where: { workspaceId: team.workspaceId, teamId: team.id, deletedAt: null, ...(status ? { status } : {}) },
        ...page, select: { id: true, number: true, question: true, status: true, updatedAt: true },
      });
      return paged(rows.map((row) => ({
        kind: "decision", id: row.id, ref: row.number === null ? null : `D${row.number}`, title: row.question, status: row.status,
        href: `${base}/decisions/${row.id}`, updatedAt: row.updatedAt,
      })));
    }
    const status = TASK_STATUSES.find((value) => value === input.status);
    if (input.status && !status) throw new AppError("BAD_REQUEST", "Unknown status.");
    const rows = await prisma.task.findMany({
      where: { workspaceId: team.workspaceId, teamId: team.id, status: status ?? { in: [...OPEN_STATUSES] } },
      ...page, select: { id: true, number: true, title: true, status: true, updatedAt: true, workspace: { select: { taskPrefix: true } } },
    });
    return paged(rows.map((row) => {
      const ref = `${row.workspace.taskPrefix ?? "TASK"}-${row.number}`;
      return { kind: "task", id: row.id, ref, title: row.title, status: row.status, href: `${base}/tasks/${ref}`, updatedAt: row.updatedAt };
    }));
  },
};

function paged(rows: TeamOwnedPage["items"]): TeamOwnedPage {
  const items = rows.slice(0, OWNED_PAGE_SIZE);
  return { items, nextCursor: rows.length > OWNED_PAGE_SIZE ? items[items.length - 1]!.id : null };
}
